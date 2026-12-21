import type { ReviewStatus } from "./review";
import type { Decision } from "./schema";
import type { ItemStatus } from "./status";

/**
 * Plain-English labels for everything the analysis produces as a code.
 * Display only: the analysis keeps its codes, the UI never shows them.
 */

export const DECISION_NAMES: Record<Decision, string> = {
  project: "Project",
  online_ordering: "Online ordering",
  order_handling: "Order handling",
  payment: "Payment",
  fulfilment: "Pickup or delivery",
  delivery_area: "Delivery area",
  pages: "Pages",
  visual_style: "Visual style",
  launch_date: "Launch date",
  content_owner: "Content owner",
  domain_hosting: "Domain and hosting",
  done_criteria: "Done criteria",
  blog: "Blog",
  analytics: "Analytics",
  other: "Other",
};

/** The decision's name; for "other", the item's own label (never "Other"). */
/**
 * A title for the brief that a person would write: never a decision id
 * ("payment", "launch_date"), never a question.
 */
export function isHumanLabel(label: string | null | undefined): label is string {
  const t = label?.trim() ?? "";
  if (!t || t.endsWith("?")) return false;
  if (/^[a-z0-9]+(?:_[a-z0-9]+)+$/i.test(t)) return false;
  if (t in DECISION_NAMES) return false;
  // A lowercase decision name ("online ordering", "domain and hosting") is a code, not a title.
  return !(t === t.toLowerCase() && Object.values(DECISION_NAMES).some((n) => n.toLowerCase() === t));
}

/** The title to show for an item: its own label when it reads as one, else the decision's name. */
export function titleFor(decision: Decision, label: string | null | undefined): string {
  return isHumanLabel(label) ? label.trim() : decision === "other" ? "Something else" : DECISION_NAMES[decision];
}

/** Words that open a request rather than name the thing ("it would be nice if they could …"). */
const LEAD_WORDS = new Set(
  ("a an the it its this that these those we we'd we'll i i'd i'm you they them our their your customers people users students clients " +
    "would could should can will may might must shall do does is are be been being have has had like want wants need needs " +
    "nice great good lovely helpful useful ideal if so and but also actually please maybe just really to able").split(" "),
);
/** Where a noun phrase stops: a verb, a preposition or a clause word after the first content word. */
const PHRASE_END = /^(?:is|are|was|were|should|would|could|can|will|so|that|which|who|because|but|and|in|on|at|for|with|by|from|of|to|when|if)$/i;

/**
 * A new requirement's title: the model's label when it reads as one (never
 * "Other" or "Something else"), else the first noun phrase of the client's
 * quote ("…if they could reserve tables online" → "Reserve tables online").
 */
export function featureTitle(label: string | null | undefined, quote: string): string {
  if (isHumanLabel(label) && !/^(?:other|something\s+else)$/i.test(label.trim())) return label.trim();
  const words = quote.replace(/[.!?]+$/, "").split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < words.length - 1 && LEAD_WORDS.has(words[i].toLowerCase().replace(/[’]/g, "'").replace(/[^a-z']/g, ""))) i++;
  const phrase = [words[i]];
  for (let j = i + 1; j < words.length && phrase.length < 5 && !PHRASE_END.test(words[j]); j++) phrase.push(words[j]);
  const text = phrase.join(" ").replace(/[,;:]+$/, "");
  return text ? text[0].toUpperCase() + text.slice(1) : "New requirement";
}

export function decisionName(decision: Decision, itemLabel?: string | null): string {
  if (decision === "other") return itemLabel?.trim() || "Something else";
  return DECISION_NAMES[decision];
}

export const STATUS_NAMES: Record<ItemStatus, string> = {
  Confirmed: "Confirmed",
  Unclear: "Unclear",
  OutOfScope: "Out of scope",
  Superseded: "Corrected by the client",
  Rejected: "Quote not found",
};

export const REVIEW_STATUS_NAMES: Record<ReviewStatus, string> = {
  done: "done",
  skipped_no_items: "skipped, nothing to check",
  skipped_retry: "skipped after a retry",
  failed: "failed",
  disabled: "off",
};

interface ReasonRule {
  /** An exact code, or a pattern for codes that carry a value. */
  match: string | RegExp;
  label: string | ((m: RegExpMatchArray) => string);
}

/**
 * Every reason code, most important first: the brief shows only the first
 * one that applies to a line, the Review trace shows them all.
 */
const REASON_RULES: ReasonRule[] = [
  { match: "conflicting statements", label: "Client said both" },
  // Parked: the client answered for now, so nothing is asked.
  { match: /^awaiting: "(.+)"$/, label: (m) => `Client will confirm ('${m[1]}')` },
  { match: /^deferred: "(.+)"$/, label: (m) => `Deferred by client ('${m[1]}')` },
  { match: /^options: (.+)$/, label: "Undecided between options" },
  { match: "awaiting", label: "Client will confirm" },
  { match: "deferred", label: "Deferred by client" },
  { match: "options", label: "Undecided between options" },
  { match: "negation in clause", label: "Client's wording says no" },
  { match: /^Excluded, but no alternative stated\.(.*)$/, label: (m) => `Ruled out; no alternative given${m[1] ? `.${m[1]}` : ""}` },
  { match: /^corrected by the client in ([SR]\d+)$/, label: (m) => `Corrected by the client in ${m[1]}` },
  { match: /^clarified by the client in (R\d+)$/, label: (m) => `Clarified by the client in ${m[1]}` },
  { match: /^updated by the client in (R\d+)$/, label: (m) => `Updated by the client in ${m[1]}` },
  { match: "settled by you", label: "Settled by you" },
  { match: "partial answer in reply", label: "Partial answer in the client's reply" },
  { match: /^delegated: "(.+)"$/, label: (m) => `Recommendation requested ("${m[1]}")` },
  { match: "delegated", label: "Recommendation requested" },
  { match: /^unknown: "(.+)"$/, label: (m) => `Not decided yet ("${m[1]}")` },
  { match: "unknown", label: "Not decided yet" },
  { match: "weak negative, not an exclusion", label: "Not a priority, not ruled out" },
  { match: /^model marked [a-z_]+, no supporting wording$/, label: "Unclear whether the client wants this" },
  { match: /^tentative wording: "(.+)"$/, label: (m) => `Tentative ("${m[1]}")` },
  // Saved before the words were recorded: no word to quote, so none is invented.
  { match: "tentative wording", label: "Tentative wording" },
  { match: "conditional", label: "Only if a condition is met" },
  { match: /^possible later \((R\d+(?:[–,] ?R\d+)*)\)$/, label: (m) => `Possible later (${m[1]})` },
  { match: "not in version 1", label: "Not in version 1" },
  { match: "reopened", label: "The client is reconsidering a settled decision" },
  { match: /^earlier: "(.+)" \(([SR]\d+)\)$/, label: (m) => `Earlier decision: “${m[1]}” (${m[2]})` },
  { match: /^reconsidering: "(.+)" \((R\d+)\)$/, label: (m) => `Reconsidering: “${m[1]}” (${m[2]})` },
  { match: /^constraint: "(.+)" \((R\d+)\)$/, label: (m) => `Constraint: “${m[1]}” (${m[2]})` },
  { match: "client wants to discuss", label: "Client wants to discuss" },
  { match: /^condition: "(.+)"$/, label: (m) => `Condition: ${m[1]}` },
  { match: /^fallback: "(.+)"$/, label: (m) => `Fallback: ${m[1]}` },
  { match: /^also activates: ([a-z_]+)(?: \((.+)\))?$/, label: (m) => `Also activates: ${DECISION_NAMES[m[1] as Decision] ?? m[1]}${m[2] ? ` (${m[2]})` : ""}` },
  { match: /^vague: "(.+)"$/, label: (m) => `Vague: “${m[1]}”` },
  { match: "no concrete date", label: "No concrete date" },
  { match: /^approximate date: "(.+)"$/, label: (m) => `Approximate date ("${m[1]}")` },
  { match: "approximate date", label: "Approximate date" },
  { match: "payment method not stated", label: "Payment method not stated" },
  { match: /^AI review: (.*)$/, label: (m) => `AI check: ${m[1]}` },
  { match: "not reviewed", label: "Not yet double-checked" },
  { match: "fulfilment without online ordering, filed as other", label: "Pickup or delivery mentioned without online ordering" },
  { match: /^Fulfilment unclear: (.+)\.(.*)$/, label: (m) => `Pickup or delivery unclear: ${m[1]}.${m[2]}` },
  { match: /^Fulfilment not stated\.(.*)$/, label: (m) => `Pickup or delivery not stated.${m[1]}` },
  { match: /^Fulfilment settled: (.+)\.(.*)$/, label: (m) => `Pickup or delivery: ${m[1]}.${m[2]}` },
  { match: "not mentioned", label: "Never mentioned" },
  { match: /^not mentioned: (domain|hosting)$/, label: (m) => `${m[1][0].toUpperCase()}${m[1].slice(1)} not mentioned yet` },
  { match: "quote not in sentence", label: "Quoted words not found in the message" },
  // Chat input: the freelancer's own line is never evidence; an answer word alone is never Confirmed.
  { match: "Your own line (context only)", label: "Your own line (context only)" },
  {
    match: /^Short answer to your question \((S\d+)\): couldn't confirm which option$/,
    label: (m) => `Short answer to your question (${m[1]}): couldn't confirm which option`,
  },
  { match: "sentence not found", label: "Cited sentence not found in the message" },
  { match: "milestone condition", label: "Starts at a project milestone" },
  { match: /^restated in ([SR]\d+(?:, [SR]\d+)*)$/, label: (m) => `Restated in ${m[1]}` },
  { match: /^order channel: (.+)$/, label: (m) => `Orders come in by ${m[1]}` },
  { match: "order channel", label: "How orders come in" },
  { match: /^not online ordering: (.+)$/, label: (m) => `A separate feature (${m[1]}), not online ordering` },
  { match: "not online ordering", label: "A separate feature, not online ordering" },
  { match: "explicit exclusion", label: "Ruled out by the client" },
  { match: "Not wanted", label: "Not wanted" },
  { match: /^Activates if (.+)$/, label: (m) => `Activates if ${m[1]}` },
  { match: /^Corrected in ([SR]\d+) .*$/, label: (m) => m[0] },
  { match: "stated as required", label: "Stated by the client" },
  { match: "stated as preferred", label: "Stated by the client as a preference" },
];

function findRule(code: string): { rank: number; label: string } | null {
  for (const [rank, rule] of REASON_RULES.entries()) {
    if (typeof rule.match === "string") {
      if (code === rule.match) return { rank, label: rule.label as string };
      continue;
    }
    const m = code.match(rule.match);
    if (m) return { rank, label: typeof rule.label === "function" ? rule.label(m) : rule.label };
  }
  return null;
}

/** True when the code has its own plain-English label (used by the tests). */
export function hasReasonLabel(code: string): boolean {
  return findRule(code) !== null;
}

/** One reason in plain English. Unknown text is shown as it is. */
export function reasonLabel(code: string): string {
  return findRule(code.trim())?.label ?? code;
}

/** "deferred: …" / "awaiting: …": the client answered for now; nothing else about the item is worth showing. */
const PARKED_CODE = /^(?:deferred|awaiting): "/;

/**
 * The reasons to show: a Deferred or Awaiting-client reason alone, without
 * the generic ones it explains ("Unclear whether the client wants this").
 */
export function shownReasons(codes: readonly string[]): readonly string[] {
  const parked = codes.filter((c) => PARKED_CODE.test(c.trim()));
  return parked.length > 0 ? parked.slice(0, 1) : codes;
}

/** All reasons in plain English, in their original order, without repeats. Deferred / Awaiting show alone. */
export function reasonLabels(codes: readonly string[]): string[] {
  return [...new Set(shownReasons(codes).map(reasonLabel))];
}

/** The single most important reason, in plain English; null when there is none. */
export function primaryReason(codes: readonly string[]): string | null {
  let best: { rank: number; label: string } | null = null;
  for (const code of codes) {
    const rule = findRule(code.trim()) ?? { rank: REASON_RULES.length, label: code };
    if (!best || rule.rank < best.rank) best = rule;
  }
  return best?.label ?? null;
}

/** A "; "-joined reason list (as in the brief's To-be-confirmed lines), in plain English. */
export function humanDetail(detail: string): string {
  return reasonLabels(detail.split("; ")).join("; ");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2027-01-15" → "15 Jan 2027"; anything else is returned as it is. */
export function formatIsoDate(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m || +m[2] < 1 || +m[2] > 12) return iso;
  return `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}`;
}

/** How orders reach the customer, as shown in the Confirmed checks line: "Fulfilment: pickup". */
export function fulfilmentLabel(modes: readonly string[]): string {
  return `Fulfilment: ${modes.join(" and ")}`;
}
