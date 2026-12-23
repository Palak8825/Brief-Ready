import type { Decision } from "./schema";
import { DECISION_PARTS, isParked, type BriefItem, type FulfilmentMode } from "./status";

/**
 * The website decision checklist: which decisions are active, and whether each
 * is Settled, Unclear, Missing or Dormant. "project" is never a row.
 * Fulfilment is not a row: it is an attribute of online ordering, and
 * fulfilment items count as online_ordering evidence.
 */

export type ChecklistDecision = Exclude<Decision, "project" | "fulfilment">;
export type DecisionState = "Settled" | "Unclear" | "Missing" | "Dormant";

export interface ChecklistRow {
  decision: ChecklistDecision;
  state: DecisionState;
  itemIds: string[];
  note?: string;
}

export interface Ratio {
  num: number;
  den: number;
}

export interface Checklist {
  rows: ChecklistRow[];
  /** (settled + unclear) / active */
  coverage: Ratio;
  /** settled / active */
  resolution: Ratio;
}

/** Every checklist decision, in row order. */
export const CHECKLIST_DECISIONS = [
  "online_ordering",
  "order_handling",
  "payment",
  "delivery_area",
  "pages",
  "visual_style",
  "launch_date",
  "content_owner",
  "domain_hosting",
  "done_criteria",
  "blog",
  "analytics",
  "other",
] as const satisfies readonly ChecklistDecision[];
const ROW_ORDER: readonly ChecklistDecision[] = CHECKLIST_DECISIONS;

/** Core decisions every website needs, done_criteria included: never stated, it is Missing and gets its question. */
const ALWAYS_ACTIVE = new Set<ChecklistDecision>(["pages", "visual_style", "launch_date", "content_owner", "domain_hosting", "done_criteria"]);
const ORDERING_CHILDREN = new Set<ChecklistDecision>(["order_handling", "payment"]);
/** Optional features: a plain "no" is a complete answer ("We don't want online ordering"). */
const OPTIONAL = new Set<ChecklistDecision>(["online_ordering", "blog", "analytics", "other"]);

/** Wanted now, or still open. A deferred or awaited item ("Maybe later") activates nothing yet. */
const isPositive = (i: BriefItem) => i.status === "Confirmed" || (i.status === "Unclear" && !isParked(i));

const MONEY =
  /\b(?:fees?|deposits?|pay|pays|paying|paid|payments?|purchas\w*|buy|buying|checkout|subscriptions?|tickets?|donations?|book(?:ing|ings)?\s+(?:fee|deposit|payment)s?)\b/i;

/** The item asks for something that takes money from customers. */
function takesMoney(i: BriefItem): boolean {
  return MONEY.test(`${i.label} ${i.clause ?? i.quote}`);
}

/**
 * A decision answered in parts (domain and hosting): a part with only Unclear
 * evidence keeps the decision open, even when another part is Confirmed.
 */
function hasOpenPart(decision: ChecklistDecision, own: readonly BriefItem[]): boolean {
  // Once the decision is answered part by part, every part needs a Confirmed item ("domain bought" leaves hosting open).
  if (!own.some((i) => i.part)) return false;
  return (DECISION_PARTS[decision] ?? []).some((part) => !own.some((i) => i.part === part && i.status === "Confirmed"));
}

function modesOf(items: readonly BriefItem[]): FulfilmentMode[] {
  return [...new Set(items.flatMap((i) => i.fulfilment ?? []))];
}

/** Pickup or delivery in a Confirmed ordering item settles fulfilment internally. */
function fulfilmentNote(settled: FulfilmentMode[], stated: FulfilmentMode[]): string {
  if (settled.length > 0) return `Fulfilment settled: ${settled.join(", ")}.`;
  if (stated.length > 0) return `Fulfilment unclear: ${stated.join(", ")}.`;
  return "Fulfilment not stated.";
}

/** Online ordering confirmed with neither pickup nor delivery: the fulfilment question applies. */
export const FULFILMENT_NOT_STATED = "Fulfilment not stated.";

export function buildChecklist(items: readonly BriefItem[]): Checklist {
  const inRow = (i: BriefItem, d: ChecklistDecision) =>
    i.decision === d || (d === "online_ordering" && i.decision === "fulfilment");
  const evidence = items.filter((i) => i.status !== "Rejected" && i.status !== "Superseded" && i.decision !== "project");
  const byDecision = (d: ChecklistDecision) => evidence.filter((i) => inRow(i, d));
  const byId = new Map(items.map((i) => [i.id, i]));
  /** "Corrected in S3 (“Actually…”)" for each correction on this decision. */
  const correctionNote = (d: ChecklistDecision): string | undefined => {
    const notes = items
      .filter((i) => i.status === "Superseded" && inRow(i, d))
      .map((i) => {
        const later = byId.get(i.supersededBy ?? "");
        const marker = i.correctionMarker ?? "";
        return `Corrected in ${later?.sentenceId} (“${marker[0]?.toUpperCase()}${marker.slice(1)}…”)`;
      });
    return notes.length ? [...new Set(notes)].join("; ") : undefined;
  };

  const orderingLive = evidence.some((i) => i.decision === "online_ordering" && isPositive(i));
  // Payment also applies to any money taken online: registration or course fees, bookings, deposits, purchases.
  const moneyTaken = evidence.some((i) => isPositive(i) && i.decision !== "payment" && takesMoney(i));
  // The parent of the conditional decisions: ordering mentioned as wanted or unclear. Ruled out, its
  // children never show as "Not needed yet" ("We don't want online ordering": no delivery row).
  const orderingMentioned = evidence.some(
    (i) => (i.decision === "online_ordering" || i.decision === "fulfilment") && i.status !== "OutOfScope",
  );
  const positiveOrdering = byDecision("online_ordering").filter(isPositive);
  const statedModes = modesOf(positiveOrdering);
  const settledModes = modesOf(positiveOrdering.filter((i) => i.status === "Confirmed"));
  const deliveryMentioned = statedModes.includes("delivery");

  const rows: ChecklistRow[] = [];
  for (const decision of ROW_ORDER) {
    const own = byDecision(decision);
    const mentioned = own.length > 0;

    let active: boolean;
    let dormantNote: string | undefined;
    if (ALWAYS_ACTIVE.has(decision)) {
      active = true;
    } else if (ORDERING_CHILDREN.has(decision)) {
      active = orderingLive || mentioned || (decision === "payment" && moneyTaken);
      dormantNote = "Activates if online ordering is added.";
    } else if (decision === "delivery_area") {
      active = deliveryMentioned || mentioned;
      dormantNote = "Activates if delivery is added.";
    } else {
      // online_ordering, blog, analytics, other: only when mentioned.
      active = mentioned;
    }

    if (!active) {
      // Conditional decisions stay hidden until their parent (ordering) is mentioned; only then "Not needed yet".
      if (dormantNote && orderingMentioned) rows.push({ decision, state: "Dormant", itemIds: [], note: dormantNote });
      continue;
    }

    const itemIds = own.map((i) => i.id);
    const notes = [decision === "online_ordering" ? fulfilmentNote(settledModes, statedModes) : undefined, correctionNote(decision)];
    const note = notes.filter(Boolean).join(" ") || undefined;

    if (own.length === 0) {
      rows.push({ decision, state: "Missing", itemIds });
    } else if (own.some((i) => i.status === "Confirmed") && !hasOpenPart(decision, own)) {
      rows.push({ decision, state: "Settled", itemIds, ...(note && { note }) });
    } else if (OPTIONAL.has(decision) && own.every((i) => i.status === "OutOfScope")) {
      rows.push({ decision, state: "Settled", itemIds, note: "Not wanted" });
    } else {
      // Core decisions: an exclusion without a Confirmed alternative leaves the question open.
      const onlyExcluded = own.every((i) => i.status === "OutOfScope");
      const unclearNote = onlyExcluded ? ["Excluded, but no alternative stated.", correctionNote(decision)].filter(Boolean).join(" ") : note;
      rows.push({ decision, state: "Unclear", itemIds, ...(unclearNote && { note: unclearNote }) });
    }
  }

  const active = rows.filter((r) => r.state !== "Dormant");
  const settled = active.filter((r) => r.state === "Settled").length;
  const unclear = active.filter((r) => r.state === "Unclear").length;
  return {
    rows,
    coverage: { num: settled + unclear, den: active.length },
    resolution: { num: settled, den: active.length },
  };
}
