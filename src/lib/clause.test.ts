import { describe, expect, it } from "vitest";
import { clauseSpans, detectSignals, expandToClause, maskIdioms } from "./clause";

function clauseOf(sentence: string, quote: string) {
  const at = sentence.indexOf(quote);
  if (at === -1) throw new Error(`quote not in sentence: ${quote}`);
  const match = expandToClause(sentence, at, at + quote.length);
  return { match, text: sentence.slice(match.start, match.end) };
}

function signals(sentence: string, quote: string) {
  return detectSignals(sentence, clauseOf(sentence, quote).match);
}

describe("expandToClause", () => {
  const S4 = "We don't want online payments, we'll take cash at the counter.";

  it("expands a quote to its comma-bounded clause", () => {
    expect(clauseOf(S4, "online payments").text).toBe("We don't want online payments");
    expect(clauseOf(S4, "cash").text).toBe("we'll take cash at the counter.");
  });

  it("uses semicolons and ' but ' as boundaries", () => {
    expect(clauseOf("Keep it simple but add a gallery page.", "a gallery").text).toBe("add a gallery page.");
    expect(clauseOf("Menu page; contact form too.", "contact").text).toBe("contact form too.");
  });

  it("does not split inside numbers like 1,000", () => {
    expect(clauseSpans("Budget is 1,000 dollars, roughly.").length).toBe(2);
    expect(clauseOf("Budget is 1,000 dollars, roughly.", "Budget").text).toBe("Budget is 1,000 dollars");
  });

  it("covers every clause a quote crosses", () => {
    expect(clauseOf(S4, "payments, we'll").text).toBe(S4);
  });

  it("returns the whole sentence when there are no boundaries", () => {
    const s = "We need a modern website for our bakery ASAP.";
    expect(clauseOf(s, "website").text).toBe(s);
  });
});

describe("maskIdioms", () => {
  it("masks idioms without changing length", () => {
    const s = "Delivery must be no later than Friday, not only cakes, no more than 5 and not less than 2.";
    const masked = maskIdioms(s);
    expect(masked).toHaveLength(s.length);
    expect(masked).not.toMatch(/no later than|not only|no more than|not less than/);
  });
});

describe("detectSignals", () => {
  it("finds strong negatives, including curly apostrophes and 'no <noun>'", () => {
    expect(signals("We don\u2019t want a blog.", "a blog").strongNegative).toBe(true);
    expect(signals("No online payments.", "online payments").strongNegative).toBe(true);
    expect(signals("A blog is not needed.", "A blog").strongNegative).toBe(true);
    expect(signals("Launch without a shop.", "shop").strongNegative).toBe(true);
  });

  it("scopes negation to the clause", () => {
    const s = "We don't want online payments, we'll take cash at the counter.";
    expect(signals(s, "cash").strongNegative).toBe(false);
    expect(signals(s, "online payments").strongNegative).toBe(true);
  });

  it("does not read masked idioms as negation or tentative", () => {
    const s = signals("Delivery must be no later than Friday.", "Delivery");
    expect(s.strongNegative).toBe(false);
    expect(s.tentative).toBe(false);
  });

  it('does not read "after all" as a condition (regression: reply "We do want online payments after all")', () => {
    const s = signals("We do want online payments after all.", "We do want online payments after all");
    expect(s).toMatchObject({ conditional: false, milestoneTrigger: false, strongNegative: false, tentative: false });
    expect(maskIdioms("After all, add a blog.")).toBe("_________, add a blog.");
    // A real condition with "after" is still one.
    expect(signals("Add analytics after the launch.", "Add analytics after the launch").conditional).toBe(true);
  });

  it("finds weak negatives and tentative wording", () => {
    const weak = signals("Payments are not a priority.", "Payments");
    expect(weak).toMatchObject({ weakNegative: true, strongNegative: false });
    expect(signals("Maybe a blog later.", "a blog").tentative).toBe(true);
    expect(signals("Add a gallery if possible.", "gallery").tentative).toBe(true);
  });

  it.each([
    ["Something modern I guess.", "Something modern"],
    ["I think we need a menu page.", "we need a menu page"],
    ["We'll probably launch in March.", "launch in March"],
    ["Cash only, I suppose.", "Cash only"],
    ["We're not sure about a blog.", "a blog"],
    ["I’m not sure about a blog.", "a blog"],
  ])("reads the hedge in %j as tentative", (sentence, quote) => {
    expect(signals(sentence, quote)).toMatchObject({ tentative: true, weakNegative: false, strongNegative: false });
  });

  it("a hedge clause only hedges its neighbour when it is nothing but the hedge", () => {
    expect(signals("Something modern, I guess.", "Something modern").tentative).toBe(true);
    expect(signals("Cash only, I think we also need a menu page.", "Cash only").tentative).toBe(false);
  });

  it("hedge words inside other words are not hedges", () => {
    expect(signals("Thinking of a menu page.", "a menu page").tentative).toBe(false);
    expect(signals("I thought about a menu page.", "a menu page").tentative).toBe(false);
    expect(signals("Make sure it has a menu page.", "a menu page").tentative).toBe(false);
  });

  it("picks up a condition from the neighbouring clause", () => {
    expect(signals("If budget allows, add a blog.", "add a blog")).toMatchObject({
      conditional: true,
      milestoneTrigger: false,
    });
  });

  it("recognises milestone triggers", () => {
    expect(signals("Once the site launches, add analytics.", "add analytics")).toMatchObject({
      conditional: true,
      milestoneTrigger: true,
    });
    expect(signals("Add analytics after the site goes live.", "analytics").milestoneTrigger).toBe(true);
  });

  it("reports nothing for a plain requirement", () => {
    expect(signals("Customers should be able to order cakes online for pickup.", "order cakes")).toEqual({
      strongNegative: false,
      weakNegative: false,
      tentative: false,
      conditional: false,
      milestoneTrigger: false,
      hedges: [],
    });
  });
});
