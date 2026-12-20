import { buildChecklist, type ChecklistDecision, type ChecklistRow } from "./checklist";
import { isTentativeReason, type Span } from "./clause";
import { decisionName, isHumanLabel } from "./copy";
import type { Priority, Question } from "./questions";
import type { Modality } from "./schema";
import type { Sentence } from "./sentences";
import { disagree, type BriefItem, type FulfilmentMode } from "./status";
import type { AnalyzeResponse } from "./types";

/**
 * Client-reply matching (2E), the client-safe half: reply state, the accept /
 * reject reducer, contradiction checks and the "effective" analysis the
 * screens show. The analysis itself is never changed: accepted answers are
 * layered on top of it, so question ids, line ids and edits stay stable.
 * The model call and quote verification live in reply-match.ts (server).
 */

export const MAX_REPLY_CHARS = 4000;
/** A reply can be very short ("15 January."), so only empty replies are refused. */
export const MIN_REPLY_CHARS = 2;

/** Proposed by the model; code may only downgrade it. */
export type MatchStatus = "Clear" | "Partial" | "Ambiguous";
export const MATCH_STATUS_RANK: Record<MatchStatus, number> = { Clear: 0, Partial: 1, Ambiguous: 2 };

/** An open question, as sent to the model. */
export interface MatchQuestion {
  id: string;
  decision: ChecklistDecision;
  /** The wording the client saw (the freelancer's edit, if any). */
  text: string;
  state: ChecklistRow["state"];
  /** What the client said about this decision so far (original request or earlier replies). */
  evidence: { sentenceId: string; quote: string; status: BriefItem["status"] }[];
  /**
   * A decision that is already settled (no open question), id "D:<decision>".
   * Sent so a reply that changes it is caught; it is never "unanswered".
   */
  settled?: boolean;
}

/** A verified match, before it gets an id in the reply state. */
export interface ProposalDraft {
  questionId: string;
  decision: ChecklistDecision;
  /** The question as matched (for display). */
  question: string;
  label: string;
  /** The model's short summary of the answer. Shown as AI wording, never as the client's. */
  answer: string;
  modality: Modality;
  status: MatchStatus;
  /** What the model said before code checks. */
  modelStatus: MatchStatus;
  /** Evidence Lock on the reply quote: Confirmed, Unclear or OutOfScope. */
  itemStatus: "Confirmed" | "Unclear" | "OutOfScope";
  reasons: string[];
  sentenceId: string;
  /** The reply text at `offsets`. */
  quote: string;
  clause: string;
  /** Lowered for tentative wording: where the words are (reply offsets, shifted like the others). */
  hedgeOffsets?: Span[];
  /** Offsets into the reply as matched; shifted into the shared offset space by addMatchResult. */
  offsets: Span;
  clauseOffsets: Span;
  parsedDate?: string;
  fulfilment?: FulfilmentMode[];
  /** The model thinks this disagrees with an earlier statement (a hint; code decides). */
  aiContradiction: boolean;
  /** Matched to a settled decision rather than an open question. */
  settled?: boolean;
}

/** "confirms": a reply that restates a settled decision. Information only: nothing to accept. */
export type ProposalState = "pending" | "accepted" | "rejected" | "kept_open" | "kept_original" | "confirms";

export interface Proposal extends ProposalDraft {
  id: string;
  round: number;
  state: ProposalState;
  /** Set when the freelancer chose "Use the reply" over an earlier statement. */
  supersedes?: string[];
  /** "confirms" proposals: the earlier evidence the reply agrees with. */
  agreesWith?: { sentenceId: string; quote: string }[];
}

export type UnverifiedReason = "unknown_question" | "sentence_not_found" | "quote_not_in_sentence";

/** A model match that failed verification: shown, never offered for acceptance. */
export interface UnverifiedMatch {
  questionId: string;
  question: string | null;
  sentenceId: string;
  quote: string;
  reason: UnverifiedReason;
}

/** What /api/match-reply returns. */
export interface MatchResult {
  /** Reply sentences R…, offsets into the reply text. */
  sentences: Sentence[];
  proposals: ProposalDraft[];
  unverified: UnverifiedMatch[];
  /** Ids of the questions sent that no verified match answers. */
  unanswered: string[];
  /** retries: transient-error retries (503, 429, timeout), 0 or 1. */
  meta: { model: string; ms: number; retries: number; cached?: boolean };
}

export interface MatchErrorResponse {
  error: string;
}

export interface ReplyState {
  /** Every reply matched so far, as pasted: the client's words are never discarded. */
  texts: string[];
  /** All reply sentences, R1…Rn across replies, in the shared offset space (after the request). */
  sentences: Sentence[];
  proposals: Proposal[];
  /** Results of the latest reply only. `unused`: its sentences no verified match quotes. */
  last: { round: number; unanswered: string[]; unverified: UnverifiedMatch[]; unused: string[] } | null;
  /** Length of the reply log (replies joined by a blank line). */
  logLength: number;
  nextProposal: number;
}

export const EMPTY_REPLIES: ReplyState = { texts: [], sentences: [], proposals: [], last: null, logLength: 0, nextProposal: 1 };

/**
 * Reply offsets live after the request's, so one Span type serves both texts:
 * a request highlight can never land on a reply sentence, or the reverse.
 */
export function replyBase(analysis: Pick<AnalyzeResponse, "sentences">): number {
  return (analysis.sentences.at(-1)?.end ?? 0) + 2;
}

/**
 * Adds one matched reply: its sentences, its proposals and its unanswered list.
 * `analysis` is the effective analysis (accepted answers included).
 * Answers to open questions are pending. Answers to settled decisions are
 * checked by code: a disagreement becomes a pending conflict (never applied
 * without a choice); a clear agreement is kept as "confirms" (information
 * only); anything else is dropped and its sentence listed as not matched.
 */
export function addMatchResult(
  state: ReplyState,
  analysis: Pick<AnalyzeResponse, "sentences" | "items">,
  reply: string,
  result: Pick<MatchResult, "sentences" | "proposals" | "unverified" | "unanswered">,
): ReplyState {
  const gap = state.texts.length ? 2 : 0;
  const offset = replyBase(analysis) + state.logLength + gap;
  const shift = (s: Span): Span => ({ start: s.start + offset, end: s.end + offset });
  const round = state.texts.length + 1;
  const proposals: Proposal[] = [];
  for (const p of result.proposals) {
    const proposal: Proposal = {
      ...p,
      offsets: shift(p.offsets),
      clauseOffsets: shift(p.clauseOffsets),
      ...(p.hedgeOffsets && { hedgeOffsets: p.hedgeOffsets.map(shift) }),
      id: `P${state.nextProposal + proposals.length}`,
      round,
      state: "pending",
    };
    const conflicts = findContradictions(proposal, analysis.items);
    const agrees = conflicts.length ? [] : findAgreements(proposal, analysis.items);
    if (p.settled && conflicts.length === 0) {
      if (agrees.length === 0) continue;
      proposal.state = "confirms";
      proposal.agreesWith = agrees.map((i) => ({ sentenceId: i.sentenceId, quote: i.quote }));
    }
    proposal.label = replyLabel(p, [...conflicts, ...agrees, ...analysis.items]);
    proposals.push(proposal);
  }
  return {
    texts: [...state.texts, reply],
    sentences: [...state.sentences, ...result.sentences.map((s) => ({ ...s, ...shift(s) }))],
    proposals: [...state.proposals, ...proposals],
    last: {
      round,
      unanswered: result.unanswered,
      unverified: result.unverified,
      unused: result.sentences.map((s) => s.id).filter((id) => !proposals.some((p) => p.sentenceId === id)),
    },
    logLength: state.logLength + gap + reply.length,
    nextProposal: state.nextProposal + proposals.length,
  };
}

/**
 * The title an answer gets in the brief: the model's label when it reads as a
 * title; else the label of the brief's item it matches on that decision
 * ("Online payments"), in the order given; else the decision's name. Never an
 * id like "payment". Items code derived from a vague word ('Launch date:
 * "ASAP"') are not titles for an answer.
 */
export function replyLabel(p: Pick<ProposalDraft, "label" | "decision">, items: readonly BriefItem[]): string {
  if (isHumanLabel(p.label)) return p.label.trim();
  const own = items.find(
    (i) => inRow(i, p.decision) && i.status !== "Rejected" && !i.derivedFrom && !i.fromReply && isHumanLabel(i.label),
  );
  return own?.label ?? decisionName(p.decision);
}

const inRow = (item: BriefItem, decision: ChecklistDecision) =>
  item.decision === decision || (decision === "online_ordering" && item.decision === "fulfilment");

/** The item an accepted proposal adds to the brief. */
export function proposalItem(p: Proposal): BriefItem {
  const status: BriefItem["status"] = p.status === "Clear" ? p.itemStatus : "Unclear";
  const reasons = [...p.reasons];
  if (p.status === "Partial" && !reasons.some(lowersStatus)) {
    reasons.push(PARTIAL_REASON);
  }
  return {
    id: `R${p.id}`,
    label: p.label,
    decision: p.decision,
    modality: p.modality,
    status,
    reasons,
    sentenceId: p.sentenceId,
    quote: p.quote,
    clause: p.clause,
    offsets: p.offsets,
    clauseOffsets: p.clauseOffsets,
    ...(p.hedgeOffsets && { hedgeOffsets: p.hedgeOffsets }),
    ...(p.parsedDate && { parsedDate: p.parsedDate }),
    ...(p.fulfilment?.length && { fulfilment: p.fulfilment }),
    fromReply: true,
  };
}

const NOT_LOWERING = new Set(["explicit exclusion", "milestone condition"]);
const lowersStatus = (r: string) => !r.startsWith("stated as ") && !NOT_LOWERING.has(r);

/** Reason on a Partial answer that no wording check explains. */
export const PARTIAL_REASON = "partial answer in reply";

function contentWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length > 2 && !STOP.has(w))
      .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w)),
  );
}
const STOP = new Set(
  "the and for but not you our your we want need would like please also just only site website page can will don doesn".split(" "),
);

/** An exclusion and a request are about the same thing when half the excluded words recur. */
function sameThing(excluded: BriefItem, positive: BriefItem): boolean {
  const ex = contentWords(excluded.clause ?? excluded.quote);
  if (ex.size === 0) return false;
  const pos = contentWords(positive.clause ?? positive.quote);
  let shared = 0;
  for (const w of ex) if (pos.has(w)) shared++;
  return shared * 2 >= ex.size;
}

/**
 * Code-detected contradictions: the decision already has a Confirmed or
 * Out-of-scope item and the answer disagrees with it (wanted vs ruled out,
 * a different date, pickup vs delivery). Never decided by the model.
 */
export function findContradictions(p: Proposal, items: readonly BriefItem[]): BriefItem[] {
  if (p.status === "Ambiguous") return [];
  const answer = proposalItem(p);
  return items.filter((earlier) => {
    if (earlier.status !== "Confirmed" && earlier.status !== "OutOfScope") return false;
    if (!inRow(earlier, p.decision) || earlier.id === answer.id) return false;
    if (!disagree(earlier, answer, "")) return false;
    if (earlier.status === "OutOfScope") return sameThing(earlier, answer);
    if (answer.status === "OutOfScope") return sameThing(answer, earlier);
    return true; // both ask for something, with a different date or fulfilment
  });
}

/**
 * A clear answer that restates a settled decision: same side (wanted / ruled
 * out) and the same date, or the same thing in the same words.
 */
export function findAgreements(p: Proposal, items: readonly BriefItem[]): BriefItem[] {
  if (p.status !== "Clear") return [];
  const answer = proposalItem(p);
  return items.filter((earlier) => {
    if (earlier.status !== "Confirmed" && earlier.status !== "OutOfScope") return false;
    if (!inRow(earlier, p.decision) || (earlier.status === "OutOfScope") !== (answer.status === "OutOfScope")) return false;
    if (earlier.parsedDate && answer.parsedDate) return earlier.parsedDate === answer.parsedDate;
    return sameThing(earlier, answer);
  });
}

export type ReplyAction =
  | { type: "accept"; id: string }
  | { type: "reject"; id: string }
  | { type: "keepOpen"; id: string }
  | { type: "useReply"; id: string }
  | { type: "keepOriginal"; id: string };

/**
 * Pure reducer. Only pending proposals change, so a rejected proposal can never
 * be applied later. Accepting needs Clear or Partial and no contradiction;
 * a contradiction needs an explicit "use the reply" or "keep the original".
 */
export function applyReplyAction(state: ReplyState, analysis: AnalyzeResponse, action: ReplyAction): ReplyState {
  const p = state.proposals.find((x) => x.id === action.id);
  if (!p || p.state !== "pending") return state;
  const acceptable = p.status !== "Ambiguous";
  const conflicts = acceptable ? findContradictions(p, withReplies(analysis, state).items) : [];
  const set = (patch: Partial<Proposal>): ReplyState => ({
    ...state,
    proposals: state.proposals.map((x) => (x.id === p.id ? { ...x, ...patch } : x)),
  });

  switch (action.type) {
    case "accept":
      return acceptable && conflicts.length === 0 ? set({ state: "accepted" }) : state;
    case "reject":
      return set({ state: "rejected" });
    case "keepOpen":
      return set({ state: "kept_open" });
    case "useReply":
      return acceptable && conflicts.length > 0 ? set({ state: "accepted", supersedes: conflicts.map((i) => i.id) }) : state;
    case "keepOriginal":
      return conflicts.length > 0 ? set({ state: "kept_original" }) : state;
  }
}

const words = (text: string, n: number) => text.trim().split(/\s+/).slice(0, n).join(" ");

/** The narrower question a Partial answer leaves behind. */
export function followUpText(p: Pick<Proposal, "quote" | "reasons" | "decision" | "label">): string {
  const said = `You said “${p.quote}”.`;
  if (p.reasons.includes("no concrete date")) return `${said} Which exact date should we plan for?`;
  if (p.reasons.some(isTentativeReason)) return `${said} Is that a firm yes for this project?`;
  if (p.reasons.includes("conditional")) return `${said} What does that depend on?`;
  if (p.reasons.includes("weak negative, not an exclusion")) return `${said} Should we include it, or leave it out?`;
  return `${said} What else should we know to settle ${decisionName(p.decision, p.label).toLowerCase()}?`;
}

/**
 * The analysis with accepted reply answers layered on: new evidence items,
 * superseded earlier items ("use the reply"), a recomputed checklist,
 * coverage and resolution, answered questions marked (ids unchanged) and
 * follow-up questions for Partial answers appended at the end.
 */
export function withReplies(analysis: AnalyzeResponse, state: ReplyState): AnalyzeResponse {
  const accepted = state.proposals.filter((p) => p.state === "accepted");
  if (accepted.length === 0) return analysis;

  const items: BriefItem[] = analysis.items.map((i) => ({ ...i, reasons: [...i.reasons] }));
  const byId = new Map(items.map((i) => [i.id, i]));
  const followUps: Question[] = [];
  const answered = new Map<string, string>();
  const priorityOf = new Map<string, Priority>(analysis.questions.map((q) => [q.id, q.priority]));

  for (const p of accepted) {
    const item = proposalItem(p);
    item.clarifies = items.filter((i) => inRow(i, p.decision) && !i.fromReply && i.status !== "Rejected").map((i) => i.id);
    for (const id of p.supersedes ?? []) {
      const earlier = byId.get(id);
      if (!earlier || earlier.status === "Superseded") continue;
      earlier.status = "Superseded";
      earlier.supersededBy = item.id;
      earlier.correctionMarker = words(p.quote, 3);
      earlier.reasons.push(`corrected by the client in ${p.sentenceId}`);
      item.supersedes = [...(item.supersedes ?? []), id];
    }
    // A clear answer settles the decision: the open statements it answers are kept as evidence, marked clarified.
    if (item.status !== "Unclear") {
      for (const earlier of items.filter((i) => inRow(i, p.decision) && i.status === "Unclear")) {
        earlier.status = "Superseded";
        earlier.supersededBy = item.id;
        earlier.correctionMarker = words(p.quote, 3);
        earlier.reasons.push(`clarified by the client in ${p.sentenceId}`);
        item.supersedes = [...(item.supersedes ?? []), earlier.id];
      }
    }
    items.push(item);
    byId.set(item.id, item);
    if (!answered.has(p.questionId)) answered.set(p.questionId, p.sentenceId);
    if (item.status === "Unclear") {
      followUps.push({
        id: `F${p.id}`,
        kind: "clarify_item",
        priority: priorityOf.get(p.questionId) ?? "Medium",
        text: followUpText(p),
        decision: p.decision,
        itemIds: [item.id],
        defaultIncluded: true,
      });
      priorityOf.set(`F${p.id}`, priorityOf.get(p.questionId) ?? "Medium");
    }
  }

  const { rows, coverage, resolution } = buildChecklist(items);
  const questions = [...analysis.questions, ...followUps].map((q) => {
    const by = answered.get(q.id);
    return by ? { ...q, answeredIn: by } : q;
  });
  return { ...analysis, items, checklist: rows, coverage, resolution, questions };
}

/**
 * Every open question with a decision, as the model sees it: unticked and
 * removed ones included (the client may answer what they weren't asked).
 * `shownText` gives the wording the client saw, when the freelancer edited it.
 */
export function matchContext(effective: AnalyzeResponse, shownText: (questionId: string) => string | undefined): MatchQuestion[] {
  return [...openContext(effective, shownText), ...settledContext(effective)];
}

function openContext(effective: AnalyzeResponse, shownText: (questionId: string) => string | undefined): MatchQuestion[] {
  const byId = new Map(effective.items.map((i) => [i.id, i]));
  return effective.questions
    .filter((q): q is Question & { decision: ChecklistDecision } => q.decision !== null && !q.answeredIn)
    .map((q) => {
      const row = effective.checklist.find((r) => r.decision === q.decision);
      const evidence = (row?.itemIds ?? [])
        .map((id) => byId.get(id))
        .filter((i) => i !== undefined)
        .map((i) => ({ sentenceId: i.sentenceId, quote: i.quote, status: i.status }));
      return { id: q.id, decision: q.decision, text: shownText(q.id) ?? q.text, state: row?.state ?? "Missing", evidence };
    });
}

/** Settled decisions with no open question, with their current evidence. */
function settledContext(effective: AnalyzeResponse): MatchQuestion[] {
  const byId = new Map(effective.items.map((i) => [i.id, i]));
  const asked = new Set(effective.questions.filter((q) => q.decision && !q.answeredIn).map((q) => q.decision));
  return effective.checklist
    .filter((row) => row.state === "Settled" && !asked.has(row.decision))
    .map((row) => {
      const items = row.itemIds.map((id) => byId.get(id)).filter((i) => i !== undefined);
      return {
        id: `D:${row.decision}`,
        decision: row.decision,
        text: `Already settled: ${decisionName(row.decision, items[0]?.label)}${row.note ? ` (${row.note})` : ""}`,
        state: row.state,
        evidence: items.map((i) => ({ sentenceId: i.sentenceId, quote: i.quote, status: i.status })),
        settled: true,
      };
    });
}
