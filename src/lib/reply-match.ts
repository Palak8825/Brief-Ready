import { Type, type Schema } from "@google/genai";
import { z } from "zod";
import { AnalyzeError } from "./analyze";
import {
  clauseSpans,
  DELEGATED_REASON,
  detectSignals,
  expandToClause,
  isApproximateDateReason,
  isDelegatedReason,
  isModifierClause,
  isTimingPhrase,
  isUnknownReason,
  type ClauseMatch,
  type ClauseSignals,
} from "./clause";
import { callWithRetry, modelLabel, type Fallback, type ModelCall } from "./gemini";
import {
  assignParts,
  combinedStatus,
  groupByQuestion,
  markConditions,
  joinElaborations,
  markLater,
  mergeConditionalGroups,
  markReopens,
  markMissingParts,
  MATCH_STATUS_RANK,
  NEW_TARGET,
  REPLY_KINDS,
  summarise,
  type MatchQuestion,
  type Passage,
  type MatchResult,
  type MatchStatus,
  type ProposalDraft,
  type UnverifiedMatch,
} from "./reply";
import { MODALITIES, type Decision, type Modality } from "./schema";
import { splitSentences, type Sentence } from "./sentences";
import {
  DISTINCT_FEATURE_REASON,
  distinctFeature,
  evaluate,
  fulfilmentModes,
  PROJECT_VAGUE_DECISIONS,
  type Evaluated,
  shiftSpans,
} from "./status";
import { isOptionWord, styleChoice, type StyleChoice } from "./style";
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
- modality: "maybe", "later", "might" -> tentative; "don't want", "no X" -> excluded; "not a priority" -> weak_negative; "if", "unless", "only when", "depends on" -> conditional ("when", "once", "after" that only say when something happens, as in "pay when they collect", are not conditions); "would like" -> preferred; otherwise required.
- status: clear (answers the question directly and fully), partial (answers part of it, or leaves details open), ambiguous (unclear what they mean).
- contradicts: true only if it disagrees with what the client said earlier for that question.
- vagueTerms: vague, unmeasurable words inside the quote (e.g. "ASAP", "soon", "modern", "nice"); empty if none.
- kind: what the passage does to the brief:
  answers: fills an open, missing or unclear decision.
  confirms: restates what the brief already says.
  changes: contradicts what the client said earlier.
  refines: adds a new requirement or preference on top of an existing item ("the Projects page should have filters by category"); the existing item stays.
  later: not for the first version ("not in the first version", "later once the site is running", "after launch").
  reopens: reconsiders a SETTLED or ruled-out decision without settling it: "maybe", "might", "not sure", a new constraint on it, or "let's discuss". Give every passage of that reconsideration this kind, including one that first restates the decision.
  none: context or small talk with no requirement ("I saw the first design", "It's nice").
Rules:
- A reply may answer several questions, and one passage may answer more than one question: return one match per question and passage.
- When several passages answer the same question (one says what they already have, a later one asks you to choose), return a match for each passage. Do not merge them into one quote.
- Leave out every question the reply does not address. Never force a match when the connection is uncertain.
- Never infer an answer from context or assumptions. Ignore passages unrelated to the questions.
- The questions are the developer's wording, not the client's: never use them as the client's answer.
- Entries marked SETTLED are decisions the client already settled. Match a passage to one when it changes that decision, or when it agrees with it, repeats it, or says "yes", "that's right" or "fine" about it: that counts as restating it. Otherwise leave it out.
  Example: SETTLED payment, client said earlier "we'll take cash at the counter"; reply "Yes, cash at the counter is fine" -> match that entry, status clear.
- Entries marked NOT YET IN BRIEF are decisions with no question yet (e.g. delivery area). Match a passage to one only when it says something about that decision.
- NEW is for a requirement no other entry covers: a new feature, a detail of an existing page, a link. Passages about the same item share the same label; different items get different labels. Online ordering, table reservations and online registration are different features: never match one to another's entry.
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
      kind: z.enum(REPLY_KINDS).optional(),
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
          kind: { type: Type.STRING, format: "enum", enum: [...REPLY_KINDS] },
        },
        required: ["questionId", "sentenceId", "quote", "answer", "label", "modality", "status", "contradicts", "vagueTerms", "kind"],
        propertyOrdering: ["questionId", "sentenceId", "quote", "answer", "label", "modality", "status", "contradicts", "vagueTerms", "kind"],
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
      ? q.evidence.map((e) => `${e.sentenceId} "${e.quote}"${e.status === "OutOfScope" ? " (ruled out)" : ""}`).join("; ")
      : "nothing yet";
    const mark = q.settled ? " SETTLED" : q.dormant ? " NOT YET IN BRIEF" : "";
    return `${q.id} [${q.decision}]${mark} ${q.text}\n   Client said earlier: ${earlier}`;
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

/** "It's nice.", "Those are good.", "That looks great": a judgement of the existing work, nothing more. */
const PRAISE =
  /^(?:it|this|that|they|those|these)(?:['’]s|\s+is|\s+are|\s+was|\s+were|\s+looks?|\s+feels?|\s+seems?)\s+(?:really\s+|very\s+|quite\s+|so\s+)?(?:nice|good|great|fine|lovely|ok(?:ay)?)\W*$/i;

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

/** The wording that backs each of the model's modalities. */
const MODALITY_SIGNAL: Partial<Record<Modality, "strongNegative" | "weakNegative" | "tentative" | "conditional">> = {
  excluded: "strongNegative",
  weak_negative: "weakNegative",
  tentative: "tentative",
  conditional: "conditional",
};

/**
 * The clauses a quote covers, each with the clauses that only modify it
 * ("I guess", "If budget allows") folded in. At least one.
 */
function passageRanges(sentence: string, whole: ClauseMatch): ClauseMatch[] {
  if (whole.first === -1) return [whole];
  const spans = clauseSpans(sentence);
  const idx = Array.from({ length: whole.last - whole.first + 1 }, (_, k) => whole.first + k);
  const content = idx.filter((i) => !isModifierClause(sentence.slice(spans[i].start, spans[i].end)));
  if (content.length <= 1) return [whole];
  // Each modifier joins the content clause before it (or the first one, when it leads).
  const owner = (i: number) => content.filter((c) => c <= i).at(-1) ?? content[0];
  return content.map((c) => {
    const mine = idx.filter((i) => owner(i) === c);
    const first = Math.min(...mine);
    const last = Math.max(...mine);
    return { start: spans[first].start, end: spans[last].end, first, last };
  });
}

/**
 * The Evidence Lock clause by clause ("We already bought sweetcrumbs.in" |
 * "I don't know anything about hosting"): a negation or hedge in one clause
 * never colours another. The model's modality covers the whole quote, so when
 * its wording is in some clauses only, the other clauses are read as stated.
 */
function checkPassages(
  reply: string,
  sentence: Sentence,
  quote: { start: number; end: number },
  decision: Decision,
  modality: Modality,
  vagueTerms: readonly string[],
  referenceDate: Date,
): Passage[] {
  const qs = quote.start - sentence.start;
  const qe = quote.end - sentence.start;
  const ranges = passageRanges(sentence.text, expandToClause(sentence.text, qs, qe));
  const signals: ClauseSignals[] = ranges.map((r) => detectSignals(sentence.text, r));
  const key = MODALITY_SIGNAL[modality];
  const somewhere = key !== undefined && signals.some((s) => s[key]);
  return ranges.map((r, i) => {
    const offsets = { start: sentence.start + Math.max(qs, r.start), end: sentence.start + Math.min(qe, r.end) };
    const clauseOffsets = { start: sentence.start + r.start, end: sentence.start + r.end };
    const clause = reply.slice(clauseOffsets.start, clauseOffsets.end);
    const text = reply.slice(offsets.start, offsets.end);
    const own = somewhere && key && !signals[i][key] ? "required" : modality;
    // "It's nice" judges what the client has seen: praise, not a vague requirement word.
    const vague = PRAISE.test(clause) ? [] : vagueTerms.filter((t) => containsWord(text, t));
    const { hedges, ...evaluated } = evaluate(decision, own, signals[i], clause, vague, referenceDate);
    const modes = decision === "online_ordering" ? fulfilmentModes(clause) : [];
    return {
      sentenceId: sentence.id,
      quote: text,
      clause,
      offsets,
      clauseOffsets,
      status: codeStatus(evaluated),
      itemStatus: evaluated.status === "Superseded" ? "Unclear" : evaluated.status,
      reasons: evaluated.reasons,
      ...(hedges && { hedgeOffsets: shiftSpans(hedges, sentence.start) }),
      ...(evaluated.parsedDate && { parsedDate: evaluated.parsedDate }),
      ...(evaluated.launch && { launch: evaluated.launch }),
      ...(modes.length > 0 && { fulfilment: modes }),
    };
  });
}

/**
 * "4" ("Not sure: I'll suggest…") on the style question leaves the choice to
 * you, like "you decide": Partial, with the delegation as its reason. Wording
 * the clause checks already caught is left as it is.
 */
function styleDelegation(passages: Passage[], style: StyleChoice | null): Passage[] {
  if (style?.kind !== "delegated") return passages;
  if (passages.some((x) => x.reasons.some((r) => isDelegatedReason(r) || isUnknownReason(r)))) return passages;
  return passages.map((x) => ({
    ...x,
    status: lower(x.status, "Partial"),
    itemStatus: "Unclear",
    reasons: [...x.reasons, `${DELEGATED_REASON}: "${style.words}"`],
  }));
}

/**
 * Passages after the model's status: code can only lower it. When code finds
 * the whole answer clearer than the model does, it can't tell which clause the
 * model doubted, so every passage takes the model's status.
 */
export function applyModelStatus(passages: readonly Passage[], modelStatus: MatchStatus): Passage[] {
  if (MATCH_STATUS_RANK[modelStatus] <= MATCH_STATUS_RANK[combinedStatus(passages)]) return [...passages];
  return passages.map((x) => ({ ...x, status: lower(x.status, modelStatus) }));
}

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
): Pick<MatchResult, "proposals" | "unverified" | "unanswered" | "none"> {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const proposals: ProposalDraft[] = [];
  const none = new Set<string>();
  const unverified: UnverifiedMatch[] = [];
  const seen = new Set<string>();

  for (const m of output.matches) {
    const asked = byId.get(m.questionId);
    if (!asked) {
      unverified.push({ questionId: m.questionId, question: null, sentenceId: m.sentenceId, quote: m.quote, reason: "unknown_question" });
      continue;
    }
    const check = verifyQuote(
      { label: m.label, decision: asked.decision, modality: m.modality, sentenceId: m.sentenceId, quote: m.quote },
      sentences,
      reply,
    );
    if (!check.ok) {
      unverified.push({ questionId: m.questionId, question: asked.text, sentenceId: m.sentenceId, quote: m.quote, reason: check.candidate.reason });
      continue;
    }
    const c = check.candidate;
    // Reservations or registration matched to online ordering are a feature of their own (D5).
    const feature = asked.decision === "online_ordering" ? distinctFeature(c.matchedText) : null;
    const question = feature ? newTarget(questions) : asked;
    // Context or small talk: verified, never a proposal, and not listed as unmatched.
    if (m.kind === "none") {
      none.add(c.sentenceId);
      continue;
    }
    const key = `${question.id}|${c.start}|${c.end}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const sentence = sentences.find((s) => s.id === c.sentenceId)!;
    const match = expandToClause(sentence.text, c.start - sentence.start, c.end - sentence.start);
    const clauseOffsets = { start: sentence.start + match.start, end: sentence.start + match.end };
    const clause = reply.slice(clauseOffsets.start, clauseOffsets.end);
    // An answer to the style question: "2", "Clean and minimal", or "you decide".
    const style = question.decision === "visual_style" ? styleChoice(c.matchedText) : null;
    const vague = [
      ...new Set([
        // "for now" is timing, never a vague term.
        ...m.vagueTerms.filter((t) => containsWord(c.matchedText, t) && !isTimingPhrase(t)).map((t) => t.trim()),
        ...CODE_VAGUE_WORDS.filter((w) => containsWord(c.matchedText, w)),
      ].map((t) => t.toLowerCase())),
    ].filter((t) => style?.kind !== "option" || !isOptionWord(t)); // picking "Clean and minimal" is a choice, not a vague word
    const checked = assignParts(question.decision, checkPassages(reply, sentence, c, question.decision, m.modality, vague, referenceDate));
    // "In about 10 days": code counted the day, so it is Partial (a day to lock in), never Ambiguous, whatever the model said.
    const approximateDay = checked.some((x) => x.reasons.some(isApproximateDateReason)) && checked.every((x) => x.status !== "Ambiguous");
    const modelStatus = approximateDay && STATUS[m.status] === "Ambiguous" ? "Partial" : STATUS[m.status];
    const passages = styleDelegation(applyModelStatus(checked, modelStatus), style);
    const whole = summarise(passages);
    const multiple = passages.length > 1 || passages.some((x) => x.part);

    if (feature) for (const x of passages) x.reasons = [...x.reasons, `${DISTINCT_FEATURE_REASON}: ${feature}`];
    proposals.push({
      questionId: question.id,
      decision: question.decision,
      question: question.text,
      // Never the question: an empty label is filled in by addMatchResult from the brief.
      // "2" alone names the option it stands for.
      label: style?.kind === "option" && style.byNumber ? style.option : m.label.trim(),
      answer: style?.kind === "option" && style.byNumber ? style.option : m.answer.trim(),
      modality: m.modality,
      ...whole,
      ...(feature && { reasons: [...whole.reasons, `${DISTINCT_FEATURE_REASON}: ${feature}`] }),
      modelStatus,
      sentenceId: c.sentenceId,
      quote: c.matchedText,
      clause,
      offsets: { start: c.start, end: c.end },
      clauseOffsets,
      aiContradiction: m.contradicts,
      ...(m.kind && m.kind !== "answers" && { kind: m.kind }),
      ...(question.settled && { settled: true }),
      ...(multiple && { passages }),
    });
  }

  // Several passages answering one question make one proposal (R10 + R11), never two competing ones.
  const grouped = joinElaborations(mergeConditionalGroups(groupByQuestion(proposals)).map(markLater).map(markReopens)).map(markMissingParts).map(markConditions);
  proposals.splice(0, proposals.length, ...grouped);
  const answered = new Set(proposals.map((p) => p.questionId));
  // Settled, dormant and NEW entries are not questions: they are never "unanswered".
  const unanswered = questions.filter((q) => !q.settled && !q.dormant && !q.isNew && !answered.has(q.id)).map((q) => q.id);
  // A sentence some proposal quotes is not context, whatever else the model said about it.
  const quoted = new Set(proposals.flatMap((p) => (p.passages ?? [p]).map((x) => x.sentenceId)));
  return { proposals, unverified, unanswered, none: [...none].filter((id) => !quoted.has(id)) };
}

/** The NEW entry as sent, or one like it when the caller sent none. */
function newTarget(questions: readonly MatchQuestion[]): MatchQuestion {
  return (
    questions.find((q) => q.isNew) ?? {
      id: NEW_TARGET,
      decision: "other",
      text: "Something new the brief doesn't cover yet",
      state: "Missing",
      evidence: [],
      isNew: true,
    }
  );
}

/** The match call, retry included: the route's maxDuration is 30s. */
export const MATCH_BUDGET_MS = 27_000;

/**
 * One model call per reply, plus one retry on a transient error (503, 429, timeout) if it fits.
 * The retry goes to `fallback` when given (GEMINI_FALLBACK_MODEL). No review call.
 */
export async function matchReply(
  reply: string,
  questions: readonly MatchQuestion[],
  call: ModelCall,
  model: string,
  firstSentence = 1,
  referenceDate: Date = new Date(),
  fallback: Fallback | null = null,
): Promise<MatchResult> {
  const startedAt = performance.now();
  const sentences = replySentences(reply, firstSentence);
  let retries = 0;
  let usedFallback = false;
  const raw = await callWithRetry(call, formatMatchInput(questions, sentences), MATCH_BUDGET_MS, (toFallback) => {
    retries++;
    usedFallback = toFallback;
  }, fallback?.call);
  const output = parseMatchOutput(raw);
  if (!output) throw new AnalyzeError(502, "AI returned an unexpected response, try again");
  const answeredBy = usedFallback && fallback ? modelLabel(fallback.model, true) : model;
  return {
    sentences,
    ...verifyMatches(reply, sentences, output, questions, referenceDate),
    meta: { model: answeredBy, ms: Math.round(performance.now() - startedAt), retries },
  };
}
