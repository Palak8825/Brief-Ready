import { describe, expect, it } from "vitest";
import type { Candidate, Decision, Modality, VagueTerm } from "./schema";
import { splitSentences } from "./sentences";
import { assignStatuses, parseConcreteDate } from "./status";
import { verifyCandidates } from "./verifyQuote";

const REFERENCE_DATE = new Date(2026, 11, 20); // 20 Dec 2026

type Fixture = [decision: Decision, modality: Modality, sentenceId: string, quote: string, label?: string];

function runStatuses(text: string, fixtures: Fixture[], vagueTerms: VagueTerm[] = []) {
  const sentences = splitSentences(text);
  const candidates: Candidate[] = fixtures.map(([decision, modality, sentenceId, quote, label]) => ({
    label: label ?? quote,
    decision,
    modality,
    sentenceId,
    quote,
  }));
  const { verified, rejected } = verifyCandidates(candidates, sentences, text);
  return assignStatuses({ request: text, sentences, verified, rejected, vagueTerms, referenceDate: REFERENCE_DATE });
}

function only(text: string, fixture: Fixture, vagueTerms: VagueTerm[] = []) {
  const { items } = runStatuses(text, [fixture], vagueTerms);
  expect(items).toHaveLength(1);
  return items[0];
}

describe("assignStatuses: rules b–h", () => {
  it("b: strong negative + model 'excluded' → OutOfScope", () => {
    expect(only("No online payments.", ["payment", "excluded", "S1", "No online payments"])).toMatchObject({
      status: "OutOfScope",
    });
  });

  it("b: strong negative but model said required → Unclear, never Confirmed", () => {
    expect(only("We don't want a blog.", ["blog", "required", "S1", "a blog"])).toMatchObject({
      status: "Unclear",
      reasons: ["negation in clause"],
    });
  });

  it("c: weak negative → Unclear, even if the model said excluded", () => {
    expect(only("Payments are not a priority.", ["payment", "excluded", "S1", "Payments"])).toMatchObject({
      status: "Unclear",
      reasons: ["weak negative, not an exclusion"],
    });
  });

  it("d: tentative wording → Unclear even when the model said required", () => {
    expect(only("Maybe a blog later.", ["blog", "required", "S1", "a blog"])).toMatchObject({
      status: "Unclear",
      reasons: ["tentative wording"],
    });
  });

  it("e: conditional → Unclear; milestone condition → Confirmed", () => {
    expect(only("If budget allows, add a blog.", ["blog", "conditional", "S1", "add a blog"]).reasons).toEqual([
      "conditional",
    ]);
    expect(
      only("Once the site launches, add analytics.", ["analytics", "conditional", "S1", "add analytics"]),
    ).toMatchObject({ status: "Confirmed", reasons: ["milestone condition"] });
  });

  it("f: a vague term in the clause → Unclear", () => {
    const item = only("We want a modern look.", ["visual_style", "required", "S1", "a modern look"], [
      { term: "modern", sentenceId: "S1" },
    ]);
    expect(item).toMatchObject({ status: "Unclear", reasons: ["stated as required", 'vague: "modern"'] });
  });

  it("f: a vague term in another clause of the sentence does not count", () => {
    const item = only("Add a menu page, make it modern.", ["pages", "required", "S1", "Add a menu page"], [
      { term: "modern", sentenceId: "S1" },
    ]);
    expect(item.status).toBe("Confirmed");
  });

  it("g: launch_date needs a concrete date", () => {
    expect(only("We need the site by 15 January.", ["launch_date", "required", "S1", "by 15 January"])).toMatchObject(
      { status: "Confirmed", parsedDate: "2027-01-15" },
    );
    expect(only("We need it live this year.", ["launch_date", "required", "S1", "live this year"])).toMatchObject({
      status: "Unclear",
      reasons: ["stated as required", "no concrete date"],
    });
  });

  it("h: required/preferred with clean wording → Confirmed", () => {
    expect(only("Add a contact form.", ["pages", "preferred", "S1", "Add a contact form"]).status).toBe("Confirmed");
  });

  it("statuses only go down: a model flag with no supporting wording stays Unclear", () => {
    expect(only("Add a gallery page.", ["pages", "tentative", "S1", "Add a gallery page"]).status).toBe("Unclear");
    expect(only("Add a gallery page.", ["pages", "excluded", "S1", "Add a gallery page"]).status).toBe("Unclear");
  });

  it("a: an unverified quote → Rejected", () => {
    expect(only("Add a gallery page.", ["pages", "required", "S1", "Add a photo gallery"])).toMatchObject({
      status: "Rejected",
      reasons: ["quote not in sentence"],
      offsets: null,
    });
  });
});

describe("assignStatuses: project and vague terms", () => {
  it("keeps the project out of items and derives Unclear items from its vague terms", () => {
    const text = "We need a modern website for our bakery ASAP.";
    const { project, items } = runStatuses(text, [["project", "required", "S1", "a modern website for our bakery"]], [
      { term: "modern", sentenceId: "S1" },
      { term: "ASAP", sentenceId: "S1" },
    ]);
    expect(project).toMatchObject([{ clause: text }]);
    expect(items.map((i) => [i.decision, i.status, i.quote, i.derivedFrom])).toEqual([
      ["visual_style", "Unclear", "modern", project[0].id],
      ["launch_date", "Unclear", "ASAP", project[0].id],
    ]);
    for (const i of items) expect(text.slice(i.offsets!.start, i.offsets!.end)).toBe(i.quote);
  });
});

describe("assignStatuses: conflicts", () => {
  it("marks a positive item that asks for the excluded thing as Unclear, linking both", () => {
    const { items } = runStatuses("Add online payments. No online payments.", [
      ["payment", "required", "S1", "Add online payments"],
      ["payment", "excluded", "S2", "No online payments"],
    ]);
    const [positive, excluded] = items;
    expect(positive).toMatchObject({ status: "Unclear", reasons: expect.arrayContaining(["conflicting statements"]) });
    expect(positive.conflictsWith).toEqual([excluded.id]);
    expect(excluded).toMatchObject({ status: "OutOfScope", conflictsWith: [positive.id] });
  });

  it("does not treat a different alternative as a conflict", () => {
    const { items } = runStatuses("We don't want online payments, we'll take cash at the counter.", [
      ["payment", "excluded", "S1", "We don't want online payments"],
      ["payment", "required", "S1", "we'll take cash at the counter"],
    ]);
    expect(items.map((i) => i.status)).toEqual(["OutOfScope", "Confirmed"]);
    expect(items.every((i) => i.conflictsWith === undefined)).toBe(true);
  });
});

describe("parseConcreteDate", () => {
  it("parses day + month and rolls forward past the reference date", () => {
    expect(parseConcreteDate("by 15 January", REFERENCE_DATE)).toBe("2027-01-15");
    expect(parseConcreteDate("ASAP", REFERENCE_DATE)).toBeNull();
    expect(parseConcreteDate("sometime in March", REFERENCE_DATE)).toBeNull();
  });
});
