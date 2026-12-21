import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ExampleBanner } from "@/components/ExampleBanner";
import { InputScreen } from "@/components/InputScreen";
import { ReviewScreen } from "@/components/ReviewScreen";
import { analyzeText } from "@/lib/api-client";
import { buildBrief } from "@/lib/brief";
import { buildBriefDoc, EMPTY_EDITS } from "@/lib/brief-doc";
import { EXAMPLE_ID } from "@/lib/briefs";
import { reasonLabels } from "@/lib/copy";
import type { DraftStorage } from "@/lib/draft";
import { EXAMPLE_REQUEST } from "@/lib/example";
import {
  dismissExampleBanner,
  EXAMPLE_BANNER_TEXT,
  EXAMPLE_OPEN_DELAY_MS,
  OPENING_EXAMPLE_TEXT,
  showExampleBanner,
  startExample,
} from "@/lib/example-intro";
import { splitSentences } from "@/lib/sentences";
import { tourSteps } from "@/lib/tour";
import type { AnalyzeResponse } from "@/lib/types";

const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

function memoryStorage(): DraftStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const throwing: DraftStorage = {
  getItem: () => {
    throw new Error("SecurityError");
  },
  setItem: () => {
    throw new Error("QuotaExceededError");
  },
  removeItem: () => {},
};

describe("example banner (Review tab, example brief only)", () => {
  it("shows only on the example brief", () => {
    const storage = memoryStorage();
    expect(showExampleBanner(storage, EXAMPLE_ID)).toBe(true);
    expect(showExampleBanner(storage, "b-123")).toBe(false);
    expect(showExampleBanner(storage, null)).toBe(false);
  });

  it("dismissal persists for that brief (a fresh read of the same storage keeps it hidden)", () => {
    const storage = memoryStorage();
    dismissExampleBanner(storage, EXAMPLE_ID);
    expect(showExampleBanner(storage, EXAMPLE_ID)).toBe(false);
    expect([...storage.data.keys()]).toEqual([
      `briefready:example-banner-dismissed:${EXAMPLE_ID}`,
    ]);
  });

  it("blocked storage never throws: the banner shows, and dismissing is a no-op", () => {
    expect(showExampleBanner(throwing, EXAMPLE_ID)).toBe(true);
    expect(() => dismissExampleBanner(throwing, EXAMPLE_ID)).not.toThrow();
    expect(showExampleBanner(null, EXAMPLE_ID)).toBe(true);
  });

  it('renders the text, "Try your own →" to /?new, and a dismiss button', () => {
    const html = renderToStaticMarkup(
      createElement(ExampleBanner, { onDismiss: () => {} }),
    );
    expect(textOf(html)).toContain(EXAMPLE_BANNER_TEXT);
    expect(EXAMPLE_BANNER_TEXT).toBe(
      "Example: a bakery owner's WhatsApp message. Their exact words are in 01 / Client's message; every item below cites them.",
    );
    expect(html).toMatch(/<a [^>]*href="\/\?new"[^>]*>Try your own/);
    expect(html).toContain("Dismiss");
  });
});

describe('the heading is "01 / Client\'s message"', () => {
  it('the tour\'s step on that panel uses the same name and never the old "Source" heading', () => {
    const steps = tourSteps({ isExample: true });
    expect(steps.find((s) => s.anchor === "source")?.title).toBe(
      "The client’s message",
    );
    for (const s of steps)
      expect(`${s.title} ${s.description}`).not.toMatch(
        /01 \/ Source|Source ·/,
      );
  });
});

describe('"Try an example" shows the example text first', () => {
  it('fills the box, shows "Opening the example…" for ~600 ms, then opens the brief with zero network calls', async () => {
    const calls: string[] = [];
    const fetcher = vi.fn<typeof fetch>();
    const opened: AnalyzeResponse[] = [];
    await startExample(EXAMPLE_REQUEST, {
      setText: (t) => calls.push(`text:${t === EXAMPLE_REQUEST}`),
      setOpening: (o) => calls.push(`opening:${o}`),
      wait: async (ms) => void calls.push(`wait:${ms}`),
      analyze: async (t) => {
        calls.push("analyze");
        opened.push(await analyzeText(t, fetcher));
      },
    });
    expect(calls).toEqual([
      "text:true",
      "opening:true",
      `wait:${EXAMPLE_OPEN_DELAY_MS}`,
      "analyze",
      "opening:false",
    ]);
    expect(EXAMPLE_OPEN_DELAY_MS).toBe(600);
    expect(fetcher).not.toHaveBeenCalled();
    expect(opened[0].meta.precomputed).toBe(true);
  });

  it("while opening, the landing page shows the example text in the box and the status line; buttons wait", () => {
    const html = renderToStaticMarkup(
      createElement(InputScreen, {
        text: EXAMPLE_REQUEST,
        onTextChange: () => {},
        onExample: () => {},
        onAnalyze: () => {},
        loading: false,
        openingExample: true,
        error: null,
      }),
    );
    expect(textOf(html)).toContain(OPENING_EXAMPLE_TEXT);
    expect(textOf(html)).toContain(textOf(EXAMPLE_REQUEST).trim().slice(0, 40));
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Try an example/);
    const idle = renderToStaticMarkup(
      createElement(InputScreen, {
        text: "",
        onTextChange: () => {},
        onExample: () => {},
        onAnalyze: () => {},
        loading: false,
        error: null,
      }),
    );
    expect(textOf(idle)).not.toContain(OPENING_EXAMPLE_TEXT);
  });
});

describe("Deferred / Awaiting-client items show a single reason", () => {
  const TEXT =
    "We need a website for our bakery. Budget abhi final nahi hai. I'll confirm after discussing with my partner. A blog can come later.";
  const build = () => {
    const sentences = splitSentences(TEXT);
    const brief = buildBrief(
      TEXT,
      sentences,
      {
        candidates: [
          {
            label: "Bakery website",
            decision: "project",
            modality: "required",
            sentenceId: "S1",
            quote: "We need a website for our bakery",
          },
          {
            label: "Budget confirmation",
            decision: "other",
            modality: "tentative",
            sentenceId: "S3",
            quote: "I'll confirm after discussing with my partner",
          },
          {
            label: "Blog",
            decision: "blog",
            modality: "tentative",
            sentenceId: "S4",
            quote: "A blog can come later",
          },
        ],
        vagueTerms: [],
      },
      new Date(2026, 11, 20),
    );
    const result: AnalyzeResponse = {
      ...brief,
      sentences,
      meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "done" },
    };
    return { brief, result };
  };

  it("the data keeps every reason; only the shown labels collapse to the parked one", () => {
    const { brief } = build();
    const budget = brief.items.find((i) => i.label === "Budget confirmation")!;
    expect(budget.reasons).toContain(
      "model marked tentative, no supporting wording",
    );
    expect(reasonLabels(budget.reasons)).toEqual([
      "Client will confirm ('I'll confirm')",
    ]);
    const blog = brief.items.find((i) => i.label === "Blog")!;
    expect(reasonLabels(blog.reasons)).toEqual([
      "Deferred by client ('can come later')",
    ]);
    // Anything else still lists all its reasons.
    expect(
      reasonLabels([
        "model marked tentative, no supporting wording",
        'vague: "modern"',
      ]),
    ).toHaveLength(2);
  });

  it('the Review card for "Budget confirmation" shows only "Client will confirm"', () => {
    const { result } = build();
    const text = textOf(
      renderToStaticMarkup(
        createElement(ReviewScreen, {
          result,
          doc: buildBriefDoc(result, EMPTY_EDITS),
          dispatch: () => {},
        }),
      ),
    );
    expect(text).toContain("Budget confirmation");
    expect(text).toContain("Client will confirm ('I'll confirm')");
    expect(text).toContain("Deferred by client ('can come later')");
    expect(text).not.toContain("Unclear whether the client wants this");
  });
});
