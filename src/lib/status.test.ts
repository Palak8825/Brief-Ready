import { describe, expect, it } from "vitest";
import type { Candidate, Decision, Modality, VagueTerm } from "./schema";
import { splitSentences } from "./sentences";
import { reasonLabel } from "./copy";
import { wavySpans } from "./highlight";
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
    expect(only("Maybe a blog.", ["blog", "required", "S1", "a blog"])).toMatchObject({
      status: "Unclear",
      reasons: ['tentative wording: "maybe"'],
    });
  });

  it("d: a postponement (\"Maybe a blog later.\") is Deferred, not tentative", () => {
    expect(only("Maybe a blog later.", ["blog", "required", "S1", "a blog"])).toMatchObject({
      status: "Unclear",
      reasons: ['deferred: "later"'],
    });
  });

  it.each([
    ["Maybe a blog.", "a blog", "maybe"],
    ["We might add a blog.", "add a blog", "might"],
    ["Possibly a blog.", "a blog", "possibly"],
    ["Perhaps a blog.", "a blog", "perhaps"],
    ["We could add a blog.", "add a blog", "could"],
    ["A blog eventually.", "A blog", "eventually"],
    ["A blog if possible.", "A blog", "if possible"],
    ["Probably a blog.", "a blog", "probably"],
    ["I guess we want a blog.", "we want a blog", "I guess"],
    ["We want a blog, i guess.", "We want a blog", "I guess"],
    ["I think we want a blog.", "we want a blog", "I think"],
    ["I suppose we want a blog.", "we want a blog", "I suppose"],
  ])("d: %j quotes the hedge it found, never a fixed word", (text, quote, word) => {
    const item = only(text, ["blog", "required", "S1", quote]);
    expect(item.status).toBe("Unclear");
    expect(item.reasons).toEqual([`tentative wording: "${word}"`]);
    expect(reasonLabel(item.reasons[0])).toBe(`Tentative ("${word}")`);
  });

  it.each([
    ["Not sure about a blog.", "a blog", "not sure"],
    ["I'm not sure about a blog.", "a blog", "not sure"],
    ["I don't know about a blog.", "a blog", "I don't know"],
  ])("d: %j is undecided (Unclear), never a negation", (text, quote, words) => {
    const item = only(text, ["blog", "required", "S1", quote]);
    expect(item.status).toBe("Unclear");
    expect(item.reasons).toEqual([`unknown: "${words}"`]);
    expect(reasonLabel(item.reasons[0])).toBe(`Not decided yet ("${words}")`);
  });

  it("reason de-dup: 'later' is not listed as vague when it is the deferral itself", () => {
    const item = only("Maybe a blog later.", ["blog", "required", "S1", "Maybe a blog later"], [{ term: "later", sentenceId: "S1" }]);
    expect(item.status).toBe("Unclear");
    expect(item.reasons).toEqual(['deferred: "later"']);
  });

  it("reason de-dup: 'guess' inside 'I guess' is dropped; 'modern' stays", () => {
    const item = only(
      "Something modern I guess.",
      ["visual_style", "preferred", "S1", "Something modern I guess"],
      [{ term: "modern", sentenceId: "S1" }, { term: "guess", sentenceId: "S1" }],
    );
    expect(item.status).toBe("Unclear");
    expect(item.reasons).toEqual(['tentative wording: "I guess"', 'vague: "modern"']);
    expect(item.coveredVague).toEqual(["guess"]);
  });

  it("reason de-dup: a vague word no hedge covers stays listed", () => {
    const plain = only("We need a nice menu page.", ["pages", "required", "S1", "We need a nice menu page"], [{ term: "nice", sentenceId: "S1" }]);
    expect(plain.reasons).toEqual(["stated as required", 'vague: "nice"']);
    expect(plain.coveredVague).toBeUndefined();
    const hedged = only("Maybe a nice blog.", ["blog", "required", "S1", "Maybe a nice blog"], [{ term: "nice", sentenceId: "S1" }]);
    expect(hedged.reasons).toEqual(['tentative wording: "maybe"', 'vague: "nice"']);
  });

  it("d: a hedge in the neighbouring clause gets the wavy underline too", () => {
    const text = "Something modern, I guess.";
    const sentences = splitSentences(text);
    const item = only(text, ["visual_style", "preferred", "S1", "Something modern"]);
    expect(item.reasons).toContain('tentative wording: "I guess"');
    const wavy = wavySpans(sentences, [], [item]).map((s) => text.slice(s.start, s.end));
    expect(wavy).toEqual(["I guess"]);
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
