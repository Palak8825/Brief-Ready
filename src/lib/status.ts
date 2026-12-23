import * as chrono from "chrono-node";
import { parseLaunch, parseRelativeLaunch } from "./launch";
import { compareLaunch, isWholeMonth, type LaunchRange } from "./launch-range";
import {
  detectSignals,
  isTimingPhrase,
  expandToClause,
  type ClauseSignals,
  type Span,
  isTentativeReason,
  isUnknownReason,
  isDelegatedReason,
  DELEGATED_REASON,
  APPROXIMATE_DATE_REASON,
  TENTATIVE_REASON,
  UNKNOWN_REASON,
  AWAITING_REASON,
  DEFERRED_REASON,
  OPTIONS_REASON,
  approximateQuantity,
  detectParking,
  findPromise,
  isAwaitingReason,
  isBarePromise,
  isDeferredReason,
  undecidedOptions,
  type Parking,
} from "./clause";
import { titleFor } from "./copy";
import type { Decision, Modality, VagueTerm } from "./schema";
import type { Sentence } from "./sentences";
import { isBareAnswer, nextInMessage, precedingQuestion } from "./speakers";
import type { RejectedCandidate, VerifiedCandidate } from "./verifyQuote";

/**
 * The Evidence Lock: code assigns every status from the wording of the quoted
 * clause. The model's modality can only lower a status, never raise it.
 */

/** Superseded: replaced by a later correction from the client; never counted. */
export type ItemStatus = "Confirmed" | "Unclear" | "OutOfScope" | "Rejected" | "Superseded";

export interface BriefItem {
  id: string;
  label: string;
  /** "project" only on Rejected items; verified project items go to ProjectOverview. */
  decision: Decision;
  /** What the model said. Null for items code derived from a vague term. */
  modality: Modality | null;
  status: ItemStatus;
  reasons: string[];
  sentenceId: string;
  /** Request text at `offsets` (the model's quote for Rejected items). */
  quote: string;
  clause: string | null;
  /** Offsets into the original request. Null for Rejected items. */
  offsets: Span | null;
  clauseOffsets: Span | null;
  /** YYYY-MM-DD, launch_date items only. */
  parsedDate?: string;
  /** launch_date only: the interval the words allow ("by the end of January" → today–31 Jan). */
  launch?: LaunchRange;
  /** Ids of items this one conflicts with. */
  conflictsWith?: string[];
  /** The project item a vague-term item was derived from. */
  derivedFrom?: string;
  /** online_ordering and fulfilment items: how orders reach the customer, from the clause. */
  fulfilment?: FulfilmentMode[];
  /** Superseded items: the later item that corrected this one. */
  supersededBy?: string;
  /** Superseded items: the marker in the correcting sentence, as written ("Actually"). */
  correctionMarker?: string;
  /** Items lowered for tentative wording: where the tentative words are, for the wavy underline. */
  hedgeOffsets?: Span[];
  /**
   * Vague words not listed as reasons because a hedge on this item already
   * covers them ("guess" in "I guess"). They still count as vague.
   */
  coveredVague?: string[];
  /** Items that corrected earlier ones: their ids. */
  supersedes?: string[];
  /**
   * Reply items: "Use the reply" replaced an item that was out of scope, so the
   * client now wants it built (a deliverable). Set from the superseded item's
   * status, never from text; recomputed from the replies, so Undo clears it.
   */
  intoScope?: boolean;
  /** Accepted from a client reply: sentenceId is then a reply sentence (R…) and offsets are reply offsets. */
  fromReply?: boolean;
  /** "Accept anyway": you settled an Ambiguous or Partial answer yourself. Its quote stays the evidence. */
  settledByYou?: boolean;
  /** Reply items: the original-request items on the same decision this answer clarifies. */
  clarifies?: string[];
  /** Reply items answering one part of a decision (domain or hosting of domain_hosting). */
  part?: DecisionPart;
  /**
   * Chat input: the quote is only an answer word ("Both", "Yes") to the
   * freelancer's question, so code can't tell which option it means. Never
   * Confirmed; asked again with "Just to confirm: …?".
   */
  shortAnswer?: { questionSentenceId: string; question: string };
  /** "We're deciding between Razorpay and Cashfree": the options, verbatim from the client. */
  options?: string[];
}

/**
 * Something the client said that is context, not a deliverable: "Total page
 * count approximate ('around 5')". Shown in the Review trace and the brief.
 */
export interface BriefNote {
  id: string;
  text: string;
  decision: Decision;
  sentenceId: string;
  quote: string;
  offsets: Span;
}

/**
 * Deferred ("can come later") and Awaiting ("I'll confirm") items are Unclear
 * with a reason that parks them: addressed by the client, never asked about.
 */
export function parkedKind(item: Pick<BriefItem, "status" | "reasons">): "deferred" | "awaiting" | null {
  if (item.status !== "Unclear") return null;
  if (item.reasons.some(isAwaitingReason)) return "awaiting";
  if (item.reasons.some(isDeferredReason)) return "deferred";
  return null;
}
export const isParked = (item: Pick<BriefItem, "status" | "reasons">) => parkedKind(item) !== null;

/** A candidate that cites the freelancer's own chat line. */
export const FREELANCER_LINE_REASON = "Your own line (context only)";

/** Why a short answer stays Unclear: "Short answer to your question (S6): couldn't confirm which option". */
export const shortAnswerReason = (questionSentenceId: string) =>
  `Short answer to your question (${questionSentenceId}): couldn't confirm which option`;

/** Decisions a reply can settle in parts: "Domain: already bought · Hosting: recommendation requested". */
export type DecisionPart = "domain" | "hosting";
export const PART_NAMES: Record<DecisionPart, string> = { domain: "Domain", hosting: "Hosting" };
/** Decisions answered in parts, and their parts. */
export const DECISION_PARTS: Partial<Record<Decision, DecisionPart[]>> = { domain_hosting: ["domain", "hosting"] };

export type FulfilmentMode = "pickup" | "delivery";

const PICKUP = /\bpick[\s-]?up\b/i;
const DELIVERY = /\bdeliver(y|ies|ed|s)?\b/i;

/** Fulfilment modes stated in a clause. */
export function fulfilmentModes(clause: string): FulfilmentMode[] {
  const modes: FulfilmentMode[] = [];
  if (PICKUP.test(clause)) modes.push("pickup");
  if (DELIVERY.test(clause)) modes.push("delivery");
  return modes;
}

export interface ProjectOverview {
  id: string;
  label: string;
  sentenceId: string;
  quote: string;
  clause: string;
  offsets: Span;
  clauseOffsets: Span;
}

export interface StatusInput {
  request: string;
  sentences: readonly Sentence[];
  verified: readonly VerifiedCandidate[];
  rejected: readonly RejectedCandidate[];
  vagueTerms: readonly VagueTerm[];
  /** "Today", for resolving dates like "15 January". */
  referenceDate: Date;
}

export interface StatusResult {
  project: ProjectOverview[];
  items: BriefItem[];
  /** Context notes ("Total page count approximate ('around 5')"); empty when there are none. */
  notes: BriefNote[];
}

const REJECTION_TEXT: Record<RejectedCandidate["reason"], string> = {
  sentence_not_found: "sentence not found",
  quote_not_in_sentence: "quote not in sentence",
  freelancer_line: FREELANCER_LINE_REASON,
};

/** Vague words in the project statement that become their own Unclear items. */
export const PROJECT_VAGUE_DECISIONS: Record<string, Decision> = {
  modern: "visual_style",
  simple: "visual_style",
  clean: "visual_style",
  professional: "visual_style",
  asap: "launch_date",
  soon: "launch_date",
  quickly: "launch_date",
};

const DECISION_LABEL: Record<string, string> = {
  visual_style: "Visual style",
  launch_date: "Launch date",
};

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Every case-insensitive, whole-word occurrence of `term` in `text`. */
function findTerm(text: string, term: string): Span[] {
  const trimmed = term.trim();
  if (!trimmed) return [];
  const pre = /^\w/.test(trimmed) ? "\\b" : "";
  const post = /\w$/.test(trimmed) ? "\\b" : "";
  const re = new RegExp(`${pre}${escapeRegExp(trimmed)}${post}`, "gi");
  return [...text.matchAll(re)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

/** A date with a certain day (or weekday) and month, as YYYY-MM-DD. */
export function parseConcreteDate(text: string, referenceDate: Date): string | null {
  for (const result of chrono.parse(text, referenceDate, { forwardDate: true })) {
    const c = result.start;
    if (!c.isCertain("month") && !c.isCertain("weekday")) continue;
    if (!c.isCertain("day") && !c.isCertain("weekday")) continue;
    const pad = (n: number | null) => String(n ?? 0).padStart(2, "0");
    return `${c.get("year")}-${pad(c.get("month"))}-${pad(c.get("day"))}`;
  }
  return null;
}

export interface Evaluated {
  status: Exclude<ItemStatus, "Rejected">;
  reasons: string[];
  parsedDate?: string;
  launch?: LaunchRange;
  /** Lowered for tentative wording: the words found, offsets into the sentence. */
  hedges?: Span[];
  /** Vague words left out of the reasons because the tentative reason covers them. Still lower the status. */
  coveredVague?: string[];
}

const wordsOf = (text: string) => text.toLowerCase().split(/[^a-z0-9']+/).filter(Boolean);

/** A vague word is covered when each of its words is in a hedge found on the item ("guess" in "I guess"). */
function coveredByHedges(term: string, hedges: readonly { text: string }[]): boolean {
  const hedgeWords = new Set(hedges.flatMap((h) => wordsOf(h.text)));
  const words = wordsOf(term);
  return words.length > 0 && words.every((w) => hedgeWords.has(w));
}

/** "I guess", "not sure", "probably": collapsed spaces, lower case except a leading "I". */
function hedgeWord(text: string): string {
  return text.replace(/\s+/g, " ").toLowerCase().replace(/^i\b/, "I");
}

/** Sentence-relative spans to absolute offsets. */
export function shiftSpans(spans: readonly Span[], by: number): Span[] {
  return spans.map((s) => ({ start: s.start + by, end: s.end + by }));
}

/** How customers pay: cash, card, UPI, online, … */
const PAYMENT_METHOD =
  /\b(?:cash|cards?|credit|debit|upi|online|net\s*banking|bank\s+transfer|paypal|stripe|razorpay|gpay|google\s+pay|apple\s+pay|paytm|phonepe|wallets?|cheques?|checks?|cod|invoice)\b/i;
export const PAYMENT_METHOD_MISSING = "payment method not stated";

/** Rules b–h, in order. Also run on quotes from client replies. */
export function evaluate(
  decision: Decision,
  modality: Modality,
  signals: ClauseSignals,
  clause: string,
  vagueInQuote: readonly string[],
  referenceDate: Date,
): Evaluated {
  const reasons: string[] = [];
  let unclear = false;
  const lower = (reason: string) => {
    unclear = true;
    reasons.push(reason);
  };

  if (signals.delegated.length > 0) {
    // "You can suggest what would be best": a request for a recommendation, not a go-ahead.
    lower(`${DELEGATED_REASON}: "${hedgeWord(signals.delegated[0].text)}"`);
  } else if (signals.unknown.length > 0) {
    // "I don't know about hosting": undecided, never a refusal.
    lower(`${UNKNOWN_REASON}: "${hedgeWord(signals.unknown[0].text)}"`);
  } else if (signals.strongNegative) {
    if (modality === "excluded") return { status: "OutOfScope", reasons: ["explicit exclusion"] };
    lower("negation in clause");
  } else if (signals.weakNegative) {
    lower("weak negative, not an exclusion");
  } else if (signals.tentative) {
    const first = signals.hedges[0];
    lower(first ? `${TENTATIVE_REASON}: "${hedgeWord(first.text)}"` : TENTATIVE_REASON);
  } else if (signals.conditional) {
    if (signals.milestoneTrigger) reasons.push("milestone condition");
    else lower("conditional");
  } else if (signals.milestoneTrigger) {
    // "Add analytics once the site launches": timing at a project milestone, not a condition.
    reasons.push("milestone condition");
  } else if (modality === "required" || modality === "preferred") {
    reasons.push(`stated as ${modality}`);
  } else {
    // No wording supports a firmer status than the model's own flag.
    lower(`model marked ${modality}, no supporting wording`);
  }

  // "in about 10 days", "next week", "10 din mein": a day counted from today. Its words ("about") are the
  // approximation, never a vague term: approximate makes it Partial (a day to lock in), never Ambiguous.
  const relative = decision === "launch_date" ? parseRelativeLaunch(clause, referenceDate) : null;
  if (relative) vagueInQuote = vagueInQuote.filter((t) => !relative.phrase.toLowerCase().includes(t.toLowerCase()) && !t.toLowerCase().includes(relative.phrase.toLowerCase()));

  // Reason de-dup: a vague word inside a hedge already named (Tentative ("I guess")) is not
  // listed again as Vague: "guess". It still lowers the status, so nothing else changes.
  const tentativeListed = reasons.some(isTentativeReason);
  const coveredVague: string[] = [];
  for (const term of vagueInQuote) {
    if (tentativeListed && coveredByHedges(term, signals.hedges)) {
      unclear = true;
      coveredVague.push(term);
    } else {
      lower(`vague: "${term}"`);
    }
  }

  // "Customers can pay when they collect": when they pay, not how. The method is still open.
  if (decision === "payment" && !unclear && !PAYMENT_METHOD.test(clause)) lower(PAYMENT_METHOD_MISSING);

  let parsedDate: string | undefined;
  let launch: LaunchRange | undefined;
  if (relative) {
    launch = relative.range;
    parsedDate = relative.date;
    if (relative.approximate) lower(`${APPROXIMATE_DATE_REASON}: "${relative.phrase}"`);
  } else if (decision === "launch_date") {
    // "by the end of January", "mid June", "28 January": an interval to build to. "soon", "ASAP": none.
    launch = parseLaunch(clause, referenceDate, (t) => parseConcreteDate(t, referenceDate)) ?? undefined;
    parsedDate = launch?.target ?? parseConcreteDate(clause, referenceDate) ?? undefined;
    // A whole month ("sometime in January", "next month") is still no date to plan for; it keeps its interval,
    // so "28 January" can refine it. A deadline or a part of a month ("mid June") is.
    if (!parsedDate && !(launch && !isWholeMonth(launch))) lower("no concrete date");
  }

  const hedges = [
    ...(reasons.some(isTentativeReason) ? signals.hedges : []),
    ...(reasons.some(isUnknownReason) ? signals.unknown : []),
    ...(reasons.some(isDelegatedReason) ? signals.delegated : []),
  ].map(({ start, end }) => ({ start, end }));
  return {
    status: unclear ? "Unclear" : "Confirmed",
    reasons,
    ...(parsedDate && { parsedDate }),
    ...(launch && { launch }),
    ...(hedges.length > 0 && { hedges }),
    ...(coveredVague.length > 0 && { coveredVague }),
  };
}

const STOP_WORDS = new Set(
  (
    "a an the and or but to for of at on in by with from as it its this that these those " +
    "we i you they our us my your their me be is are was will ll would should could can " +
    "do don doesn not no never without won t s want need needs add have has like please " +
    "also just only some any all site website page customers customer able"
  ).split(" "),
);

function contentWords(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w && !STOP_WORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
  return new Set(words);
}

/**
 * A positive item asks for the same thing an OutOfScope item excludes when at
 * least half of the excluded clause's content words appear in it.
 */
function asksForSameThing(excluded: BriefItem, positive: BriefItem): boolean {
  const excludedWords = contentWords(excluded.clause ?? excluded.quote);
  if (excludedWords.size === 0) return false;
  const positiveWords = contentWords(positive.clause ?? positive.quote);
  let shared = 0;
  for (const w of excludedWords) if (positiveWords.has(w)) shared++;
  return shared * 2 >= excludedWords.size;
}

const POSITIVE_MODALITIES = new Set<Modality>(["required", "preferred", "conditional"]);
const NEGATIVE_REASONS = new Set(["negation in clause", "weak negative, not an exclusion"]);

/**
 * Asks for something: the model said required/preferred/conditional and the
 * wording has no negation. Weak negatives lean against, like exclusions, so
 * they never conflict with one.
 */
function isPositiveRequest(item: BriefItem): boolean {
  return (
    (item.status === "Confirmed" || item.status === "Unclear") &&
    // "Maybe next year" beside "Not now" is a postponement, not a contradiction.
    !isParked(item) &&
    item.modality !== null &&
    POSITIVE_MODALITIES.has(item.modality) &&
    !item.reasons.some((r) => NEGATIVE_REASONS.has(r))
  );
}

function markConflicts(items: BriefItem[]): void {
  for (const excluded of items.filter((i) => i.status === "OutOfScope")) {
    const positives = items.filter(
      (i) => i.decision === excluded.decision && isPositiveRequest(i) && asksForSameThing(excluded, i),
    );
    for (const positive of positives) {
      positive.status = "Unclear";
      if (!positive.reasons.includes("conflicting statements")) positive.reasons.push("conflicting statements");
      positive.conflictsWith = [...(positive.conflictsWith ?? []), excluded.id];
      excluded.conflictsWith = [...(excluded.conflictsWith ?? []), positive.id];
    }
  }
}

const CORRECTION_MARKER = /\b(actually|instead|scratch that|on second thought|change of plan|rather)\b/i;

/** The correction marker in a sentence, as written, or null. */
export function correctionMarker(sentence: string): string | null {
  return CORRECTION_MARKER.exec(sentence)?.[0] ?? null;
}

/** "Actually, delivery too", "we also want cards": adds an option, never replaces one. */
const ADDITIVE = /\b(?:too|also|as\s+well|in\s+addition|additionally|both)\b/i;

/** Wording that adds to what was said rather than replacing it. */
export function isAdditive(text: string): boolean {
  return ADDITIVE.test(text);
}

/** Do two items on the same decision say different things? */
export function disagree(earlier: BriefItem, later: BriefItem, marker: string): boolean {
  const earlierPositive = isPositiveRequest(earlier);
  const laterPositive = isPositiveRequest(later);
  if (earlierPositive && later.status === "OutOfScope") return true;
  if (earlier.status === "OutOfScope" && laterPositive) return true;
  if (!earlierPositive || !laterPositive) return false;
  // "Actually, let's keep cash on delivery too": one more option, not a correction.
  if (isAdditive(later.clause ?? later.quote)) return false;
  // Both ask for something: a correction only when the values differ.
  // Launch dates are intervals: 28 January is inside "by the end of January", so no contradiction.
  if (earlier.launch && later.launch) return compareLaunch(earlier.launch, later.launch) === "conflict";
  if (earlier.parsedDate && later.parsedDate) return earlier.parsedDate !== later.parsedDate;
  if (earlier.fulfilment && later.fulfilment) return earlier.fulfilment.join() !== later.fulfilment.join();
  return marker.toLowerCase() === "instead";
}

/**
 * Corrections v1: an item from a sentence with a correction marker supersedes
 * an earlier item on the same decision that it disagrees with. Runs before
 * conflict detection, so a corrected pair is never also a conflict.
 */
function applyCorrections(items: BriefItem[], sentences: readonly Sentence[]): void {
  const position = new Map(sentences.map((s, i) => [s.id, i]));
  const live = (i: BriefItem) => i.status !== "Rejected" && i.status !== "Superseded" && !i.derivedFrom;
  for (const later of items) {
    if (!live(later)) continue;
    const marker = correctionMarker(sentences.find((s) => s.id === later.sentenceId)?.text ?? "");
    if (!marker) continue;
    for (const earlier of items) {
      if (!live(earlier) || earlier.decision !== later.decision) continue;
      if ((position.get(earlier.sentenceId) ?? 0) >= (position.get(later.sentenceId) ?? 0)) continue;
      if (!disagree(earlier, later, marker)) continue;
      earlier.status = "Superseded";
      earlier.supersededBy = later.id;
      earlier.correctionMarker = marker;
      earlier.reasons.push(`corrected by the client in ${later.sentenceId}`);
      later.supersedes = [...(later.supersedes ?? []), earlier.id];
    }
  }
}

/** "Customers should call us to place orders", "orders on WhatsApp": how orders arrive. */
const ORDER_WORD = /\b(?:orders?|ordering)\b/i;
const ORDER_CHANNELS: [RegExp, string][] = [
  [/\bwhats\s?app\b/i, "WhatsApp"],
  [/\b(?:call|calls|calling|phone|ring|telephone)\b/i, "phone"],
  [/\b(?:e-?mail|emails)\b/i, "email"],
  [/\b(?:in\s+person|walk[\s-]?ins?|visit\s+(?:us|the\s+shop|the\s+store))\b/i, "in person"],
  [/\b(?:instagram|dms?|direct\s+message|sms|text\s+us|message\s+us)\b/i, "message"],
];
const ONLINE_CHECKOUT = /\bonline\b|\bwebsite\b|\bthe\s+site\b|\bcheckout\b|\bcart\b/i;

/** The channel a clause says orders come in by ("phone", "WhatsApp"…), or null. */
export function orderChannel(clause: string): string | null {
  if (!ORDER_WORD.test(clause) || ONLINE_CHECKOUT.test(clause)) return null;
  return ORDER_CHANNELS.find(([re]) => re.test(clause))?.[1] ?? null;
}

export const ORDER_CHANNEL_REASON = "order channel";

/**
 * A statement of how orders arrive settles order handling, whatever the model
 * filed it under: "Customers should call us to place orders" is not online
 * ordering. The reason records the channel found.
 */
function fileOrderChannels(items: BriefItem[]): void {
  for (const item of items) {
    if (item.status === "Rejected" || item.derivedFrom || !item.clause) continue;
    if (item.decision !== "online_ordering" && item.decision !== "other" && item.decision !== "order_handling") continue;
    const channel = orderChannel(item.clause);
    if (!channel) continue;
    item.decision = "order_handling";
    delete item.fulfilment;
    if (!item.reasons.some((r) => r.startsWith(`${ORDER_CHANNEL_REASON}: `))) item.reasons.push(`${ORDER_CHANNEL_REASON}: ${channel}`);
  }
}

/**
 * "We don't want online ordering. … We still don't want online ordering."
 * One exclusion, not two: the restatement is dropped and the first item
 * records where it was restated, so its sentence is still accounted for.
 */
function dropRestatedExclusions(items: BriefItem[]): void {
  const kept: BriefItem[] = [];
  for (const later of items) {
    const earlier =
      later.status === "OutOfScope"
        ? kept.find((e) => e.status === "OutOfScope" && e.decision === later.decision && asksForSameThing(e, later) && asksForSameThing(later, e))
        : undefined;
    if (!earlier) {
      kept.push(later);
      continue;
    }
    const note = earlier.reasons.findIndex((r) => r.startsWith("restated in "));
    if (note === -1) earlier.reasons.push(`restated in ${later.sentenceId}`);
    else earlier.reasons[note] = `${earlier.reasons[note]}, ${later.sentenceId}`;
  }
  items.splice(0, items.length, ...kept);
}

/** "reserve tables online", "register for a course": features of their own, never online ordering. */
const DISTINCT_FEATURES: [RegExp, string][] = [
  [/\breserv(?:e|es|ed|ing|ation|ations)\b|\btable\s+bookings?\b|\bbook(?:ing)?\s+(?:a\s+)?tables?\b/i, "table reservations"],
  [/\bregist(?:er|ers|ration|rations)\b|\benrol(?:l|ls|led|ling|ment|ments|s)?\b|\bsign[\s-]?ups?\b/i, "registration"],
  [/\bappointments?\b|\bbook(?:ing)?\s+(?:a\s+|an\s+)?(?:session|slot|class|consultation|appointment)s?\b/i, "appointments"],
];
const ORDERING_WORD = /\b(?:orders?|ordering|buy|buying|purchas\w*|shop|checkout|cart)\b/i;

/** The feature a clause is about when it is not ordering ("table reservations"), or null. */
export function distinctFeature(clause: string): string | null {
  if (ORDERING_WORD.test(clause)) return null;
  return DISTINCT_FEATURES.find(([re]) => re.test(clause))?.[1] ?? null;
}

export const DISTINCT_FEATURE_REASON = "not online ordering";

/**
 * Online ordering, table reservations and online registration stay distinct:
 * an item the model filed as online ordering that is about another feature
 * is filed as other, with the reason recorded.
 */
function fileDistinctFeatures(items: BriefItem[]): void {
  for (const item of items) {
    if (item.decision !== "online_ordering" || item.status === "Rejected" || item.derivedFrom) continue;
    const feature = distinctFeature(item.clause ?? item.quote);
    if (!feature) continue;
    item.decision = "other";
    delete item.fulfilment;
    item.reasons.push(`${DISTINCT_FEATURE_REASON}: ${feature}`);
  }
}

export const STANDALONE_FULFILMENT_REASON = "fulfilment without online ordering, filed as other";

/** Fulfilment only attaches to online ordering when an ordering item exists. */
function fileStandaloneFulfilment(items: BriefItem[]): void {
  const hasOrdering = items.some((i) => i.decision === "online_ordering" && i.status !== "Rejected");
  if (hasOrdering) return;
  for (const item of items) {
    if (item.decision !== "fulfilment" || item.status === "Rejected") continue;
    item.decision = "other";
    delete item.fulfilment;
    item.reasons.push(STANDALONE_FULFILMENT_REASON);
  }
}

/**
 * Chat input: an item whose quote is only an answer word ("Both", "Yes", "the
 * first one"), in a client message right after the freelancer's question,
 * never says which option it means, so it is never Confirmed (or ruled out).
 * It becomes Unclear and is asked again ("Just to confirm: …?").
 *
 * Exception: when the answer word is a sentence of its own and the next
 * sentence of the same message states the content ("Both. UPI, cards and cash
 * on delivery."), that sentence carries the requirements: the bare item is
 * dropped, with no question. Items outside a chat are never touched.
 */
function guardShortAnswers(items: BriefItem[], sentences: readonly Sentence[]): void {
  const stated = (sentenceId: string | undefined, decision: Decision) =>
    !!sentenceId &&
    items.some((i) => i.sentenceId === sentenceId && i.decision === decision && i.status !== "Rejected" && !isBareAnswer(i.quote));
  for (let k = items.length - 1; k >= 0; k--) {
    const item = items[k];
    if (item.status === "Rejected" || item.fromReply || !isBareAnswer(item.quote)) continue;
    const sentence = sentences.find((s) => s.id === item.sentenceId);
    const question = sentence && precedingQuestion(sentence, sentences);
    if (!sentence || !question) continue;
    if (isBareAnswer(sentence.text) && stated(nextInMessage(sentence, sentences)?.id, item.decision)) {
      items.splice(k, 1);
      continue;
    }
    item.status = "Unclear";
    item.reasons = [shortAnswerReason(question.id)];
    item.shortAnswer = { questionSentenceId: question.id, question: question.text };
    delete item.hedgeOffsets;
  }
}

export function assignStatuses(input: StatusInput): StatusResult {
  const { request, sentences, verified, rejected, vagueTerms, referenceDate } = input;
  const project: ProjectOverview[] = [];
  const items: BriefItem[] = [];
  const derived: BriefItem[] = [];
  let nextId = 1;
  const newId = () => `I${nextId++}`;
  // Quote spans of non-project items: a vague word inside one belongs to that item.
  const itemSpans = verified.filter((c) => c.decision !== "project").map((c) => ({ start: c.start, end: c.end }));
  const insideAnItem = (s: Span) => itemSpans.some((q) => q.start <= s.start && s.end <= q.end);

  for (const c of verified) {
    const id = newId();
    const sentence = sentences.find((s) => s.id === c.sentenceId);
    if (!sentence) continue; // verified implies the sentence exists

    const match = expandToClause(sentence.text, c.start - sentence.start, c.end - sentence.start);
    const clauseOffsets = { start: sentence.start + match.start, end: sentence.start + match.end };
    const clause = request.slice(clauseOffsets.start, clauseOffsets.end);
    const offsets = { start: c.start, end: c.end };
    // "for now", "for the time being": timing words, never vague terms.
    const sentenceTerms = vagueTerms.filter((t) => t.sentenceId === c.sentenceId && !isTimingPhrase(t.term));

    if (c.decision === "project") {
      project.push({ id, label: c.label, sentenceId: c.sentenceId, quote: c.matchedText, clause, offsets, clauseOffsets });
      // Vague words in the project statement that no other item quotes spawn their own item.
      for (const { term } of sentenceTerms) {
        const decision = PROJECT_VAGUE_DECISIONS[term.trim().toLowerCase()];
        const termOffsets = findTerm(clause, term)
          .map((at) => ({ start: clauseOffsets.start + at.start, end: clauseOffsets.start + at.end }))
          .find((s) => !insideAnItem(s));
        if (!decision || !termOffsets) continue;
        derived.push({
          id: "",
          label: `${DECISION_LABEL[decision]}: "${request.slice(termOffsets.start, termOffsets.end)}"`,
          decision,
          modality: null,
          status: "Unclear",
          reasons: [`vague: "${term}"`],
          sentenceId: c.sentenceId,
          quote: request.slice(termOffsets.start, termOffsets.end),
          clause,
          offsets: termOffsets,
          clauseOffsets,
          derivedFrom: id,
        });
      }
      continue;
    }

    const signals = detectSignals(sentence.text, match);
    // Rule f: only a vague word inside this item's own quote lowers it.
    const vagueInQuote = sentenceTerms.filter((t) => findTerm(c.matchedText, t.term).length > 0).map((t) => t.term);
    const evaluated = evaluate(c.decision, c.modality, signals, clause, vagueInQuote, referenceDate);
    const parking = detectParking(sentence.text, match, {
      timing: c.timing,
      allowWeak: evaluated.status !== "OutOfScope",
      decision: c.decision,
    });
    const { hedges, ...result } = parking ? park(evaluated, parking) : withOptions(evaluated, clause);
    const modes =
      c.decision === "online_ordering" || c.decision === "fulfilment" ? fulfilmentModes(clause) : [];
    items.push({
      id,
      label: titleFor(c.decision, c.label),
      decision: c.decision,
      modality: c.modality,
      ...result,
      sentenceId: c.sentenceId,
      quote: c.matchedText,
      clause,
      offsets,
      clauseOffsets,
      ...(hedges && { hedgeOffsets: shiftSpans(hedges, sentence.start) }),
      ...(modes.length > 0 && { fulfilment: modes }),
    });
  }

  for (const c of rejected) {
    items.push({
      id: newId(),
      label: c.label,
      decision: c.decision,
      modality: c.modality,
      status: "Rejected",
      reasons: [REJECTION_TEXT[c.reason]],
      sentenceId: c.sentenceId,
      quote: c.quote,
      clause: null,
      offsets: null,
      clauseOffsets: null,
    });
  }

  for (const d of derived) items.push({ ...d, id: newId() });

  guardShortAnswers(items, sentences);
  applyBarePromises(items, sentences, request);
  const notes = foldApproximations(items);
  fileOrderChannels(items);
  fileDistinctFeatures(items);
  fileStandaloneFulfilment(items);
  applyCorrections(items, sentences);
  dropRestatedExclusions(items);
  markConflicts(items);
  return { project, items, notes };
}

const isVagueReason = (r: string) => r.startsWith("vague: ");

/**
 * Deferred: the postponement replaces the hedge or negation it came with
 * ("maybe later" is not a question about "maybe"); vague words still count.
 * Awaiting: the client's promise leads; what was already open stays listed.
 */
function park(evaluated: Evaluated, parking: Parking): Evaluated {
  const cue = `"${parking.cue.text.replace(/\s+/g, " ").trim()}"`;
  const reasons =
    parking.kind === "deferred"
      ? [`${DEFERRED_REASON}: ${cue}`, ...evaluated.reasons.filter((r) => isVagueReason(r) && !coveredByHedges(r.slice(7, -1), [parking.cue]))]
      : [`${AWAITING_REASON}: ${cue}`, ...evaluated.reasons.filter((r) => r !== "explicit exclusion")];
  const { parsedDate, launch, coveredVague } = evaluated;
  return {
    status: "Unclear",
    reasons,
    ...(parsedDate && { parsedDate }),
    ...(launch && { launch }),
    ...(coveredVague && { coveredVague }),
    hedges: [{ start: parking.cue.start, end: parking.cue.end }],
  };
}

/** "We're deciding between Razorpay and Cashfree": Unclear, with the options the client named. */
function withOptions(evaluated: Evaluated & { options?: string[] }, clause: string): Evaluated & { options?: string[] } {
  if (evaluated.status === "OutOfScope") return evaluated;
  const options = undecidedOptions(clause);
  if (!options) return evaluated;
  const { hedges: _hedges, ...rest } = evaluated;
  void _hedges;
  return {
    ...rest,
    status: "Unclear",
    reasons: [`${OPTIONS_REASON}: ${options.join(" | ")}`, ...evaluated.reasons.filter(isVagueReason)],
    options,
  };
}

/**
 * "Budget abhi final nahi hai. I'll confirm after discussing with my partner.":
 * a sentence that only promises an answer parks the open or stated items of the
 * client's sentence right before it (same speaker, same message).
 */
function applyBarePromises(items: BriefItem[], sentences: readonly Sentence[], request: string): void {
  sentences.forEach((s, k) => {
    const prev = sentences[k - 1];
    if (!prev || s.speaker === "freelancer" || prev.speaker !== s.speaker || prev.message !== s.message) return;
    if (!isBarePromise(s.text)) return;
    const cue = findPromise(s.text);
    if (!cue) return;
    const offsets = { start: s.start + cue.start, end: s.start + cue.end };
    for (const item of items) {
      if (item.sentenceId !== prev.id || item.derivedFrom || item.shortAnswer || isParked(item)) continue;
      if (item.status !== "Confirmed" && item.status !== "Unclear") continue;
      item.status = "Unclear";
      item.reasons = [`${AWAITING_REASON}: "${request.slice(offsets.start, offsets.end)}"`, ...item.reasons];
      item.hedgeOffsets = [...(item.hedgeOffsets ?? []), offsets];
    }
  });
}

/**
 * Approximation words qualify a number, never the things named: "We need
 * around 5 pages. Home, About, Menu, Gallery and Contact." keeps the five named
 * pages and turns the count into a note. A quantity alone ("Around 40 products
 * initially") is a note too, never a deliverable. With no list, an approximate
 * page count is read as before.
 */
function foldApproximations(items: BriefItem[]): BriefNote[] {
  const notes: BriefNote[] = [];
  const live = (i: BriefItem) => i.status === "Confirmed" || i.status === "Unclear";
  const approx = new Map(
    items
      .filter((i) => live(i) && !i.derivedFrom && !i.fromReply && !i.shortAnswer && i.offsets && (i.decision === "pages" || i.decision === "other"))
      .map((i) => [i.id, approximateQuantity(i.clause ?? i.quote)] as const)
      .filter((e): e is readonly [string, { phrase: string; noun: string }] => e[1] !== null),
  );
  for (let k = 0; k < items.length; k++) {
    const item = items[k];
    const quantity = approx.get(item.id);
    if (!quantity || !item.offsets) continue;
    let text: string;
    if (item.decision === "pages") {
      const named = items.some((o) => o.decision === "pages" && o.id !== item.id && live(o) && !approx.has(o.id));
      if (!named || !/^pages?$/i.test(quantity.noun)) continue;
      text = `Total page count approximate ('${quantity.phrase}')`;
    } else {
      text = `Approximate quantity ('${item.quote}')`;
    }
    notes.push({ id: `N${notes.length + 1}`, text, decision: item.decision, sentenceId: item.sentenceId, quote: item.quote, offsets: item.offsets });
    items.splice(k--, 1);
  }
  return notes;
}
