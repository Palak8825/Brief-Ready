import type { Decision } from "./schema";
import type { BriefItem } from "./status";

/**
 * The website decision checklist: which decisions are active, and whether each
 * is Settled, Unclear, Missing or Dormant. "project" is never a row.
 */

export type ChecklistDecision = Exclude<Decision, "project">;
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

const ROW_ORDER: readonly ChecklistDecision[] = [
  "online_ordering",
  "order_handling",
  "payment",
  "fulfilment",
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
];

const ALWAYS_ACTIVE = new Set<ChecklistDecision>([
  "pages",
  "visual_style",
  "launch_date",
  "content_owner",
  "domain_hosting",
  "done_criteria",
]);
const ORDERING_CHILDREN = new Set<ChecklistDecision>(["order_handling", "payment", "fulfilment"]);
const PICKUP = /\bpick[\s-]?up\b/i;
const DELIVERY = /\bdeliver(y|ies|ed|s)?\b/i;

const isPositive = (i: BriefItem) => i.status === "Confirmed" || i.status === "Unclear";

export function buildChecklist(items: readonly BriefItem[]): Checklist {
  const evidence = items.filter((i) => i.status !== "Rejected" && i.decision !== "project");
  const byDecision = (d: Decision) => evidence.filter((i) => i.decision === d);

  const orderingItems = byDecision("online_ordering").filter(isPositive);
  const orderingLive = orderingItems.length > 0;
  const pickupInOrdering = orderingItems.filter((i) => PICKUP.test(i.clause ?? ""));
  const deliveryMentioned = [...orderingItems, ...byDecision("fulfilment").filter(isPositive)].some((i) =>
    DELIVERY.test(i.clause ?? ""),
  );

  const rows: ChecklistRow[] = [];
  for (const decision of ROW_ORDER) {
    const own = byDecision(decision);
    const mentioned = own.length > 0;

    let active: boolean;
    let dormantNote: string | undefined;
    if (ALWAYS_ACTIVE.has(decision)) {
      active = true;
    } else if (ORDERING_CHILDREN.has(decision)) {
      active = orderingLive || mentioned;
      dormantNote = "Activates if online ordering is added.";
    } else if (decision === "delivery_area") {
      active = deliveryMentioned || mentioned;
      dormantNote = "Activates if delivery is added.";
    } else {
      // online_ordering, blog, analytics, other: only when mentioned.
      active = mentioned;
    }

    if (!active) {
      if (dormantNote) rows.push({ decision, state: "Dormant", itemIds: [], note: dormantNote });
      continue;
    }

    // Pickup stated inside the ordering item is fulfilment evidence too.
    const extra = decision === "fulfilment" ? pickupInOrdering : [];
    const related = [...own, ...extra];
    const itemIds = related.map((i) => i.id);

    if (related.length === 0) {
      rows.push({ decision, state: "Missing", itemIds });
    } else if (related.some((i) => i.status === "Confirmed")) {
      const note = extra.some((i) => i.status === "Confirmed") ? "Pickup, stated with online ordering." : undefined;
      rows.push({ decision, state: "Settled", itemIds, ...(note && { note }) });
    } else {
      const onlyExcluded = related.every((i) => i.status === "OutOfScope");
      rows.push({
        decision,
        state: "Unclear",
        itemIds,
        ...(onlyExcluded && { note: "Excluded, but no alternative stated." }),
      });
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
