import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildChecklist } from "./checklist";
import { decisionName, DECISION_NAMES, formatIsoDate, fulfilmentLabel, hasReasonLabel, humanDetail, primaryReason, reasonLabel, reasonLabels } from "./copy";
import { DECISIONS, MODALITIES } from "./schema";

const source = (file: string) => readFileSync(join(__dirname, file), "utf8");

/** Literal reason strings as the lib writes them: lower("…"), reasons.push("…"), reasons: ["…"], … */
function literalReasons(): string[] {
  const found = new Set<string>();
  const collect = (file: string, ...patterns: RegExp[]) => {
    const text = source(file);
    for (const re of patterns) for (const m of text.matchAll(re)) found.add(m[1]);
  };
  const status = source("status.ts");
  const rejection = status.slice(status.indexOf("const REJECTION_TEXT"), status.indexOf("};", status.indexOf("const REJECTION_TEXT")));
  for (const m of rejection.matchAll(/: "([^"]+)"/g)) found.add(m[1]);
  collect("status.ts", /lower\("([^"]+)"\)/g, /reasons\.push\("([^"]+)"\)/g, /reasons: \["([^"]+)"\]/g, /REASON = "([^"]+)"/g);
  collect("review.ts", /REASON = "([^"]+)"/g);
  collect("clause.ts", /REASON = "([^"]+)"/g);
  collect("reply.ts", /REASON = "([^"]+)"/g);
  // Checklist notes.
  collect("checklist.ts", /note: "([^"]+)"/g, /Note = "([^"]+)"/g, /return "([^"]+)"/g, /\["([^"]+)", correctionNote/g);
  // brief-doc's reason for Missing lines.
  collect("brief-doc.ts", /"Missing"\s*\? \["([^"]+)"\]/g);
  return [...found];
}

describe("reason labels", () => {
  it("finds the reason literals in the lib source", () => {
    const codes = literalReasons();
    for (const code of [
      "negation in clause",
      "weak negative, not an exclusion",
      "tentative wording",
      "conditional",
      "milestone condition",
      "no concrete date",
      "explicit exclusion",
      "conflicting statements",
      "sentence not found",
      "quote not in sentence",
      "not reviewed",
      "fulfilment without online ordering, filed as other",
      "Not wanted",
      "Excluded, but no alternative stated.",
      "Fulfilment not stated.",
      "not mentioned",
    ]) {
      expect(codes).toContain(code);
    }
  });

  it("every literal reason code has a label", () => {
    expect(literalReasons().filter((c) => !hasReasonLabel(c))).toEqual([]);
  });

  it("every reason with a value has a label", () => {
    const codes = [
      ...["required", "preferred"].map((m) => `stated as ${m}`),
      ...MODALITIES.map((m) => `model marked ${m}, no supporting wording`),
      'vague: "modern"',
      "corrected by the client in S3",
      "corrected by the client in R2",
      "clarified by the client in R2",
      "Corrected in R2 (“We do want…”)",
      "AI review: client only hinted at this",
      "Fulfilment settled: pickup.",
      "Fulfilment unclear: pickup, delivery.",
      "Activates if online ordering is added.",
      "Corrected in S3 (“Actually…”)",
      "Excluded, but no alternative stated. Corrected in S3 (“Actually…”)",
    ];
    for (const code of codes) expect(hasReasonLabel(code), code).toBe(true);
  });

  it("uses the agreed wording", () => {
    expect(reasonLabel("stated as required")).toBe("Stated by the client");
    expect(reasonLabel('tentative wording: "maybe"')).toBe('Tentative ("maybe")');
    expect(reasonLabel('tentative wording: "not sure"')).toBe('Tentative ("not sure")');
    // Saved before the words were recorded: no invented word.
    expect(reasonLabel("tentative wording")).toBe("Tentative wording");
    expect(reasonLabel("weak negative, not an exclusion")).toBe("Not a priority, not ruled out");
    expect(reasonLabel("conditional")).toBe("Only if a condition is met");
    expect(reasonLabel("conflicting statements")).toBe("Client said both");
    expect(reasonLabel("negation in clause")).toBe("Client's wording says no");
    expect(reasonLabel("Excluded, but no alternative stated.")).toBe("Ruled out; no alternative given");
    expect(reasonLabel("model marked tentative, no supporting wording")).toBe("Unclear whether the client wants this");
    expect(reasonLabel("not reviewed")).toBe("Not yet double-checked");
    expect(reasonLabel("AI review: only a hint")).toBe("AI check: only a hint");
    expect(reasonLabel('vague: "modern"')).toBe("Vague: “modern”");
  });

  it("shows unknown text as it is", () => {
    expect(reasonLabel("something new")).toBe("something new");
  });

  it("primaryReason picks the most important one", () => {
    expect(primaryReason(["stated as required", 'vague: "modern"', "conflicting statements"])).toBe("Client said both");
    expect(primaryReason(['vague: "ASAP"', "no concrete date"])).toBe("Vague: “ASAP”");
    expect(primaryReason([])).toBeNull();
  });

  it("humanDetail maps a joined reason list and drops repeats", () => {
    expect(humanDetail('vague: "modern"; not reviewed; not reviewed')).toBe("Vague: “modern”; Not yet double-checked");
    expect(reasonLabels(['tentative wording: "I guess"', 'tentative wording: "I guess"'])).toEqual(['Tentative ("I guess")']);
  });

  it("covers the notes buildChecklist writes for an empty brief", () => {
    for (const row of buildChecklist([]).rows) if (row.note) expect(hasReasonLabel(row.note), row.note).toBe(true);
  });
});

describe("decision names", () => {
  it("has a plain name for every decision", () => {
    for (const d of DECISIONS) expect(DECISION_NAMES[d]).toMatch(/^[A-Z][a-z]/);
  });

  it("names 'other' after the item, never 'Other'", () => {
    expect(decisionName("other", "Newsletter")).toBe("Newsletter");
    expect(decisionName("other")).not.toBe("Other");
    expect(decisionName("domain_hosting")).toBe("Domain and hosting");
  });
});

describe("formatIsoDate", () => {
  it("writes dates the way people read them", () => {
    expect(formatIsoDate("2027-01-15")).toBe("15 Jan 2027");
    expect(formatIsoDate("soon")).toBe("soon");
  });
});

describe("fulfilmentLabel", () => {
  it("names fulfilment instead of a bare mode", () => {
    expect(fulfilmentLabel(["pickup"])).toBe("Fulfilment: pickup");
    expect(fulfilmentLabel(["pickup", "delivery"])).toBe("Fulfilment: pickup and delivery");
  });
});
