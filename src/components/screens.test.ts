import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewScreen } from "@/components/ReviewScreen";
import { buildBrief } from "@/lib/brief";
import { applyEdit, buildBriefDoc, EMPTY_EDITS, type BriefEdits } from "@/lib/brief-doc";
import type { Candidate } from "@/lib/schema";
import { splitSentences } from "@/lib/sentences";
import type { AnalyzeResponse } from "@/lib/types";

/** Render smoke tests: the screens render real analyses and show no internal codes. */

const TEXT =
  "We need a modern website for our bakery ASAP. Customers should be able to order cakes online for pickup. " +
  "Maybe a blog later. We don't want online payments, we'll take cash at the counter. We don't want a newsletter. " +
  "Add a gallery page. Add a contact page instead. Our cat is called Biscuit.";

const CANDIDATES: [string, Candidate["decision"], Candidate["modality"], string, string][] = [
  ["Website for bakery", "project", "required", "S1", "We need a modern website for our bakery"],
  ["Online cake ordering for pickup", "online_ordering", "required", "S2", "Customers should be able to order cakes online for pickup"],
  ["Blog", "blog", "tentative", "S3", "Maybe a blog later"],
  ["Online payments", "payment", "excluded", "S4", "We don't want online payments"],
  ["Cash payment at the counter", "payment", "required", "S4", "we'll take cash at the counter"],
  ["Newsletter", "other", "excluded", "S5", "We don't want a newsletter"],
  ["Gallery page", "pages", "required", "S6", "Add a gallery page"],
  ["Contact page", "pages", "required", "S7", "Add a contact page instead"],
  ["Invented", "analytics", "required", "S2", "words that are not there"],
];

function analysis(reviewStatus: AnalyzeResponse["meta"]["reviewStatus"] = "done"): AnalyzeResponse {
  const sentences = splitSentences(TEXT);
  const candidates = CANDIDATES.map(([label, decision, modality, sentenceId, quote]) => ({ label, decision, modality, sentenceId, quote }));
  const vagueTerms = [
    { term: "modern", sentenceId: "S1" },
    { term: "ASAP", sentenceId: "S1" },
  ];
  const brief = buildBrief(TEXT, sentences, { candidates, vagueTerms }, new Date(2026, 11, 20));
  return { ...brief, sentences, meta: { model: "test-model", ms: 3000, reviewMs: 800, reviewStatus } };
}

/** Visible text only. */
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const INTERNAL = [
  /OutOfScope|Superseded/,
  /\b[a-z]+_[a-z_]+\b/, // online_ordering, weak_negative, skipped_retry, …
  /stated as (required|preferred)/,
  /(?<!or )tentative wording|explicit exclusion|negation in clause|weak negative|no supporting wording/,
  /\bvague: /,
  /\bnot reviewed\b/,
  /\bOther\b/,
];

function renderReview(edits: BriefEdits = EMPTY_EDITS, reviewStatus?: AnalyzeResponse["meta"]["reviewStatus"]) {
  const result = analysis(reviewStatus);
  const doc = buildBriefDoc(result, edits);
  return textOf(renderToStaticMarkup(createElement(ReviewScreen, { result, doc, dispatch: () => {} })));
}

describe("review screen", () => {
  it("renders every trace group in plain English", () => {
    const text = renderReview();
    for (const heading of ["Confirmed", "Unclear", "Missing", "Out of scope", "Dormant", "Corrected by the client", "Not used in the brief", "Rejected (1)"]) {
      expect(text).toContain(heading);
    }
    expect(text).toContain("Tentative (\"maybe\")");
    expect(text).toContain("Vague: “modern”");
    expect(text).toContain("01 / Source");
    expect(text).toContain("03 / Client questions");
    expect(text).toMatch(/Copy client message \(\d\)/);
    expect(text).toContain("AI review: done");
    for (const re of INTERNAL) expect(text).not.toMatch(re);
  });

  it("shows the review notices", () => {
    expect(renderReview(EMPTY_EDITS, "disabled")).toContain("AI review is off: Confirmed items haven’t been double-checked.");
    expect(renderReview(EMPTY_EDITS, "failed")).toContain("AI review didn’t run");
    for (const re of INTERNAL) expect(renderReview(EMPTY_EDITS, "skipped_retry")).not.toMatch(re);
  });

  it("tags an edited question", () => {
    const result = analysis();
    const doc = buildBriefDoc(result, EMPTY_EDITS);
    const edits = applyEdit(EMPTY_EDITS, doc, { type: "editQuestion", id: doc.questions[0].id, text: "When do you open?" });
    const text = renderReview(edits);
    expect(text).toContain("When do you open?");
    expect(text).toContain("YOUR EDIT");
  });
});
