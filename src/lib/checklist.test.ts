import { describe, expect, it } from "vitest";
import { buildChecklist } from "./checklist";
import type { Decision } from "./schema";
import type { BriefItem, ItemStatus } from "./status";

let n = 0;
function item(decision: Decision, status: ItemStatus, clause = "x"): BriefItem {
  n++;
  return {
    id: `I${n}`,
    label: `item ${n}`,
    decision,
    modality: "required",
    status,
    reasons: [],
    sentenceId: "S1",
    quote: clause,
    clause,
    offsets: { start: 0, end: 1 },
    clauseOffsets: { start: 0, end: 1 },
  };
}

function states(items: BriefItem[]) {
  return Object.fromEntries(buildChecklist(items).rows.map((r) => [r.decision, r.state]));
}

describe("buildChecklist", () => {
  it("with no items: the six always-active decisions are Missing, ordering children Dormant", () => {
    const { rows, coverage, resolution } = buildChecklist([]);
    expect(Object.fromEntries(rows.map((r) => [r.decision, r.state]))).toEqual({
      order_handling: "Dormant",
      payment: "Dormant",
      fulfilment: "Dormant",
      delivery_area: "Dormant",
      pages: "Missing",
      visual_style: "Missing",
      launch_date: "Missing",
      content_owner: "Missing",
      domain_hosting: "Missing",
      done_criteria: "Missing",
    });
    expect(coverage).toEqual({ num: 0, den: 6 });
    expect(resolution).toEqual({ num: 0, den: 6 });
  });

  it("online ordering activates order_handling, payment and fulfilment", () => {
    const s = states([item("online_ordering", "Unclear", "maybe online orders")]);
    expect(s).toMatchObject({ online_ordering: "Unclear", order_handling: "Missing", payment: "Missing", fulfilment: "Missing" });
  });

  it("an OutOfScope-only online_ordering does not activate the children", () => {
    const s = states([item("online_ordering", "OutOfScope", "no online orders")]);
    expect(s).toMatchObject({ online_ordering: "Unclear", payment: "Dormant" });
  });

  it("pickup stated in the ordering item settles fulfilment", () => {
    const ordering = item("online_ordering", "Confirmed", "order cakes online for pickup");
    const row = buildChecklist([ordering]).rows.find((r) => r.decision === "fulfilment");
    expect(row).toEqual({
      decision: "fulfilment",
      state: "Settled",
      itemIds: [ordering.id],
      note: "Pickup, stated with online ordering.",
    });
  });

  it("delivery_area is Dormant until delivery is mentioned", () => {
    expect(states([item("online_ordering", "Confirmed", "order online for pickup")]).delivery_area).toBe("Dormant");
    expect(states([item("online_ordering", "Confirmed", "order online for delivery")]).delivery_area).toBe("Missing");
    expect(states([item("fulfilment", "Unclear", "maybe delivery")]).delivery_area).toBe("Missing");
  });

  it("payment: OutOfScope + Confirmed alternative is Settled; OutOfScope alone is Unclear", () => {
    const ordering = item("online_ordering", "Confirmed", "order online");
    expect(states([ordering, item("payment", "OutOfScope"), item("payment", "Confirmed")]).payment).toBe("Settled");
    const row = buildChecklist([ordering, item("payment", "OutOfScope")]).rows.find((r) => r.decision === "payment");
    expect(row).toMatchObject({ state: "Unclear", note: "Excluded, but no alternative stated." });
  });

  it("blog, analytics and other appear only when mentioned; Rejected items do not count", () => {
    const s = states([item("blog", "Unclear"), item("analytics", "Rejected")]);
    expect(s.blog).toBe("Unclear");
    expect(s).not.toHaveProperty("analytics");
    expect(s).not.toHaveProperty("other");
  });

  it("never lists project and excludes Dormant rows from coverage", () => {
    const { rows, coverage, resolution } = buildChecklist([item("project", "Confirmed"), item("pages", "Confirmed")]);
    expect(rows.map((r) => r.decision)).not.toContain("project");
    expect(coverage).toEqual({ num: 1, den: 6 });
    expect(resolution).toEqual({ num: 1, den: 6 });
  });
});
