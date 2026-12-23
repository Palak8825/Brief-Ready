import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewScreen } from "@/components/ReviewScreen";
import { buildBrief } from "@/lib/brief";
import { buildBriefDoc, EMPTY_EDITS } from "@/lib/brief-doc";
import { splitRequest } from "@/lib/speakers";
import type { AnalyzeResponse } from "@/lib/types";

/** The Review tab for a chat: the "Which one is you?" choice and the muted "You" lines. */

const NOW = new Date("2026-12-21T10:00:00Z");

function analysisOf(text: string, you: string | null = null): AnalyzeResponse {
  const { sentences, chat } = splitRequest(text, you);
  const brief = buildBrief(text, sentences, { candidates: [], vagueTerms: [] }, NOW);
  return { ...brief, sentences, ...(chat && { chat }), meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "disabled" } };
}

function render(result: AnalyzeResponse, onChooseYou?: (name: string) => Promise<void>): string {
  return renderToStaticMarkup(createElement(ReviewScreen, { result, doc: buildBriefDoc(result, EMPTY_EDITS), dispatch: () => {}, onChooseYou }));
}

const choose = async () => {};
const TWO_NAMES = "Neha: I want an online store.\nRahul: Online payments and COD?\nNeha: Both\nRahul: Noted?";

describe("\"Which one is you?\"", () => {
  it("shows once for a chat without You/Me, one button per speaker", () => {
    const html = render(analysisOf(TWO_NAMES), choose);
    expect(html.match(/Which one is you\?/g)).toHaveLength(1);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Neha<\/button>/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Rahul<\/button>/);
  });

  it("marks the picked speaker", () => {
    expect(render(analysisOf(TWO_NAMES, "Rahul"), choose)).toMatch(/aria-pressed="true"[^>]*>Rahul<\/button>/);
  });

  it("isn't shown when \"You\" names the freelancer, for a plain message, or without a handler", () => {
    expect(render(analysisOf("Neha: I want a store.\nYou: Payments?"), choose)).not.toContain("Which one is you?");
    expect(render(analysisOf("We need a website for our bakery. Pages: home, menu."), choose)).not.toContain("Which one is you?");
    expect(render(analysisOf(TWO_NAMES))).not.toContain("Which one is you?");
  });
});

describe("source panel", () => {
  it("labels the freelancer's lines \"You\" and mutes them; the client's lines are unchanged", () => {
    const html = render(analysisOf("Neha: I want a store.\nYou: Payments?"));
    // The freelancer's line: its own muted block, labelled "You", never coloured.
    expect(html).toMatch(/<p data-own="true" class="text-muted"><span[^>]*title="Your own line: context only, never a requirement">You:<\/span><span data-sentence="S2">/);
    expect(html).not.toMatch(/data-own="true"[^>]*>(?:(?!<\/p>).)*data-span-item/);
    expect(html).toMatch(/<p class="text-ink"><span data-sentence="S1">/);
  });

  it("a plain message shows no \"You\" label", () => {
    expect(render(analysisOf("We need a website for our bakery."))).not.toContain("Your own line");
  });
});
