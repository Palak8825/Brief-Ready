import { describe, expect, it } from "vitest";
import { buildChecklist } from "./checklist";
import type { Decision } from "./schema";
import { fulfilmentModes, type BriefItem, type ItemStatus } from "./status";

let n = 0;
function item(decision: Decision, status: ItemStatus, clause = "x"): BriefItem {
  n++;
  const modes = decision === "online_ordering" || decision === "fulfilment" ? fulfilmentModes(clause) : [];
  return {
    ...(modes.length > 0 && { fulfilment: modes }),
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
  it("with no items: only the six core decisions, Missing; conditional decisions hidden, not even 'Not needed yet'", () => {
    const { rows, coverage, resolution } = buildChecklist([]);
    expect(Object.fromEntries(rows.map((r) => [r.decision, r.state]))).toEqual({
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

  it("done criteria is always active: Settled when the client states it, Missing when they never do", () => {
    expect(states([item("done_criteria", "Confirmed", "done when the menu is online")])).toMatchObject({ done_criteria: "Settled" });
    expect(states([])).toMatchObject({ done_criteria: "Missing" });
  });

  it("online ordering activates order_handling and payment; fulfilment is never a row", () => {
    const s = states([item("online_ordering", "Unclear", "maybe online orders")]);
    expect(s).toMatchObject({ online_ordering: "Unclear", order_handling: "Missing", payment: "Missing" });
    expect(s).not.toHaveProperty("fulfilment");
  });

  it("conditional decisions show as Dormant only once their parent (ordering) is mentioned", () => {
    expect(states([item("pages", "Confirmed", "gallery and about pages")])).not.toHaveProperty("delivery_area");
    expect(states([item("online_ordering", "Confirmed", "order cakes online for pickup")])).toMatchObject({ delivery_area: "Dormant" });
  });

  it.each([
    ["other", "Online registration with fee payment", "students pay the registration fee through UPI"],
    ["other", "Table booking deposit", "guests pay a deposit to book a table"],
    ["pages", "Shop", "customers can purchase prints"],
  ])("payment is triggered by money taken online (%s: %s), without order handling or delivery", (decision, label, clause) => {
    const s = states([{ ...item(decision as BriefItem["decision"], "Confirmed", clause), label }]);
    expect(s).toMatchObject({ payment: "Missing" });
    expect(s).not.toHaveProperty("order_handling");
    expect(s).not.toHaveProperty("delivery_area");
  });

  it("a site that takes no money has no payment row", () => {
    expect(states([item("pages", "Confirmed", "gallery, about page and an enquiry form")])).not.toHaveProperty("payment");
  });

  it("an OutOfScope-only online_ordering does not activate the children", () => {
    const s = states([item("online_ordering", "OutOfScope", "no online orders")]);
    // A plain "no" to online ordering is a complete answer (B6): Settled, Not wanted. Its children are
    // inactive and, with the parent ruled out, have no "Not needed yet" row at all.
    expect(s).toMatchObject({ online_ordering: "Settled" });
    for (const child of ["order_handling", "payment", "delivery_area"]) expect(s).not.toHaveProperty(child);
  });

  it("pickup in the ordering item settles fulfilment internally, as a note on online_ordering", () => {
    const ordering = item("online_ordering", "Confirmed", "order cakes online for pickup");
    expect(ordering.fulfilment).toEqual(["pickup"]);
    const row = buildChecklist([ordering]).rows.find((r) => r.decision === "online_ordering");
    expect(row).toEqual({
      decision: "online_ordering",
      state: "Settled",
      itemIds: [ordering.id],
      note: "Fulfilment settled: pickup.",
    });
  });

  it("notes when fulfilment is unclear or not stated", () => {
    const note = (clause: string, status: ItemStatus) =>
      buildChecklist([item("online_ordering", status, clause)]).rows.find((r) => r.decision === "online_ordering")?.note;
    expect(note("maybe online orders for pickup", "Unclear")).toBe("Fulfilment unclear: pickup.");
    expect(note("order cakes online", "Confirmed")).toBe("Fulfilment not stated.");
  });

  it("a separate fulfilment item counts as online_ordering evidence", () => {
    const ordering = item("online_ordering", "Confirmed", "order cakes online");
    const fulfilment = item("fulfilment", "Confirmed", "customers pick up in store");
    const row = buildChecklist([ordering, fulfilment]).rows.find((r) => r.decision === "online_ordering");
    expect(row).toMatchObject({ itemIds: [ordering.id, fulfilment.id], note: "Fulfilment settled: pickup." });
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
