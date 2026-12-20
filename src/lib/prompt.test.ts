import { describe, expect, it } from "vitest";
import { SYSTEM_INSTRUCTION } from "./prompt";
import { DECISIONS } from "./schema";

describe("system instruction", () => {
  it("describes every decision value", () => {
    for (const decision of DECISIONS) {
      expect(SYSTEM_INSTRUCTION).toMatch(new RegExp(`\\b${decision}\\b`));
    }
  });

  it("asks for both the exclusion and its stated alternative", () => {
    expect(SYSTEM_INSTRUCTION).toContain('quote "We don\'t want online payments"');
    expect(SYSTEM_INSTRUCTION).toContain(
      '{label "Cash payment at the counter", decision payment, modality required, quote "we\'ll take cash at the counter"}',
    );
  });

  it("folds fulfilment stated with ordering into one online_ordering item", () => {
    expect(SYSTEM_INSTRUCTION).toContain('"order cakes online for pickup"), keep it as ONE online_ordering candidate');
  });

  it("asks for quotes that stay within one clause", () => {
    expect(SYSTEM_INSTRUCTION).toContain("Keep each quote within one clause");
  });
});

describe("system instruction (2B)", () => {
  it("asks for every statement, including contradicted ones", () => {
    expect(SYSTEM_INSTRUCTION).toContain(
      "Extract every sentence that asks for, changes or rules out something, even if a later sentence contradicts it. Never merge or skip contradictory statements.",
    );
  });
});

describe("system instruction (F4)", () => {
  it("says delivery of the website itself is launch_date", () => {
    expect(SYSTEM_INSTRUCTION).toContain('"Delivery" of the website or project itself is launch_date, not fulfilment.');
  });
});

describe("system instruction (2D)", () => {
  it("files newsletters and similar under other, not pages", () => {
    expect(SYSTEM_INSTRUCTION).toContain(
      "Newsletters, email lists, social media, loyalty programs and app integrations are decision `other`, never `pages`.",
    );
  });
});
