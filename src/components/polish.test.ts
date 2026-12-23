import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HERO_PRIVACY, InputScreen } from "@/components/InputScreen";
import { ReviewScreen } from "@/components/ReviewScreen";
import { buildBriefDoc, EMPTY_EDITS } from "@/lib/brief-doc";
import { EXAMPLE_REQUEST } from "@/lib/example";
import { precomputedAnalysis } from "@/lib/example-precomputed";
import { SCREENSHOT_PRIVACY } from "@/lib/screenshot-limits";

const landing = (props: Partial<Parameters<typeof InputScreen>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(InputScreen, { text: "", onTextChange: () => {}, onExample: () => {}, onAnalyze: () => {}, loading: false, error: null, ...props }),
  );

describe("hero privacy note", () => {
  it("is one line linking to #privacy; the full facts stay in the Privacy section", () => {
    const html = landing({ onImportScreenshot: () => {} });
    const note = html.match(/<p id="request-privacy" data-privacy-note[^>]*>[\s\S]*?<\/p>/)![0];
    expect(HERO_PRIVACY).toBe("Sent to Google Gemini (free tier) for analysis. Don’t paste confidential details.");
    expect(note).toContain(HERO_PRIVACY);
    expect(note).toMatch(/<a href="#privacy"[^>]*>Privacy <span aria-hidden="true">→<\/span><\/a>/);
    // The screenshot sentence still describes the file input, for screen readers only.
    expect(note).toContain(`<span id="screenshot-privacy" class="sr-only"> ${SCREENSHOT_PRIVACY}</span>`);
    expect(html).toMatch(/aria-describedby="screenshot-privacy"/);
    // Nothing else visible in the note: the long Google wording lives in #privacy.
    expect(note).not.toContain("improve its products");
    const privacy = html.slice(html.indexOf('id="privacy"'));
    expect(privacy).toContain("improve its products");
  });
});

describe("closing call to action", () => {
  it("comes after the FAQ: 'Try an example', disabled while loading like the hero's", () => {
    const html = landing();
    const cta = html.indexOf("data-closing-cta");
    expect(cta).toBeGreaterThan(html.indexOf('id="faq"'));
    expect(html.slice(cta)).toMatch(/<button type="button"[^>]*>Try an example <span aria-hidden="true">→<\/span><\/button>/);
    const loading = landing({ loading: true });
    expect(loading.slice(loading.indexOf("data-closing-cta"))).toMatch(/<button type="button"[^>]*disabled=""[^>]*>Try an example/);
  });
});

describe("client questions", () => {
  it("a question with no client sentence has no source button ('Show' is gone); one with a sentence keeps its S-number", () => {
    const a = precomputedAnalysis(EXAMPLE_REQUEST)!;
    const doc = buildBriefDoc(a, EMPTY_EDITS);
    const html = renderToStaticMarkup(createElement(ReviewScreen, { result: a, doc, dispatch: () => {} }));
    expect(html).not.toMatch(/>Show<\/button>/);
    const section = html.slice(html.indexOf('id="client-questions"'));
    const sourced = a.questions.filter((q) => q.sentenceId || q.itemIds.some((id) => a.items.find((i) => i.id === id)));
    const unsourced = a.questions.filter((q) => !sourced.includes(q));
    expect(sourced.length).toBeGreaterThan(0);
    expect(unsourced.length).toBeGreaterThan(0);
    for (const q of unsourced) expect(section).not.toContain(`for question “${q.text.replace(/"/g, "&quot;")}”`);
    for (const q of sourced) expect(section).toContain(`for question “${q.text.replace(/"/g, "&quot;")}”`);
  });
});
