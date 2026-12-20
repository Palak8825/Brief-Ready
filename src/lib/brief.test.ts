import { describe, expect, it } from "vitest";
import { buildBrief } from "./brief";
import type { Candidate, Decision, Modality, VagueTerm } from "./schema";
import { splitSentences } from "./sentences";

/** Scenario tests: fixture model outputs through the whole code pipeline. No Gemini calls. */

const REFERENCE_DATE = new Date(2026, 11, 20); // 20 Dec 2026

type Fixture = [label: string, decision: Decision, modality: Modality, sentenceId: string, quote: string];

function brief(text: string, fixtures: Fixture[], vagueTerms: VagueTerm[] = []) {
  const candidates: Candidate[] = fixtures.map(([label, decision, modality, sentenceId, quote]) => ({
    label,
    decision,
    modality,
    sentenceId,
    quote,
  }));
  return buildBrief(text, splitSentences(text), { candidates, vagueTerms }, REFERENCE_DATE);
}

function stateOf(b: ReturnType<typeof brief>, decision: Decision) {
  return b.checklist.find((r) => r.decision === decision)?.state;
}

describe("bakery example", () => {
  const BAKERY =
    "We need a modern website for our bakery ASAP. Customers should be able to order cakes online for pickup. " +
    "Maybe a blog later. We don't want online payments, we'll take cash at the counter.";

  // Matches what gemini-3.5-flash-lite returned for this text with the 2A prompt.
  const b = brief(
    BAKERY,
    [
      ["Website for bakery", "project", "required", "S1", "We need a modern website for our bakery"],
      ["Online cake ordering for pickup", "online_ordering", "required", "S2", "Customers should be able to order cakes online for pickup"],
      ["Blog", "blog", "tentative", "S3", "Maybe a blog later"],
      ["Online payments", "payment", "excluded", "S4", "We don't want online payments"],
      ["Cash payment at the counter", "payment", "required", "S4", "we'll take cash at the counter"],
    ],
    [
      { term: "modern", sentenceId: "S1" },
      { term: "ASAP", sentenceId: "S1" },
    ],
  );

  it("puts the project in the overview, not in items or the checklist", () => {
    expect(b.project.map((p) => p.label)).toEqual(["Website for bakery"]);
    expect(b.items.map((i) => i.decision)).not.toContain("project");
    expect(b.checklist.map((r) => r.decision)).not.toContain("project");
  });

  it("assigns item statuses by code", () => {
    expect(b.items.map((i) => [i.label, i.status, i.reasons])).toEqual([
      ["Online cake ordering for pickup", "Confirmed", ["stated as required"]],
      ["Blog", "Unclear", ["tentative wording"]],
      ["Online payments", "OutOfScope", ["explicit exclusion"]],
      ["Cash payment at the counter", "Confirmed", ["stated as required"]],
      ['Visual style: "modern"', "Unclear", ['vague: "modern"']],
      ['Launch date: "ASAP"', "Unclear", ['vague: "ASAP"']],
    ]);
  });

  it("settles payment from the exclusion plus the cash alternative, with no conflict", () => {
    expect(stateOf(b, "payment")).toBe("Settled");
    expect(b.items.some((i) => i.conflictsWith)).toBe(false);
  });

  it("decision states", () => {
    expect(Object.fromEntries(b.checklist.map((r) => [r.decision, r.state]))).toEqual({
      online_ordering: "Settled",
      order_handling: "Missing",
      payment: "Settled",
      fulfilment: "Settled",
      delivery_area: "Dormant",
      pages: "Missing",
      visual_style: "Unclear",
      launch_date: "Unclear",
      content_owner: "Missing",
      domain_hosting: "Missing",
      done_criteria: "Missing",
      blog: "Unclear",
    });
  });

  it(
    "11 active = 6 always-on + online_ordering + 3 ordering children (order_handling, payment, fulfilment) + blog; " +
      "coverage 6/11 = 3 Settled (online_ordering, payment, fulfilment) + 3 Unclear (visual_style, launch_date, blog); " +
      "resolution 3/11; delivery_area Dormant and project not counted",
    () => {
      expect(b.coverage).toEqual({ num: 6, den: 11 });
      expect(b.resolution).toEqual({ num: 3, den: 11 });
    },
  );
});

describe("edge cases", () => {
  it('"We need the site by 15 January." → launch_date Confirmed with a parsed date', () => {
    const b = brief("We need the site by 15 January.", [
      ["Launch by 15 January", "launch_date", "required", "S1", "We need the site by 15 January"],
    ]);
    expect(b.items[0]).toMatchObject({ status: "Confirmed", parsedDate: "2027-01-15" });
    expect(stateOf(b, "launch_date")).toBe("Settled");
  });

  it('"Payments are not a priority." → Unclear weak negative, not OutOfScope', () => {
    const b = brief("Payments are not a priority.", [
      ["Payments", "payment", "weak_negative", "S1", "Payments are not a priority"],
    ]);
    expect(b.items[0]).toMatchObject({ status: "Unclear", reasons: ["weak negative, not an exclusion"] });
  });

  it('"Add online payments. No online payments." → conflict; positive Unclear, both quotes linked', () => {
    const b = brief("Add online payments. No online payments.", [
      ["Online payments", "payment", "required", "S1", "Add online payments"],
      ["No online payments", "payment", "excluded", "S2", "No online payments"],
    ]);
    const [positive, excluded] = b.items;
    expect(positive).toMatchObject({ status: "Unclear", conflictsWith: [excluded.id] });
    expect(positive.reasons).toContain("conflicting statements");
    expect(excluded).toMatchObject({ status: "OutOfScope", conflictsWith: [positive.id] });
    expect(stateOf(b, "payment")).toBe("Unclear");
  });

  it('"We don\'t want online payments, we\'ll take cash at the counter." → OutOfScope + Confirmed alternative, no conflict', () => {
    const b = brief("We don't want online payments, we'll take cash at the counter.", [
      ["Online payments", "payment", "excluded", "S1", "We don't want online payments"],
      ["Cash payment at the counter", "payment", "required", "S1", "we'll take cash at the counter"],
    ]);
    expect(b.items.map((i) => i.status)).toEqual(["OutOfScope", "Confirmed"]);
    expect(b.items.some((i) => i.conflictsWith)).toBe(false);
    expect(stateOf(b, "payment")).toBe("Settled");
  });

  it('"Once the site launches, add analytics." → Confirmed (milestone condition)', () => {
    const b = brief("Once the site launches, add analytics.", [
      ["Analytics", "analytics", "conditional", "S1", "add analytics"],
    ]);
    expect(b.items[0]).toMatchObject({ status: "Confirmed", reasons: ["milestone condition"] });
  });

  it('"If budget allows, add a blog." → Unclear conditional', () => {
    const b = brief("If budget allows, add a blog.", [["Blog", "blog", "conditional", "S1", "add a blog"]]);
    expect(b.items[0]).toMatchObject({ status: "Unclear", reasons: ["conditional"] });
  });

  it('"Delivery must be no later than Friday." → idiom masked, not a negation', () => {
    const b = brief("Delivery must be no later than Friday.", [
      ["Delivery by Friday", "fulfilment", "required", "S1", "Delivery must be no later than Friday"],
    ]);
    expect(b.items[0]).toMatchObject({ status: "Confirmed", reasons: ["stated as required"] });
  });

  it('model says required for "We don\'t want a blog" → Unclear (negation in clause), not Confirmed', () => {
    const b = brief("We don't want a blog.", [["Blog", "blog", "required", "S1", "We don't want a blog"]]);
    expect(b.items[0]).toMatchObject({ status: "Unclear", reasons: ["negation in clause"] });
  });
});
