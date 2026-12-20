import { Type, type Schema } from "@google/genai";
import { z } from "zod";
import { AnalyzeError } from "./analyze";
import { expandToClause, detectSignals } from "./clause";
import { callWithRetry, type ModelCall } from "./gemini";
import {
  MATCH_STATUS_RANK,
  type MatchQuestion,
  type MatchResult,
  type MatchStatus,
  type ProposalDraft,
  type UnverifiedMatch,
} from "./reply";
import { MODALITIES } from "./schema";
import { splitSentences, type Sentence } from "./sentences";
import { evaluate, fulfilmentModes, PROJECT_VAGUE_DECISIONS, type Evaluated, shiftSpans } from "./status";
import { verifyQuote } from "./verifyQuote";

/**
 * Client-reply matching, server half: one model call proposes matches, code
 * verifies every quote against the exact reply and runs the same Evidence Lock
 * checks as the original request. Code can only downgrade the model's status.
 */

export const MATCH_INSTRUCTION = `You match a client's reply to the open questions a web developer asked about their website project.
You get the open questions (Q ids), what the client said about each one earlier, and the reply as numbered sentences (R1, R2, ...).
Return one match for every open question that the reply answers:
- questionId: the question's id.
- sentenceId: the reply sentence the answer is in.
- quote: copied verbatim from that sentence: an exact substring, same spelling and case, within one clause. Do not paraphrase.
- answer: what the client said, in a few plain words. Add nothing they did not say.
- label: a short requirement name for the brief, from the client's words.
- modality: "maybe", "later", "might" -> tentative; "don't want", "no X" -> excluded; "not a priority" -> weak_negative; "if", "once", "after" -> conditional; "would like" -> preferred; otherwise required.
- status: clear (answers the question directly and fully), partial (answers part of it, or leaves details open), ambiguous (unclear what they mean).
- contradicts: true only if it disagrees with what the client said earlier for that question.
- vagueTerms: vague, unmeasurable words inside the quote (e.g. "ASAP", "soon", "modern", "nice"); empty if none.
Rules:
- A reply may answer several questions, and one passage may answer more than one question: return one match per question.
- Leave out every question the reply does not address. Never force a match when the connection is uncertain.
- Never infer an answer from context or assumptions. Ignore passages unrelated to the questions.
- The questions are the developer's wording, not the client's: never use them as the client's answer.
- Entries marked SETTLED are decisions the client already settled. Match a passage to one when it changes that decision, or when it agrees with it, repeats it, or says "yes", "that's right" or "fine" about it: that counts as restating it. Otherwise leave it out.
  Example: SETTLED payment, client said earlier "we'll take cash at the counter"; reply "Yes, cash at the counter is fine" -> match that entry, status clear.
- If the reply answers nothing, return an empty list.`;

export const matchOutputSchema = z.object({
  matches: z.array(
    z.object({
      questionId: z.string(),
      sentenceId: z.string(),
      quote: z.string(),
      answer: z.string(),
      label: z.string(),
      modality: z.enum(MODALITIES),
      status: z.enum(["clear", "partial", "ambiguous"]),
      contradicts: z.boolean(),
      vagueTerms: z.array(z.string()),
    }),
  ),
});

export type MatchOutput = z.infer<typeof matchOutputSchema>;

/** Gemini `responseSchema` mirroring `matchOutputSchema`. Keep the two in sync. */
export const geminiMatchSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    matches: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          questionId: { type: Type.STRING, description: "Question id, e.g. Q3" },
          sentenceId: { type: Type.STRING, description: "Reply sentence id, e.g. R2" },
          quote: { type: Type.STRING, description: "Exact substring of that reply sentence" },
          answer: { type: Type.STRING, description: "What the client said, in a few plain words" },
          label: { type: Type.STRING, description: "Short requirement name" },
          modality: { type: Type.STRING, format: "enum", enum: [...MODALITIES] },
          status: { type: Type.STRING, format: "enum", enum: ["clear", "partial", "ambiguous"] },
          contradicts: { type: Type.BOOLEAN },
          vagueTerms: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ["questionId", "sentenceId", "quote", "answer", "label", "modality", "status", "contradicts", "vagueTerms"],
        propertyOrdering: ["questionId", "sentenceId", "quote", "answer", "label", "modality", "status", "contradicts", "vagueTerms"],
      },
    },
  },
  required: ["matches"],
};

/** The reply's sentences, numbered R{first}, R{first+1}, …; offsets into the reply. */
export function replySentences(reply: string, first = 1): Sentence[] {
  return splitSentences(reply).map((s, i) => ({ ...s, id: `R${first + i}` }));
}

export function formatMatchInput(questions: readonly MatchQuestion[], sentences: readonly Sentence[]): string {
  const qs = questions.map((q) => {
    const earlier = q.evidence.length
      ? q.evidence.map((e) => `${e.sentenceId} "${e.quote}"`).join("; ")
      : "nothing yet";
    return `${q.id} [${q.decision}]${q.settled ? " SETTLED" : ""} ${q.text}\n   Client said earlier: ${earlier}`;
  });
  return [
    "Open questions:",
    ...qs,
    "",
    "Client reply:",
    ...sentences.map((s) => `${s.id}: ${s.text}`),
  ].join("\n");
}

export function parseMatchOutput(raw: string): MatchOutput | null {
  try {
    const parsed = matchOutputSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const STATUS: Record<MatchOutput["matches"][number]["status"], MatchStatus> = {
  clear: "Clear",
  partial: "Partial",
  ambiguous: "Ambiguous",
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const containsWord = (text: string, term: string) => {
  const t = term.trim();
  if (!t) return false;
  const pre = /^\w/.test(t) ? "\\b" : "";
  const post = /\w$/.test(t) ? "\\b" : "";
  return new RegExp(`${pre}${escapeRe(t)}${post}`, "i").test(text);
};

/** The same vague words the request check spawns items for, plus what the model listed (if really in the quote). */
const CODE_VAGUE_WORDS = Object.keys(PROJECT_VAGUE_DECISIONS);

/** What the wording checks allow: code can only lower the model's status. */
export function codeStatus(evaluated: Evaluated): MatchStatus {
  if (evaluated.status !== "Unclear") return "Clear";
  const ambiguous =
    Boolean(evaluated.coveredVague?.length) ||
    evaluated.reasons.some((r) => r.startsWith("vague: ") || r === "negation in clause");
  return ambiguous ? "Ambiguous" : "Partial";
}

const lower = (a: MatchStatus, b: MatchStatus): MatchStatus => (MATCH_STATUS_RANK[a] >= MATCH_STATUS_RANK[b] ? a : b);

/**
 * Deterministic: keeps a match only if its question was sent and its quote is
 * an exact substring of the cited reply sentence (same normalisation as the
 * request: whitespace and curly quotes only). Nothing is repaired.
 */
export function verifyMatches(
  reply: string,
  sentences: readonly Sentence[],
  output: MatchOutput,
  questions: readonly MatchQuestion[],
  referenceDate: Date,
): Pick<MatchResult, "proposals" | "unverified" | "unanswered"> {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const proposals: ProposalDraft[] = [];
  const unverified: UnverifiedMatch[] = [];
  const seen = new Set<string>();

  for (const m of output.matches) {
    const question = byId.get(m.questionId);
    if (!question) {
      unverified.push({ questionId: m.questionId, question: null, sentenceId: m.sentenceId, quote: m.quote, reason: "unknown_question" });
      continue;
    }
    const check = verifyQuote(
      { label: m.label, decision: question.decision, modality: m.modality, sentenceId: m.sentenceId, quote: m.quote },
      sentences,
      reply,
    );
    if (!check.ok) {
      unverified.push({ questionId: m.questionId, question: question.text, sentenceId: m.sentenceId, quote: m.quote, reason: check.candidate.reason });
      continue;
    }
    const c = check.candidate;
    const key = `${m.questionId}|${c.start}|${c.end}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const sentence = sentences.find((s) => s.id === c.sentenceId)!;
    const match = expandToClause(sentence.text, c.start - sentence.start, c.end - sentence.start);
    const clauseOffsets = { start: sentence.start + match.start, end: sentence.start + match.end };
    const clause = reply.slice(clauseOffsets.start, clauseOffsets.end);
    const vague = [
      ...new Set([
        ...m.vagueTerms.filter((t) => containsWord(c.matchedText, t)).map((t) => t.trim()),
        ...CODE_VAGUE_WORDS.filter((w) => containsWord(c.matchedText, w)),
      ].map((t) => t.toLowerCase())),
    ];
    const { hedges, ...evaluated } = evaluate(question.decision, m.modality, detectSignals(sentence.text, match), clause, vague, referenceDate);
    const modelStatus = STATUS[m.status];
    const modes =
      question.decision === "online_ordering" ? fulfilmentModes(clause) : [];

    proposals.push({
      questionId: question.id,
      decision: question.decision,
      question: question.text,
      // Never the question: an empty label is filled in by addMatchResult from the brief.
      label: m.label.trim(),
      answer: m.answer.trim(),
      modality: m.modality,
      status: lower(modelStatus, codeStatus(evaluated)),
      modelStatus,
      itemStatus: evaluated.status === "Superseded" ? "Unclear" : evaluated.status,
      reasons: evaluated.reasons,
      sentenceId: c.sentenceId,
      quote: c.matchedText,
      clause,
      offsets: { start: c.start, end: c.end },
      clauseOffsets,
      ...(hedges && { hedgeOffsets: shiftSpans(hedges, sentence.start) }),
      ...(evaluated.parsedDate && { parsedDate: evaluated.parsedDate }),
      ...(modes.length > 0 && { fulfilment: modes }),
      aiContradiction: m.contradicts,
      ...(question.settled && { settled: true }),
    });
  }

  const answered = new Set(proposals.map((p) => p.questionId));
  // Settled decisions are not questions: they are never "unanswered".
  const unanswered = questions.filter((q) => !q.settled && !answered.has(q.id)).map((q) => q.id);
  return { proposals, unverified, unanswered };
}

/** The match call, retry included: the route's maxDuration is 30s. */
export const MATCH_BUDGET_MS = 27_000;

/** One model call per reply, plus one retry on a transient error (503, 429, timeout) if it fits. No review call. */
export async function matchReply(
  reply: string,
  questions: readonly MatchQuestion[],
  call: ModelCall,
  model: string,
  firstSentence = 1,
  referenceDate: Date = new Date(),
): Promise<MatchResult> {
  const startedAt = performance.now();
  const sentences = replySentences(reply, firstSentence);
  let retries = 0;
  const raw = await callWithRetry(call, formatMatchInput(questions, sentences), MATCH_BUDGET_MS, () => retries++);
  const output = parseMatchOutput(raw);
  if (!output) throw new AnalyzeError(502, "AI returned an unexpected response, try again");
  return {
    sentences,
    ...verifyMatches(reply, sentences, output, questions, referenceDate),
    meta: { model, ms: Math.round(performance.now() - startedAt), retries },
  };
}
