import { buildChecklist, CHECKLIST_DECISIONS, type ChecklistDecision, type ChecklistRow } from "./checklist";
import { asksYou, conditionAndFallback, hasCondition, isDelegatedReason, isFallbackClause, isUnknownReason, SETTLED_BY_YOU_REASON, type Span } from "./clause";
import { decisionName, featureTitle, formatIsoDate, isHumanLabel, reasonLabel } from "./copy";
import { isFiller } from "./filler";
import { styleChoice } from "./style";
import { compareLaunch, targetAndLatest, type LaunchRange } from "./launch-range";
import { buildQuestions, followUpForItems, followUpQuestion, paymentMethodQuestion, type Priority, type Question } from "./questions";

export { paymentMethodQuestion };
import type { Modality } from "./schema";
import type { Sentence } from "./sentences";
import { DECISION_PARTS, disagree, isAdditive, parkedKind, PART_NAMES, type BriefItem, type DecisionPart, type FulfilmentMode } from "./status";

export { PART_NAMES };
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
  /**
   * A decision with no open question that isn't settled either: dormant or not
   * yet in the brief ("D:<decision>"), e.g. delivery area before ordering is
   * mentioned. Never "unanswered".
   */
  dormant?: boolean;
  /** NEW_TARGET: a requirement the brief doesn't cover yet. Never "unanswered". */
  isNew?: boolean;
}

/**
 * What a group of reply passages does to the brief (D2). The model suggests
 * one; code decides: "changes" only when code finds the contradiction,
 * "confirms" only when code finds the agreement, "later" also when code sees
 * deferral wording, and "none" is never a proposal.
 */
export const REPLY_KINDS = ["answers", "confirms", "changes", "refines", "later", "reopens", "none"] as const;
export type ReplyKind = (typeof REPLY_KINDS)[number];

/** The match target for requirements the brief doesn't cover yet (reservations, an Instagram link). */
export const NEW_TARGET = "NEW";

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
  /** launch_date: the interval the answer allows. */
  launch?: LaunchRange;
  fulfilment?: FulfilmentMode[];
  /** The model thinks this disagrees with an earlier statement (a hint; code decides). */
  aiContradiction: boolean;
  /** Matched to a settled decision rather than an open question. */
  settled?: boolean;
  /** Unset: answers (or, once added, what code decided: changes / confirms). */
  kind?: ReplyKind;
  /**
   * The answer clause by clause, each checked on its own ("We already bought
   * sweetcrumbs.in" | "I don't know anything about hosting"). Only set when there
   * is more than one, or the decision is answered in parts; otherwise the fields
   * above describe the single passage.
   */
  passages?: Passage[];
  /**
   * Passages (indexes into passages) that disagree with each other ("15 January"
   * in R2, "20 January" in R5): the freelancer must pick one before anything applies.
   */
  innerConflict?: number[];
}

/** One clause of a reply answer, with its own wording checks. Offsets as on ProposalDraft. */
export interface Passage {
  sentenceId: string;
  quote: string;
  clause: string;
  offsets: Span;
  clauseOffsets: Span;
  /** After code checks (and the model's status, when code can't say which clause the model doubted). */
  status: MatchStatus;
  itemStatus: "Confirmed" | "Unclear" | "OutOfScope";
  reasons: string[];
  hedgeOffsets?: Span[];
  parsedDate?: string;
  /** launch_date: the interval these words allow. */
  launch?: LaunchRange;
  fulfilment?: FulfilmentMode[];
  /** domain_hosting: which part this clause answers. Unset: the decision as a whole. */
  part?: DecisionPart;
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
  /** A launch date inside an earlier interval: the earlier items it makes more specific ("Refines S7"). */
  narrows?: string[];
  /**
   * "Pages: home, menu, contact and a gallery" after "Pages: home, menu, contact": the answer repeats an
   * earlier Confirmed item and adds to it. Accepting it replaces those items (kept as evidence, marked updated).
   */
  extends?: string[];
  /** "Accept anyway" on an Ambiguous or Partial answer: settled by your click, never by code. */
  settledByYou?: boolean;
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
  /** Reply sentences that are only context or small talk (kind "none"): never listed as unmatched. */
  none?: string[];
  /** retries: transient-error retries (503, 429, timeout), 0 or 1. */
  meta: { model: string; ms: number; retries: number; cached?: boolean; precomputed?: boolean };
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
  /**
   * Results of the latest reply only. `unused`: its sentences no verified match quotes.
   * `askedYou`: "Share some sample designs": asked of you, nothing in the brief changes (absent in older saves).
   */
  last: { round: number; unanswered: string[]; unverified: UnverifiedMatch[]; unused: string[]; askedYou?: string[] } | null;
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
  result: Pick<MatchResult, "sentences" | "proposals" | "unverified" | "unanswered" | "none">,
): ReplyState {
  const gap = state.texts.length ? 2 : 0;
  const offset = replyBase(analysis) + state.logLength + gap;
  const shift = (s: Span): Span => ({ start: s.start + offset, end: s.end + offset });
  const round = state.texts.length + 1;
  const proposals: Proposal[] = [];
  // "Share some sample designs": a request to you. Listed for you, never a change to the brief.
  const askedYou = new Set(result.sentences.filter((s) => asksYou(s.text)).map((s) => s.id));
  for (const p of result.proposals) {
    if (passagesOf(p).every((x) => askedYou.has(x.sentenceId) && asksYou(x.clause))) continue;
    const proposal: Proposal = {
      ...p,
      offsets: shift(p.offsets),
      clauseOffsets: shift(p.clauseOffsets),
      ...(p.hedgeOffsets && { hedgeOffsets: p.hedgeOffsets.map(shift) }),
      ...(p.passages && {
        passages: p.passages.map((x) => ({
          ...x,
          offsets: shift(x.offsets),
          clauseOffsets: shift(x.clauseOffsets),
          ...(x.hedgeOffsets && { hedgeOffsets: x.hedgeOffsets.map(shift) }),
        })),
      }),
      id: `P${state.nextProposal + proposals.length}`,
      round,
      state: "pending",
    };
    // "Not in the first version; maybe later": a note for later, never a contradiction of the v1 decision.
    if (p.kind === "later") {
      proposal.label = laterLabel(p);
      proposals.push(proposal);
      continue;
    }
    // "Actually, maybe they should register… Let's discuss this": the settled decision is reopened, not reversed.
    if (p.kind === "reopens") {
      const earlier = analysis.items.filter(
        (i) => inRow(i, p.decision) && (i.status === "Confirmed" || i.status === "OutOfScope") && !i.fromReply,
      );
      const { reasons, reconsider } = reopenReasons(proposal, earlier);
      proposal.reasons = [...new Set([...p.reasons.filter((r) => !r.startsWith("stated as ")), ...reasons])];
      // The brief item quotes the words that reopen the decision, not a restatement of it.
      if (reconsider) Object.assign(proposal, { sentenceId: reconsider.sentenceId, quote: reconsider.quote, clause: reconsider.clause, offsets: reconsider.offsets, clauseOffsets: reconsider.clauseOffsets });
      proposal.label = `${earlier[0]?.label ?? decisionName(p.decision, p.label)}: client is reconsidering`;
      proposals.push(proposal);
      continue;
    }
    const conflicts = findContradictions(proposal, analysis.items);
    // "January 28th" after "by the end of January": inside the earlier interval, so it makes the date more
    // specific. Never a change, whatever the model said; both quotes stay in the trace.
    const narrowed = conflicts.length ? [] : narrowedLaunches(proposal, analysis.items);
    if (narrowed.length && proposal.launch) {
      proposal.kind = "refines";
      proposal.narrows = narrowed.map((i) => i.id);
      proposal.label = launchLabel(proposal.launch);
      proposals.push(proposal);
      continue;
    }
    // A refinement adds to an item; only a contradiction makes it a change.
    if (p.kind === "refines" && conflicts.length === 0) {
      proposal.label = replyLabel(p, analysis.items);
      proposals.push(proposal);
      continue;
    }
    if (p.kind === "refines" || p.kind === "confirms" || p.kind === "changes") delete proposal.kind;
    const agrees = conflicts.length ? [] : findAgreements(proposal, analysis.items);
    // Repeats an earlier answer and adds to it: an update for Accept, never "Confirms" (which would drop the addition).
    const extended = extendedItems(proposal, agrees);
    if (conflicts.length) proposal.kind = "changes";
    if (extended.length) {
      proposal.kind = "refines";
      proposal.extends = extended.map((i) => i.id);
    } else if (p.settled && conflicts.length === 0 && agrees.length === 0 && passagesOf(p).some((x) => isAdditive(x.clause))) {
      // "Actually, delivery too" on a settled decision: an added option, shown for Accept.
      proposal.kind = "refines";
    } else if (p.settled && conflicts.length === 0) {
      if (agrees.length === 0) continue;
      proposal.state = "confirms";
      proposal.kind = "confirms";
      proposal.agreesWith = agrees.map((i) => ({ sentenceId: i.sentenceId, quote: i.quote }));
    } else if (conflicts.length === 0 && restatesOnly(proposal, analysis.items)) {
      // "We still don't want online ordering": the brief already says this. Never a second item.
      proposal.state = "confirms";
      proposal.kind = "confirms";
      proposal.agreesWith = agrees.map((i) => ({ sentenceId: i.sentenceId, quote: i.quote }));
    }
    proposal.label = delegationLabel(p) ?? replyLabel(p, [...conflicts, ...agrees, ...analysis.items]);
    // "Jan 28 is ideal, but Feb 5 is the absolute latest": one item, titled with both dates.
    if (proposal.launch?.target && !conflicts.length) proposal.label = launchLabel(proposal.launch);
    // "In about 10 days": "Launch around 31 Dec 2026 ('about 10 days')".
    const around = approximateLabel(proposal);
    if (around) proposal.label = around;
    // "2" or "Warm and friendly, please": "Visual style: warm and friendly" in Review, Brief and exports.
    const style = styleTitle(proposal);
    if (style) proposal.label = style;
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
      // "Hi!" or "Thanks so much" is not an unmatched answer.
      unused: result.sentences
        .filter((s) => !isFiller(s.text) && !result.none?.includes(s.id) && !askedYou.has(s.id))
        .map((s) => s.id)
        .filter((id) => !proposals.some((p) => passagesOf(p).some((x) => x.sentenceId === id))),
      askedYou: [...askedYou].filter((id) => !proposals.some((p) => passagesOf(p).some((x) => x.sentenceId === id))),
    },
    logLength: state.logLength + gap + reply.length,
    nextProposal: state.nextProposal + proposals.length,
  };
}

/**
 * The title of a visual-style answer: "Visual style: <answer>", the answer
 * lower-cased at the start ("warm and friendly"); a chosen option is named as
 * the option. Not for a recommendation request, a deferral or a reopening.
 */
export function styleTitle(p: Pick<ProposalDraft, "decision" | "kind" | "answer" | "label" | "quote" | "reasons">): string | null {
  if (p.decision !== "visual_style" || p.kind === "later" || p.kind === "reopens" || p.reasons.some(isDelegatedReason)) return null;
  const choice = styleChoice(p.quote);
  const answer = (choice?.kind === "option" ? choice.option : p.answer || p.label)
    .trim()
    .replace(/^visual\s+style\s*[:·-]\s*/i, "")
    .replace(/[.!]+$/, "");
  if (!answer) return null;
  // Lower-case the first letter, but keep acronyms ("UI", "80s" stays as written).
  const lowered = /^[A-Z][a-z]/.test(answer) ? answer[0].toLowerCase() + answer.slice(1) : answer;
  return `Visual style: ${lowered}`;
}

/**
 * "You can suggest what would be best" asks for a recommendation: it never
 * becomes a deliverable such as "Hosting setup". Its title says so.
 */
export function delegationLabel(p: ProposalDraft): string | null {
  if (!p.reasons.some(isDelegatedReason)) return null;
  const parts = partsOf(p);
  const open = parts.filter((o) => o.passages.some((x) => x.reasons.some(isDelegatedReason)));
  // Another part is settled too ("Domain: already bought"): the answer is about the whole decision.
  if (parts.length > 1 && parts.some((o) => o.status === "Clear")) return decisionName(p.decision, p.label);
  const topic = open.length === 1 ? PART_NAMES[open[0].part] : decisionName(p.decision, p.label);
  return `${topic}: recommendation requested`;
}

/**
 * The title an answer gets in the brief: the model's label when it reads as a
 * title; else the label of the brief's item it matches on that decision
 * ("Online payments"), in the order given; else the decision's name. Never an
 * id like "payment". Items code derived from a vague word ('Launch date:
 * "ASAP"') are not titles for an answer.
 */
export function replyLabel(p: Pick<ProposalDraft, "label" | "decision"> & { quote?: string }, items: readonly BriefItem[]): string {
  // A new feature is named from its own words, never after another "other" item or as "Something else".
  if (p.decision === "other") return featureTitle(p.label, p.quote ?? "");
  if (isHumanLabel(p.label)) return p.label.trim();
  const own = items.find(
    (i) => inRow(i, p.decision) && i.status !== "Rejected" && !i.derivedFrom && !i.fromReply && isHumanLabel(i.label),
  );
  return own?.label ?? decisionName(p.decision);
}

const inRow = (item: BriefItem, decision: ChecklistDecision) =>
  item.decision === decision || (decision === "online_ordering" && item.decision === "fulfilment");

/**
 * Several statuses as one: all Clear → Clear; any Ambiguous → Partial when
 * something is Clear, else Ambiguous; otherwise Partial.
 */
export function combineStatuses(statuses: readonly MatchStatus[]): MatchStatus {
  if (statuses.every((s) => s === "Clear")) return "Clear";
  if (statuses.includes("Ambiguous")) return statuses.includes("Clear") ? "Partial" : "Ambiguous";
  return "Partial";
}

/** The proposal's passages; a proposal saved before passages existed is its own single passage. */
export function passagesOf(p: ProposalDraft): Passage[] {
  if (p.passages?.length) return p.passages;
  return [
    {
      sentenceId: p.sentenceId,
      quote: p.quote,
      clause: p.clause,
      offsets: p.offsets,
      clauseOffsets: p.clauseOffsets,
      status: p.status,
      itemStatus: p.itemStatus,
      reasons: p.reasons,
      ...(p.hedgeOffsets && { hedgeOffsets: p.hedgeOffsets }),
      ...(p.parsedDate && { parsedDate: p.parsedDate }),
      ...(p.launch && { launch: p.launch }),
      ...(p.fulfilment && { fulfilment: p.fulfilment }),
    },
  ];
}


const PART_WORDS: Record<DecisionPart, RegExp> = {
  domain: /\bdomains?\b|\b[a-z0-9-]+\.(?:com|in|co\.in|co\.uk|co|net|org|io|shop|store|biz|uk)\b|\burl\b|\bweb\s*address\b/i,
  hosting: /\bhost(?:ing|ed)?\b|\bservers?\b/i,
};

/**
 * domain_hosting: each passage answers the part it names. A passage naming
 * neither takes the part of its nearest neighbour ("I don't know about
 * hosting. You can suggest what's best." → both hosting); one naming both
 * covers both. When no passage names a part, there are no parts.
 */
export function assignParts(decision: ChecklistDecision, passages: readonly Passage[]): Passage[] {
  const parts = DECISION_PARTS[decision];
  if (!parts) return [...passages];
  const hits = passages.map((p) => parts.filter((part) => PART_WORDS[part].test(p.clause)));
  if (hits.every((h) => h.length === 0)) return passages.map(withoutPart);
  const named = hits.map((h) => (h.length === 1 ? h[0] : undefined));
  return passages.map((x, i) => {
    const p = withoutPart(x);
    if (hits[i].length > 1) return p; // both parts
    let part = named[i];
    for (let j = i - 1; !part && j >= 0; j--) part = hits[j].length === 1 ? named[j] : undefined;
    for (let j = i + 1; !part && j < named.length; j++) part = hits[j].length === 1 ? named[j] : undefined;
    return part ? { ...p, part } : p;
  });
}

function withoutPart(p: Passage): Passage {
  const copy = { ...p };
  delete copy.part;
  return copy;
}

export interface PartOutcome {
  part: DecisionPart;
  status: MatchStatus;
  passages: Passage[];
  /** The reply says nothing about this part. */
  missing?: boolean;
}

/** Each part the answer names, with its combined status. Empty when the answer has no parts. */
export function partsOf(p: ProposalDraft): PartOutcome[] {
  const passages = passagesOf(p);
  const named = new Set(passages.flatMap((x) => (x.part ? [x.part] : [])));
  if (named.size === 0) return [];
  // Parts the reply doesn't mention stay open: "Domain: already bought · Hosting: not mentioned yet".
  // Only once a mentioned part settles: "Not sure about hosting" alone is just Partial.
  const outcomes = [...named].map((part) => {
    const own = passages.filter((x) => x.part === part || x.part === undefined);
    return { part, status: combineStatuses(own.map((x) => x.status)), passages: own } as PartOutcome;
  });
  if (!outcomes.some((o) => o.status === "Clear")) return outcomes;
  const all = (p.decision && DECISION_PARTS[p.decision]) || [...named];
  return all.map(
    (part) =>
      outcomes.find((o) => o.part === part) ?? { part, status: "Partial" as MatchStatus, passages: [], missing: true },
  );
}

/** "not in the first version", "later once the website is running", "after launch", "phase 2". */
const DEFERRAL =
  /\b(?:not|n['’]t)\b[^.;]*\b(?:first|initial)\s+(?:version|release|launch)\b|\blater\s+(?:on\s+)?(?:once|when|after)\b|\b(?:after|post)[\s-](?:the\s+)?(?:site\s+|website\s+)?launch(?:es)?\b|\bonce\s+the\s+(?:site|website)\s+is\s+(?:running|live|up)\b|\b(?:phase|version)\s+(?:2|two)\b|\bv2\b/i;

/**
 * "later": the whole group is about after version 1 when the model says so or
 * any passage defers it. It never settles version 1, so it is never Clear.
 */
export function markLater<T extends ProposalDraft>(p: T): T {
  const deferred = p.kind === "later" || passagesOf(p).some((x) => DEFERRAL.test(x.clause));
  if (!deferred || p.kind === "refines") return p;
  return { ...p, kind: "later", status: p.status === "Clear" ? "Partial" : p.status };
}

/** "Let's discuss this", "let's talk about it", "decide later": the client wants to talk it through. */
const DEFER = /\blet['’]?s\s+(?:discuss|talk)\b|\b(?:discuss|talk\s+about)\s+(?:it|this|that)\b|\bdecide\s+(?:it\s+|this\s+|that\s+)?later\b|\bcan\s+we\s+(?:discuss|talk)\b/i;

const hedged = (x: Passage) => x.reasons.some((r) => r.startsWith("tentative wording") || isUnknownReason(r));

/**
 * A passage on a settled (or ruled-out) decision that reconsiders it: the
 * model says so, or code sees tentative wording ("maybe", "might", "not
 * sure") or a wish to discuss it.
 */
function isReopening(d: ProposalDraft): boolean {
  if (!d.settled || d.kind === "later") return false;
  return d.kind === "reopens" || passagesOf(d).some((x) => (hedged(x) && !softDateAgreement(d, x)) || DEFER.test(x.clause));
}

/**
 * "January 28th should work for launch": a date, softly agreed. Code compares it with the settled
 * interval instead (refines or conflicts); "maybe February" still reopens the decision.
 */
function softDateAgreement(d: ProposalDraft, x: Passage): boolean {
  const tentative = x.reasons.filter((r) => r.startsWith("tentative wording"));
  return d.decision === "launch_date" && !!x.launch && tentative.length > 0 && tentative.every((r) => /^tentative wording: "should\b/i.test(r));
}

/**
 * D7 "reopens": a settled decision the client is reconsidering. Never Clear,
 * never a change of the decision itself: accepting makes it Unclear.
 */
export function markReopens<T extends ProposalDraft>(p: T): T {
  if (p.kind === "later" || !isReopening(p)) return p;
  const reopened: T = { ...p, kind: "reopens", status: p.status === "Clear" ? "Partial" : p.status, itemStatus: "Unclear" };
  delete reopened.innerConflict;
  return reopened;
}

/**
 * The roles in a reopening group, as reasons (shown on the card and the
 * brief item): the earlier decision, the passage reconsidering it, any
 * constraint, and "wants to discuss". Passages restating the earlier
 * decision ("order without creating an account") are read, not repeated.
 */
function reopenReasons(p: ProposalDraft, earlier: readonly BriefItem[]): { reasons: string[]; reconsider?: Passage } {
  const passages = passagesOf(p);
  const restates = (x: Passage, i: number) => earlier.some((e) => sameThing(e, asItem(p.decision, x, i)) || restatesPart(e, asItem(p.decision, x, i)));
  const reconsider = passages.find(hedged) ?? passages.find((x, i) => !restates(x, i) && !DEFER.test(x.clause));
  const constraints = passages.filter((x, i) => x !== reconsider && !hedged(x) && !DEFER.test(x.clause) && !restates(x, i));
  const reasons = [
    "reopened",
    ...earlier.slice(0, 1).map((e) => `earlier: "${e.quote}" (${e.sentenceId})`),
    ...(reconsider ? [`reconsidering: "${reconsider.quote}" (${reconsider.sentenceId})`] : []),
    ...constraints.map((x) => `constraint: "${x.quote}" (${x.sentenceId})`),
    ...(passages.some((x) => DEFER.test(x.clause)) ? ["client wants to discuss"] : []),
  ];
  return reconsider ? { reasons, reconsider } : { reasons };
}

const REOPEN_PARTS: [RegExp, string][] = [
  [/^earlier: (".+" \([SR]\d+\))$/, "Earlier decision"],
  [/^reconsidering: (".+" \(R\d+\))$/, "Reconsidering"],
  [/^constraint: (".+" \(R\d+\))$/, "Constraint"],
];

/** "Earlier decision: … · Reconsidering: … · Constraint: … · Client wants to discuss", or null. */
export function reopenSummary(reasons: readonly string[]): string | null {
  if (!reasons.includes("reopened")) return null;
  const parts = reasons.flatMap((r) => REOPEN_PARTS.flatMap(([re, name]) => {
    const m = re.exec(r);
    return m ? [`${name}: ${m[1].replace(/^"(.+)"/, "“$1”")}`] : [];
  }));
  return [...parts, ...(reasons.includes("client wants to discuss") ? ["Client wants to discuss"] : [])].join(" · ");
}

/** "Blog: not in version 1; possible after launch". */
export function laterLabel(p: Pick<ProposalDraft, "decision" | "label" | "questionId" | "quote">): string {
  const topic = p.decision === "other" ? featureTitle(p.label, p.quote) : decisionName(p.decision, p.label);
  return `${topic}: not in version 1; possible after launch`;
}

/**
 * An answer in parts that leaves one unmentioned ("We have already registered
 * the domain") is Partial: the domain can settle, hosting stays open.
 */
export function markMissingParts<T extends ProposalDraft>(p: T): T {
  const missing = partsOf(p).filter((o) => o.missing);
  if (missing.length === 0) return p;
  return {
    ...p,
    status: p.status === "Clear" ? "Partial" : p.status,
    reasons: [...new Set([...p.reasons, ...missing.map((o) => `not mentioned: ${o.part}`)])],
  };
}

/**
 * "We'd like X, but only if Y. If Y isn't possible, we'll Z": one answer
 * that keeps its condition and fallback visible ("Condition: Y · Fallback:
 * Z"). Never Clear: nothing is settled until the condition is.
 */
export function markConditions<T extends ProposalDraft>(p: T): T {
  const found = conditionAndFallback(passagesOf(p).map((x) => x.clause));
  if (!found) return p;
  const reasons = ["conditional", `condition: "${found.condition}"`, ...(found.fallback ? [`fallback: "${found.fallback}"`] : [])];
  return {
    ...p,
    status: p.status === "Clear" ? "Partial" : p.status,
    itemStatus: "Unclear",
    reasons: [...new Set([...p.reasons, ...reasons])],
  };
}

/** "Condition: Y · Fallback: Z · Also activates: Payment (UPI)" from an answer's reasons, or null. */
export function conditionSummary(reasons: readonly string[]): string | null {
  const value = (key: string) => reasons.map((r) => new RegExp(`^${key}: "(.+)"$`).exec(r)?.[1]).find(Boolean);
  const condition = value("condition");
  if (!condition) return null;
  const fallback = value("fallback");
  const also = reasons.filter((r) => r.startsWith("also activates: ")).map(reasonLabel);
  return [`Condition: ${condition}`, ...(fallback ? [`Fallback: ${fallback}`] : []), ...also].join(" · ");
}

/**
 * Sentences that elaborate a grouped item join its group (F1: "We could
 * publish articles about our projects every month" with the blog). A group
 * joins another when the model linked them (the same decision, the other
 * being a later or reopening group) or when it names that item's keyword
 * ("Blog articles" → blog). Restatements and changes never join; a refinement
 * joins only by keyword. Anything else stays as it was.
 */
export function joinElaborations(groups: readonly ProposalDraft[]): ProposalDraft[] {
  let out = [...groups];
  for (const original of groups) {
    if (!out.includes(original) || original.kind === "confirms" || original.kind === "refines") continue;
    let host: ProposalDraft = original;
    const keywords = contentWords(host.questionId === NEW_TARGET ? host.label : decisionName(host.decision, host.label));
    for (const g of [...out]) {
      if (g === host || g.kind === "confirms" || g.kind === "changes" || g.innerConflict?.length) continue;
      const linked = g.questionId === host.questionId && (host.kind === "later" || host.kind === "reopens");
      const words = contentWords(`${g.label} ${passagesOf(g).map((x) => x.clause).join(" ")}`);
      const named = g.questionId === NEW_TARGET && [...keywords].some((w) => words.has(w));
      if (!linked && !named) continue;
      const merged = groupByQuestion([host, { ...g, questionId: host.questionId, decision: host.decision, label: host.label, ...(host.kind ? { kind: host.kind } : {}) }])[0];
      out = out.filter((x) => x !== g).map((x) => (x === host ? merged : x));
      host = merged;
    }
  }
  return out;
}

const PAYMENT_METHODS = /\b(?:UPI|cards?|cash|net\s*banking|wallets?|PayPal|Stripe|bank\s+transfers?)\b/gi;
const sentenceNo = (id: string) => Number(id.replace(/^\D+/, ""));

/**
 * A conditional new feature told over several groups, as the model often
 * splits it (F6): the fallback group ("If UPI isn't possible, we'll continue
 * with manual registration") joins the group with the condition, and a payment
 * answer quoting only the condition's own sentences is that feature's payment
 * trigger, shown inside it ("Also activates: Payment (UPI)"), not a card.
 */
export function mergeConditionalGroups(groups: readonly ProposalDraft[]): ProposalDraft[] {
  let out = [...groups];
  for (const original of groups) {
    let p = out.find((g) => g === original);
    if (!p || !passagesOf(p).some((x) => hasCondition(x.clause))) continue;
    const mine = new Set(passagesOf(p).map((x) => x.sentenceId));
    const last = Math.max(...[...mine].map(sentenceNo));
    for (const q of [...out]) {
      if (q === p) continue;
      const qs = passagesOf(q);
      const fallback = qs.every((x) => isFallbackClause(x.clause) && sentenceNo(x.sentenceId) >= last && sentenceNo(x.sentenceId) <= last + 2);
      const trigger = q.decision === "payment" && p.decision !== "payment" && qs.every((x) => mine.has(x.sentenceId));
      if (!fallback && !trigger) continue;
      const at = out.indexOf(p);
      let next: ProposalDraft;
      if (fallback) {
        next = groupByQuestion([p, { ...q, questionId: p.questionId, decision: p.decision, label: p.label, ...(p.kind ? { kind: p.kind } : {}) }])[0];
      } else {
        const methods = [...new Set([...q.quote.matchAll(PAYMENT_METHODS)].map((m) => m[0].toUpperCase() === "UPI" ? "UPI" : m[0].toLowerCase()))];
        next = { ...p, reasons: [...p.reasons, `also activates: payment${methods.length ? ` (${methods.join(", ")})` : ""}`] };
      }
      out = out.filter((g) => g !== q);
      out[out.indexOf(p) === -1 ? at : out.indexOf(p)] = next;
      p = next;
    }
  }
  return out;
}

/** The status the whole answer gets from its passages (or parts). */
export function combinedStatus(passages: readonly Passage[]): MatchStatus {
  const parts = partsOf({ passages } as ProposalDraft);
  return combineStatuses(parts.length ? parts.map((x) => x.status) : passages.map((x) => x.status));
}

/** The fields a proposal shows for the answer as a whole, from its passages. */
export function summarise(passages: readonly Passage[]): Pick<ProposalDraft, "status" | "itemStatus" | "reasons"> &
  Partial<Pick<ProposalDraft, "hedgeOffsets" | "parsedDate" | "launch" | "fulfilment">> {
  const hedges = passages.flatMap((x) => x.hedgeOffsets ?? []);
  const modes = [...new Set(passages.flatMap((x) => x.fulfilment ?? []))];
  const parsedDate = passages.find((x) => x.parsedDate)?.parsedDate;
  const launch = launchOf(passages);
  return {
    status: combinedStatus(passages),
    itemStatus: passages.every((x) => x.itemStatus === "OutOfScope")
      ? "OutOfScope"
      : passages.some((x) => x.itemStatus === "Unclear")
        ? "Unclear"
        : passages.every((x) => x.itemStatus === "Confirmed")
          ? "Confirmed"
          : "Unclear",
    reasons: [...new Set(passages.flatMap((x) => x.reasons))],
    ...(hedges.length > 0 && { hedgeOffsets: hedges }),
    ...(parsedDate && { parsedDate }),
    ...(launch && { launch }),
    ...(modes.length > 0 && { fulfilment: modes }),
  };
}

/**
 * The launch interval of an answer: "Jan 28 is ideal, but Feb 5 is the absolute
 * latest" over two passages is one interval with its target; otherwise the
 * first passage's.
 */
function launchOf(passages: readonly Passage[]): LaunchRange | undefined {
  const ranges = passages.flatMap((x) => (x.launch ? [x.launch] : []));
  const both = targetAndLatest(ranges);
  if (both) return { earliest: ranges.find((r) => r.latest === both.latest)!.earliest, latest: both.latest, kind: "hard_limit", target: both.target };
  return ranges[0];
}

/** The answer rebuilt from (a subset of) its passages: summary fields and the first passage's place. */
export function rebuild<T extends ProposalDraft>(p: T, passages: readonly Passage[]): T {
  const [first] = passages;
  const single = passages.length === 1 && !first.part;
  const next: T = {
    ...p,
    ...summarise(passages),
    sentenceId: first.sentenceId,
    quote: first.quote,
    clause: first.clause,
    offsets: first.offsets,
    clauseOffsets: first.clauseOffsets,
  };
  if (!passages.some((x) => x.hedgeOffsets)) delete next.hedgeOffsets;
  if (!passages.some((x) => x.parsedDate)) delete next.parsedDate;
  if (!passages.some((x) => x.launch)) delete next.launch;
  if (!passages.some((x) => x.fulfilment)) delete next.fulfilment;
  delete next.innerConflict;
  if (single) delete next.passages;
  else next.passages = [...passages];
  return next;
}

/** A passage as a brief item, only to compare two passages. */
function asItem(decision: ChecklistDecision, x: Passage, i: number): BriefItem {
  return {
    id: `passage:${i}`,
    label: "",
    decision,
    modality: x.itemStatus === "OutOfScope" ? "excluded" : "required",
    status: x.itemStatus,
    reasons: x.reasons,
    sentenceId: x.sentenceId,
    quote: x.quote,
    clause: x.clause,
    offsets: x.offsets,
    clauseOffsets: x.clauseOffsets,
    ...(x.parsedDate && { parsedDate: x.parsedDate }),
    ...(x.launch && { launch: x.launch }),
    ...(x.fulfilment && { fulfilment: x.fulfilment }),
    ...(x.part && { part: x.part }),
  };
}

/** Passages of one answer that contradict each other (same part, or no parts), by code. */
export function innerContradictions(decision: ChecklistDecision, passages: readonly Passage[]): number[] {
  const items = passages.map((x, i) => asItem(decision, x, i));
  const hit = new Set<number>();
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (passages[i].status === "Ambiguous" || passages[j].status === "Ambiguous") continue;
      if (contradicts(items[i], items[j])) hit.add(i).add(j);
    }
  }
  return [...hit];
}

/**
 * Passages about one item form one group: one per question, but new
 * requirements group by the item they name ("Instagram link" ≠ "Table
 * reservations"), as the model labels them.
 */
function groupKey(d: ProposalDraft, reopening: ReadonlySet<string>): string {
  // "Yes, cash at the counter is right" beside "Actually we do want online payments": a restatement is never merged
  // into a change. But when a later passage reconsiders the decision, the restatement is read with it (D7).
  if (d.kind === "confirms" && !reopening.has(d.questionId)) return `${d.questionId}|confirms|${d.sentenceId}`;
  // A refinement is its own item beside the answer ("Category filters on Projects page").
  if (d.questionId !== NEW_TARGET && d.kind !== "refines") return d.questionId;
  return `${d.questionId}|${d.label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
}

/**
 * One proposal per group: passages from several matches (R10, R11) are
 * joined in reply order, parts re-assigned across them, statuses combined
 * (the weakest wins) and contradictions between them flagged.
 */
export function groupByQuestion(drafts: readonly ProposalDraft[]): ProposalDraft[] {
  const order: string[] = [];
  const byQuestion = new Map<string, ProposalDraft[]>();
  const reopening = new Set(drafts.filter(isReopening).map((d) => d.questionId));
  for (const d of drafts) {
    const key = groupKey(d, reopening);
    if (!byQuestion.has(key)) {
      order.push(key);
      byQuestion.set(key, []);
    }
    byQuestion.get(key)!.push(d);
  }
  return order.map((id) => {
    const list = [...byQuestion.get(id)!].sort((a, b) => a.offsets.start - b.offsets.start);
    if (list.length === 1) return list[0];
    const [first] = list;
    // Reply order, also when a joined group's passages surround another's (R1, R3, R4 + R2).
    const passages = assignParts(first.decision, list.flatMap(passagesOf).sort((a, b) => a.offsets.start - b.offsets.start));
    const merged = rebuild(
      {
        ...first,
        modelStatus: list.map((d) => d.modelStatus).reduce((a, b) => (MATCH_STATUS_RANK[a] >= MATCH_STATUS_RANK[b] ? a : b)),
        answer: [...new Set(list.map((d) => d.answer).filter(Boolean))].join("; "),
        aiContradiction: list.some((d) => d.aiContradiction),
        ...(list.some((d) => d.kind === "later") && { kind: "later" as const }),
        ...(!list.some((d) => d.kind === "later") && list.some((d) => d.kind === "reopens") && { kind: "reopens" as const }),
      },
      passages,
    );
    // Keep the passages even when they collapse to one sentence: the card lists each quote.
    merged.passages = passages;
    const conflict = innerContradictions(first.decision, passages);
    return conflict.length ? { ...merged, innerConflict: conflict } : merged;
  });
}

const OWNED = /\balready\s+(?:have|has|own|owns|got|bought|registered|booked|paid\s+for)\b|\bwe\s+(?:have|own)\s+(?:a|the|our|one)\b/i;

/** "already bought", "client doesn't know yet", … for one part. */
function partText(outcome: PartOutcome): string {
  if (outcome.missing) return "not mentioned yet";
  const reasons = outcome.passages.flatMap((x) => x.reasons);
  if (outcome.status === "Clear") {
    const clause = outcome.passages.map((x) => x.clause).join(" ");
    const owned = OWNED.exec(clause);
    if (owned) return /bought/i.test(owned[0]) ? "already bought" : "already has one";
    return `“${outcome.passages[0].quote}”`;
  }
  if (reasons.some(isDelegatedReason)) return "recommendation requested";
  if (reasons.some(isUnknownReason)) return "client doesn’t know yet";
  return outcome.status === "Ambiguous" ? "unclear" : "still to be confirmed";
}

const sentenceIdsOf = (passages: readonly Passage[]) => [...new Set(passages.map((x) => x.sentenceId))].join(", ");

/** "Domain: already bought (R10) · Hosting: client doesn’t know yet (R10)"; null without parts. */
export function partSummary(p: ProposalDraft): string | null {
  const parts = partsOf(p);
  if (parts.length === 0) return conditionSummary(p.reasons) ?? reopenSummary(p.reasons);
  return parts
    .map((o) => `${PART_NAMES[o.part]}: ${partText(o)}${o.passages.length ? ` (${sentenceIdsOf(o.passages)})` : ""}`)
    .join(" · ");
}

/** A passage's brief status once accepted: its part's (or the whole answer's) status decides. */
function acceptedStatus(p: ProposalDraft, passage: Passage, parts: readonly PartOutcome[]): BriefItem["status"] {
  const status = passage.part ? (parts.find((o) => o.part === passage.part)?.status ?? p.status) : p.status;
  return status === "Clear" ? passage.itemStatus : "Unclear";
}

function withPartialReason(reasons: readonly string[], partial: boolean): string[] {
  return partial && !reasons.some(lowersStatus) ? [...reasons, PARTIAL_REASON] : [...reasons];
}

/**
 * The items an accepted proposal adds to the brief. One item, as before, unless
 * the answer has parts or its passages end up with different statuses: then
 * one per passage, so a settled part is settled and an open one stays open.
 */
export function proposalItems(p: Proposal): BriefItem[] {
  const items = answerItems(p);
  if (!p.settledByYou) return items;
  // "Accept anyway": settled because you said so. The client's words and the reasons they were unclear stay visible.
  return items.map((i) => ({
    ...i,
    status: i.status === "OutOfScope" ? "OutOfScope" : "Confirmed",
    reasons: [SETTLED_BY_YOU_REASON, ...i.reasons.filter((r) => r !== PARTIAL_REASON)],
    settledByYou: true,
  }));
}

function answerItems(p: Proposal): BriefItem[] {
  const passages = passagesOf(p);
  const parts = partsOf(p);
  const statuses = passages.map((x) => acceptedStatus(p, x, parts));
  // One item when the answer's own quote covers every passage (one match) and they agree.
  const covered = passages.every((x) => x.offsets.start >= p.offsets.start && x.offsets.end <= p.offsets.end);
  // One item: a condition with its fallback (never a deliverable of its own), and a refinement or
  // new requirement told over several sentences ("Instagram link (@lensandlight) in the footer").
  // A launch target with its hard limit ("Jan 28 is ideal, but Feb 5 is the absolute latest") is one item too.
  const single =
    conditionSummary(p.reasons) !== null || p.kind === "refines" || p.kind === "reopens" || p.questionId === NEW_TARGET || !!p.launch?.target;
  if (parts.length === 0 && (single || (covered && statuses.every((s) => s === statuses[0])))) {
    return [
      {
        id: `R${p.id}`,
        label: p.label,
        decision: p.decision,
        modality: p.modality,
        status: p.status === "Clear" ? p.itemStatus : "Unclear",
        reasons: withPartialReason(p.reasons, p.status === "Partial"),
        sentenceId: p.sentenceId,
        quote: p.quote,
        clause: p.clause,
        offsets: p.offsets,
        clauseOffsets: p.clauseOffsets,
        ...(p.hedgeOffsets && { hedgeOffsets: p.hedgeOffsets }),
        ...(p.parsedDate && { parsedDate: p.parsedDate }),
        ...(p.launch && { launch: p.launch }),
        ...(p.fulfilment?.length && { fulfilment: p.fulfilment }),
        fromReply: true,
      },
    ];
  }
  return passages.map((x, i) => {
    const outcome = parts.find((o) => o.part === x.part);
    return {
      id: i === 0 ? `R${p.id}` : `R${p.id}-${i + 1}`,
      label: outcome ? `${PART_NAMES[outcome.part]}: ${partText(outcome)}` : p.label,
      decision: p.decision,
      modality: p.modality,
      status: statuses[i],
      reasons: withPartialReason(x.reasons, statuses[i] === "Unclear"),
      sentenceId: x.sentenceId,
      quote: x.quote,
      clause: x.clause,
      offsets: x.offsets,
      clauseOffsets: x.clauseOffsets,
      ...(x.hedgeOffsets && { hedgeOffsets: x.hedgeOffsets }),
      ...(x.parsedDate && { parsedDate: x.parsedDate }),
      ...(x.launch && { launch: x.launch }),
      ...(x.fulfilment?.length && { fulfilment: x.fulfilment }),
      ...(x.part && { part: x.part }),
      fromReply: true,
    };
  });
}

/** The first item an accepted proposal adds (the whole answer, when it has one item). */
export function proposalItem(p: Proposal): BriefItem {
  return proposalItems(p)[0];
}

const NOT_LOWERING = new Set(["explicit exclusion", "milestone condition"]);
const lowersStatus = (r: string) => !r.startsWith("stated as ") && !r.startsWith("not online ordering: ") && !NOT_LOWERING.has(r);

/** Reason on a Partial answer that no wording check explains. */
export const PARTIAL_REASON = "partial answer in reply";

function contentWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z]+/)
      .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w))
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}
const STOP = new Set(
  ("the and for but not you our your we want need would like please also just only site website page can will don doesn " +
    "are have has should must still definitely absolutely really required").split(" "),
);

/** Every content word of the earlier item's own quote ("faculty profiles") recurs in the answer. */
function quoteRestated(earlier: BriefItem, answer: BriefItem): boolean {
  const said = contentWords(earlier.quote);
  const again = contentWords(answer.clause ?? answer.quote);
  return said.size > 0 && [...said].every((w) => again.has(w));
}

/** Some content word of the earlier item's own quote recurs in the answer. */
function quoteOverlaps(earlier: BriefItem, answer: BriefItem): boolean {
  const said = contentWords(earlier.quote);
  const again = contentWords(answer.clause ?? answer.quote);
  return [...said].some((w) => again.has(w));
}

/**
 * "The course pages and faculty profiles are definitely required" restates
 * part of "view courses, faculty profiles and contact information": every
 * content word of the answer (at least two) is already in the earlier item.
 */
function restatesPart(earlier: BriefItem, answer: BriefItem): boolean {
  const said = contentWords(earlier.clause ?? earlier.quote);
  const again = contentWords(answer.clause ?? answer.quote);
  return again.size >= 2 && [...again].every((w) => said.has(w));
}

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
  const answers = proposalItems(p);
  const own = new Set(answers.map((a) => a.id));
  return items.filter((earlier) => {
    if (earlier.status !== "Confirmed" && earlier.status !== "OutOfScope") return false;
    if (!inRow(earlier, p.decision) || own.has(earlier.id)) return false;
    return answers.some((answer) => contradicts(earlier, answer));
  });
}

/** Code's contradiction test between an earlier item and one answer item. */
function contradicts(earlier: BriefItem, answer: BriefItem): boolean {
  if (earlier.part && answer.part && earlier.part !== answer.part) return false;
  if (!disagree(earlier, answer, "")) return false;
  if (earlier.status === "OutOfScope") return sameThing(earlier, answer);
  if (answer.status === "OutOfScope") return sameThing(answer, earlier);
  return true; // both ask for something, with a different date or fulfilment
}

/**
 * Launch items (settled, or a whole month still open) whose interval holds the answer's narrower one
 * ("28 January" inside "end of January"). An equal or wider answer agrees instead.
 */
export function narrowedLaunches(p: Proposal, items: readonly BriefItem[]): BriefItem[] {
  if (p.decision !== "launch_date" || !p.launch || p.status === "Ambiguous") return [];
  const answer = p.launch;
  return items.filter(
    (i) =>
      i.decision === "launch_date" &&
      (i.status === "Confirmed" || i.status === "Unclear") &&
      !!i.launch &&
      compareLaunch(i.launch, answer) === "inside",
  );
}

/** "Launch around 31 Dec 2026 ('about 10 days')" for a launch counted loosely from today; null otherwise. */
export function approximateLabel(p: Pick<ProposalDraft, "decision" | "parsedDate" | "reasons">): string | null {
  if (p.decision !== "launch_date" || !p.parsedDate) return null;
  const words = p.reasons.map((r) => /^approximate date: "(.+)"$/.exec(r)?.[1]).find(Boolean);
  if (!words) return null;
  return `Launch around ${formatIsoDate(p.parsedDate)} ('${words.replace(/^(?:in|within|after)\s+/i, "")}')`;
}

/** "Launch: 28 Jan 2027" or, with a hard limit, "Launch: target 28 Jan 2027 · latest 5 Feb 2027". */
export function launchLabel(r: LaunchRange): string {
  if (r.target) return `Launch: target ${formatIsoDate(r.target)} · latest ${formatIsoDate(r.latest)}`;
  if (r.earliest === r.latest) return `Launch: ${formatIsoDate(r.latest)}`;
  return `Launch: by ${formatIsoDate(r.latest)}`;
}

/**
 * A clear answer that restates a settled decision: same side (wanted / ruled
 * out) and the same date, or the same thing in the same words.
 */
export function findAgreements(p: Proposal, items: readonly BriefItem[]): BriefItem[] {
  if (p.status !== "Clear") return [];
  const answers = proposalItems(p);
  return items.filter((earlier) => {
    if (earlier.status !== "Confirmed" && earlier.status !== "OutOfScope") return false;
    if (!inRow(earlier, p.decision)) return false;
    return answers.some((answer) => {
      if ((earlier.status === "OutOfScope") !== (answer.status === "OutOfScope")) return false;
      // A vaguer reply ("sometime in January") agrees with "28 January"; a narrower one refines it.
      if (earlier.launch && answer.launch) return ["same", "contains"].includes(compareLaunch(earlier.launch, answer.launch));
      if (earlier.parsedDate && answer.parsedDate) return earlier.parsedDate === answer.parsedDate;
      // The item's own words must recur: items split from one clause ("courses, faculty profiles and
      // contact information") share that clause, but a reply about courses doesn't agree with contact information.
      return quoteOverlaps(earlier, answer) && (sameThing(earlier, answer) || restatesPart(earlier, answer) || quoteRestated(earlier, answer));
    });
  });
}

/** Words that add nothing to an answer: "Yes, home, menu and contact" repeats "home, menu, contact". */
const NOT_NEW = new Set("yes yeah yep sure okay fine good great right correct exactly all that this these those with too well then".split(" "));

/**
 * Earlier Confirmed items the answer repeats in full and adds to: every word of
 * the earlier quote recurs, plus at least one word none of the items it agrees
 * with has ("and a gallery"). "Course pages and faculty profiles" over the two
 * items "courses" and "faculty profiles" adds nothing: it confirms them.
 * Dates have their own rules (same, narrower, conflicting), so they never count.
 */
export function extendedItems(p: Proposal, agrees: readonly BriefItem[]): BriefItem[] {
  if (p.status !== "Clear") return [];
  const answers = proposalItems(p);
  const said = new Set(agrees.flatMap((i) => [...contentWords(i.clause ?? i.quote), ...contentWords(i.quote)]));
  return agrees.filter((earlier) => {
    if (earlier.status !== "Confirmed" || earlier.launch || earlier.parsedDate) return false;
    return answers.some((answer) => {
      if (answer.launch || answer.parsedDate || !quoteRestated(earlier, answer)) return false;
      return [...contentWords(answer.clause ?? answer.quote)].some((w) => !said.has(w) && !NOT_NEW.has(w));
    });
  });
}

/** A Clear answer whose every item says what an existing item already says. */
export function restatesOnly(p: Proposal, items: readonly BriefItem[]): boolean {
  if (p.status !== "Clear") return false;
  return proposalItems(p).every((answer) => findAgreements({ ...p, passages: undefined, ...asProposalOf(answer) }, items).length > 0);
}

/** One answer item as a single-passage proposal (for the agreement check). */
function asProposalOf(i: BriefItem): Partial<Proposal> {
  return {
    sentenceId: i.sentenceId,
    quote: i.quote,
    clause: i.clause ?? i.quote,
    offsets: i.offsets ?? { start: 0, end: 0 },
    clauseOffsets: i.clauseOffsets ?? { start: 0, end: 0 },
    itemStatus: i.status === "OutOfScope" ? "OutOfScope" : "Confirmed",
    reasons: i.reasons,
    status: "Clear",
    ...(i.parsedDate ? { parsedDate: i.parsedDate } : { parsedDate: undefined }),
  };
}

export type ReplyAction =
  | { type: "accept"; id: string }
  | { type: "reject"; id: string }
  | { type: "keepOpen"; id: string }
  | { type: "useReply"; id: string }
  | { type: "keepOriginal"; id: string }
  /** The reply contradicts itself: keep this passage (index), drop the ones it disagrees with. */
  | { type: "choose"; id: string; passage: number }
  /** An Ambiguous or Partial answer: settle it as the client said it ("Settled by you"). */
  | { type: "acceptAnyway"; id: string }
  /** Back to undecided: any accept, reject or keep, "Accept anyway" included. */
  | { type: "undo"; id: string }
  /** "Accept all clear": every waiting proposal that `isClearToAccept`, one by one. */
  | { type: "acceptClear" };

/**
 * What "Accept all clear" may accept: a waiting proposal marked Clear that
 * contradicts nothing, neither the brief (code check), itself, nor (by the AI
 * check) something said earlier. Ambiguous, Partial and every conflict are
 * left for a decision of their own.
 */
export function isClearToAccept(p: Proposal, items: readonly BriefItem[]): boolean {
  return (
    p.state === "pending" &&
    p.status === "Clear" &&
    !p.innerConflict?.length &&
    !p.aiContradiction &&
    findContradictions(p, items).length === 0
  );
}

/**
 * The guided tour’s "Use the reply for me": on the first waiting conflict,
 * "Use the reply"; when the reply contradicts itself, its latest answer.
 * `effective` is the analysis with accepted answers applied. Null: no conflict waits.
 */
export function tourConflictAction(state: ReplyState, effective: AnalyzeResponse): ReplyAction | null {
  for (const p of state.proposals) {
    if (p.state !== "pending") continue;
    if (p.innerConflict?.length) return { type: "choose", id: p.id, passage: Math.max(...p.innerConflict) };
    if (p.status !== "Ambiguous" && findContradictions(p, effective.items).length > 0) return { type: "useReply", id: p.id };
  }
  return null;
}

/** The proposals "Accept all clear (N)" would accept now. */
export function clearToAccept(state: ReplyState, analysis: AnalyzeResponse): Proposal[] {
  const items = withReplies(analysis, state).items;
  return state.proposals.filter((p) => isClearToAccept(p, items));
}

/**
 * Pure reducer. Only pending proposals change, so a rejected proposal can never
 * be applied later. Accepting needs Clear or Partial and no contradiction;
 * a contradiction needs an explicit "use the reply" or "keep the original".
 */
export function applyReplyAction(state: ReplyState, analysis: AnalyzeResponse, action: ReplyAction): ReplyState {
  if (action.type === "acceptClear") {
    // One at a time, each checked against the brief as the ones before it left it:
    // two clear answers that disagree with each other are never both accepted.
    let next = state;
    for (const { id } of clearToAccept(state, analysis)) {
      const p = next.proposals.find((x) => x.id === id)!;
      if (isClearToAccept(p, withReplies(analysis, next).items)) next = replace(next, { ...p, state: "accepted" });
    }
    return next;
  }
  const p = state.proposals.find((x) => x.id === action.id);
  if (!p) return state;
  if (action.type === "undo") {
    if (p.state === "pending" || p.state === "confirms") return state;
    const undecided: Proposal = { ...p, state: "pending" };
    delete undecided.supersedes;
    delete undecided.settledByYou;
    return replace(state, undecided);
  }
  if (p.state !== "pending") return state;
  if (action.type === "acceptAnyway") {
    // Only your click settles an unclear answer; a self-contradicting reply needs its choice first.
    if (p.status === "Clear" || p.innerConflict?.length) return state;
    const conflicts = findContradictions({ ...p, status: "Clear" }, withReplies(analysis, state).items);
    return replace(state, { ...p, state: "accepted", settledByYou: true, ...(conflicts.length && { supersedes: conflicts.map((i) => i.id) }) });
  }
  if (p.innerConflict?.length) {
    // Nothing applies until the freelancer picks which of the client's answers stands.
    if (action.type === "reject") return replace(state, { ...p, state: "rejected" });
    if (action.type === "keepOpen") return replace(state, { ...p, state: "kept_open" });
    if (action.type !== "choose" || !p.innerConflict.includes(action.passage)) return state;
    const passages = passagesOf(p).filter((_, i) => i === action.passage || !p.innerConflict!.includes(i));
    const chosen = rebuild(p, passages);
    const clash = chosen.status !== "Ambiguous" && findContradictions(chosen, withReplies(analysis, state).items).length > 0;
    // A choice that still contradicts the brief goes through the usual "Use the reply / Keep the original".
    return replace(state, chosen.status === "Ambiguous" || clash ? chosen : { ...chosen, state: "accepted" });
  }
  const acceptable = p.status !== "Ambiguous";
  const conflicts = acceptable ? findContradictions(p, withReplies(analysis, state).items) : [];
  const set = (patch: Partial<Proposal>): ReplyState => replace(state, { ...p, ...patch });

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
    case "choose":
      return state;
  }
}

function replace(state: ReplyState, p: Proposal): ReplyState {
  return { ...state, proposals: state.proposals.map((x) => (x.id === p.id ? p : x)) };
}

const words = (text: string, n: number) => text.trim().split(/\s+/).slice(0, n).join(" ");

/** The narrower question a Partial answer leaves behind. With a part, it asks about that part only. */
export function followUpText(p: Pick<Proposal, "quote" | "reasons" | "decision" | "label" | "parsedDate"> & { part?: DecisionPart }): string {
  return followUpQuestion(p.decision, p.label, p);
}

/**
 * The follow-up for an accepted answer that leaves something open: about the
 * open part (or passage), never the settled one. Null when nothing is open.
 */
export function followUpFor(p: Proposal): string | null {
  return followUpForItems(p.decision, p.label, proposalItems(p));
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
  const answered = new Map<string, string>();
  const latest = new Map<ChecklistDecision, Proposal>();
  const deferred = new Set<ChecklistDecision>();

  for (const p of accepted) {
    if (p.kind === "later") {
      laterNote(p, items, byId);
      if (!answered.has(p.questionId)) answered.set(p.questionId, p.sentenceId);
      deferred.add(p.decision);
      continue;
    }
    const added = proposalItems(p);
    const [item] = added;
    const clarifies = items.filter((i) => inRow(i, p.decision) && !i.fromReply && i.status !== "Rejected").map((i) => i.id);
    for (const a of added) a.clarifies = clarifies;
    for (const id of p.supersedes ?? []) {
      const earlier = byId.get(id);
      if (!earlier || earlier.status === "Superseded") continue;
      if (earlier.status === "OutOfScope") item.intoScope = true;
      earlier.status = "Superseded";
      earlier.supersededBy = item.id;
      earlier.correctionMarker = words(p.quote, 3);
      earlier.reasons.push(`corrected by the client in ${p.sentenceId}`);
      item.supersedes = [...(item.supersedes ?? []), id];
    }
    // "28 January" refines "by the end of January": once clear, the earlier date is kept as evidence, marked clarified.
    if (p.narrows?.length && p.status === "Clear") {
      for (const id of p.narrows) {
        const earlier = byId.get(id);
        if (!earlier || earlier.status === "Superseded") continue;
        earlier.status = "Superseded";
        earlier.supersededBy = item.id;
        earlier.correctionMarker = words(p.quote, 3);
        earlier.reasons.push(`clarified by the client in ${p.sentenceId}`);
        item.supersedes = [...(item.supersedes ?? []), id];
      }
    }
    // "…contact and a gallery" after "home, menu, contact": the fuller answer replaces the one it repeats.
    for (const id of p.extends ?? []) {
      const earlier = byId.get(id);
      if (!earlier || earlier.status === "Superseded") continue;
      earlier.status = "Superseded";
      earlier.supersededBy = item.id;
      earlier.correctionMarker = words(p.quote, 3);
      earlier.reasons.push(`updated by the client in ${p.sentenceId}`);
      item.supersedes = [...(item.supersedes ?? []), id];
    }
    // A clear answer settles the decision: the open statements it answers are kept as evidence, marked clarified.
    // An answer that leaves a part open (hosting) settles nothing earlier; a refinement leaves the item it refines untouched.
    const narrowsOrAnswers = p.kind !== "refines" || !!p.narrows?.length || !!p.extends?.length;
    if (narrowsOrAnswers && added.every((a) => a.status !== "Unclear")) {
      for (const earlier of items.filter((i) => inRow(i, p.decision) && i.status === "Unclear")) {
        earlier.status = "Superseded";
        earlier.supersededBy = item.id;
        earlier.correctionMarker = words(p.quote, 3);
        earlier.reasons.push(`clarified by the client in ${p.sentenceId}`);
        item.supersedes = [...(item.supersedes ?? []), earlier.id];
      }
    }
    for (const a of added) {
      items.push(a);
      byId.set(a.id, a);
    }
    if (narrowsOrAnswers && !answered.has(p.questionId)) answered.set(p.questionId, p.sentenceId);
    latest.set(p.decision, p);
  }

  const { rows, coverage, resolution } = buildChecklist(items);
  const fresh = buildQuestions(items, rows, analysis.sentences).filter((q) => !q.decision || !deferred.has(q.decision) || latest.has(q.decision));
  const questions = recomputeQuestions(analysis, fresh, answered, latest);
  // "28 January should work" inside "by the end of January": the deadline stays settled; ask to lock in the date.
  const tentativeDate = latest.get("launch_date");
  if (tentativeDate?.narrows?.length && tentativeDate.status === "Partial" && !questions.some((q) => q.decision === "launch_date" && !q.answeredIn)) {
    const launchItem = items.find((i) => i.sentenceId === tentativeDate.sentenceId && i.decision === "launch_date");
    questions.push({
      id: `F${tentativeDate.id}`,
      kind: "launch_vague",
      priority: questions.find((q) => q.decision === "launch_date")?.priority ?? "High",
      text: followUpText(tentativeDate),
      decision: "launch_date",
      itemIds: launchItem ? [launchItem.id] : [],
      defaultIncluded: true,
    });
  }
  return { ...analysis, items, checklist: rows, coverage, resolution, questions };
}

/**
 * An accepted "later": the version-1 status stays as it is (an Out-of-scope
 * entry is never removed) and its items gain "Possible later (R…)". With
 * nothing on that decision yet, one Out-of-scope entry records it: never a
 * Confirmed deliverable.
 */
function laterNote(p: Proposal, items: BriefItem[], byId: Map<string, BriefItem>): void {
  const note = `possible later (${sentenceRange(passagesOf(p))})`;
  const own = p.questionId === NEW_TARGET ? [] : items.filter(
    (i) => inRow(i, p.decision) && i.status !== "Rejected" && i.status !== "Superseded",
  );
  for (const i of own) if (!i.reasons.includes(note)) i.reasons.push(note);
  if (own.length > 0) return;
  const item: BriefItem = {
    ...proposalItems(p)[0],
    label: p.label,
    status: "OutOfScope",
    reasons: ["not in version 1", note],
  };
  items.push(item);
  byId.set(item.id, item);
}

/** "R1–R4" for consecutive reply sentences, else "R1, R3". */
function sentenceRange(passages: readonly Passage[]): string {
  const ids = [...new Set(passages.map((x) => x.sentenceId))];
  const nums = ids.map((id) => Number(id.slice(1)));
  const consecutive = ids.every((id) => /^R\d+$/.test(id)) && nums.every((n, i) => i === 0 || n === nums[i - 1] + 1);
  return consecutive && ids.length > 1 ? `${ids[0]}–${ids.at(-1)}` : ids.join(", ");
}

/**
 * Questions after accepted answers, recomputed from the updated brief (no
 * separate patching): answered questions keep their answer; an unanswered one
 * keeps its id (and any edit) with the current wording, or is marked answered
 * when another accepted answer settled its decision; what the brief newly
 * leaves open is added, ticked: `F<proposal>` after an answer, else `N:<decision>`.
 */
function recomputeQuestions(
  analysis: AnalyzeResponse,
  fresh: readonly Question[],
  answered: ReadonlyMap<string, string>,
  latest: ReadonlyMap<ChecklistDecision, Proposal>,
): Question[] {
  const freshBy = new Map(fresh.filter((q) => q.decision).map((q) => [q.decision, q]));
  const priorityOf = new Map<ChecklistDecision | null, Priority>();
  const kept = new Set<ChecklistDecision>();
  const questions = analysis.questions.map((q): Question => {
    if (q.decision && !priorityOf.has(q.decision)) priorityOf.set(q.decision, q.priority);
    const by = answered.get(q.id);
    if (by) return { ...q, answeredIn: by };
    if (q.answeredIn || !q.decision) return q;
    const now = freshBy.get(q.decision);
    if (now) {
      kept.add(q.decision);
      return { ...q, kind: now.kind, text: now.text, itemIds: now.itemIds };
    }
    const settledBy = latest.get(q.decision);
    return settledBy ? { ...q, answeredIn: settledBy.sentenceId } : q;
  });
  for (const q of fresh) {
    if (!q.decision || kept.has(q.decision)) continue;
    const after = latest.get(q.decision);
    questions.push({
      ...q,
      id: after ? `F${after.id}` : `N:${q.decision}`,
      priority: priorityOf.get(q.decision) ?? q.priority,
      defaultIncluded: true,
    });
  }
  return questions;
}

/**
 * Every open question with a decision, as the model sees it: unticked and
 * removed ones included (the client may answer what they weren't asked).
 * `shownText` gives the wording the client saw, when the freelancer edited it.
 */
export function matchContext(effective: AnalyzeResponse, shownText: (questionId: string) => string | undefined): MatchQuestion[] {
  const open = openContext(effective, shownText);
  const settled = settledContext(effective);
  return [...open, ...settled, ...dormantContext(effective, [...open, ...settled]), newContext(effective)];
}

/** Every other decision in the catalogue (dormant, hidden or open without a question), with its evidence. */
function dormantContext(effective: AnalyzeResponse, covered: readonly MatchQuestion[]): MatchQuestion[] {
  const byId = new Map(effective.items.map((i) => [i.id, i]));
  const seen = new Set(covered.map((q) => q.decision));
  return CHECKLIST_DECISIONS.filter((d) => d !== "other" && !seen.has(d)).map((decision) => {
    const row = effective.checklist.find((r) => r.decision === decision);
    const items = (row?.itemIds ?? []).map((id) => byId.get(id)).filter((i) => i !== undefined);
    // Open only through items the client deferred or will confirm: no question, but a reply can still answer it.
    const parked = items.map(parkedKind).filter((k) => k !== null);
    const lead =
      row?.state === "Unclear" && parked.length > 0 && items.every((i) => parkedKind(i) || i.status !== "Unclear")
        ? parked.includes("awaiting") ? "Waiting on the client" : "Deferred by the client"
        : "New for the brief";
    return {
      id: `D:${decision}`,
      decision,
      text: `${lead}: ${decisionName(decision)}`,
      state: row?.state ?? "Dormant",
      evidence: items.map((i) => ({ sentenceId: i.sentenceId, quote: i.quote, status: i.status })),
      dormant: true,
    };
  });
}

/** Requirements the brief doesn't cover yet; evidence: what it already lists as other features. */
function newContext(effective: AnalyzeResponse): MatchQuestion {
  const other = effective.items.filter((i) => i.decision === "other" && i.status !== "Rejected" && i.status !== "Superseded");
  return {
    id: NEW_TARGET,
    decision: "other",
    text: "Something new the brief doesn't cover yet (a feature, a detail of a page, a link)",
    state: "Missing",
    evidence: other.map((i) => ({ sentenceId: i.sentenceId, quote: i.quote, status: i.status })),
    isNew: true,
  };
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
