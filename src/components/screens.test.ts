import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BriefScreen, type BriefScreenProps } from "@/components/BriefScreen";
import { briefMarkdown } from "@/lib/brief-document";
import { guidedSteps } from "@/lib/guided-tour";
import { CONFIRMED_MEANS, ReviewScreen, scoreTip } from "@/components/ReviewScreen";
import { ReplyScreen, type ReplyProps } from "@/components/ReplyScreen";
import { StepBar } from "@/components/StepBar";
import { InputScreen, PREVIEW_QUESTIONS, PREVIEW_ROWS } from "@/components/InputScreen";
import { BriefsDashboard, DELETE_CONFIRM, STORAGE_NOTE } from "@/components/MyBriefs";
import { createBrief, EMPTY_STORE, EXAMPLE_ID, EXAMPLE_TITLE, headerTitle } from "@/lib/briefs";
import { precomputedAnalysis } from "@/lib/example-precomputed";
import { AppHeader } from "@/components/AppHeader";
import { EXAMPLE_REQUEST, isExampleRequest, SAMPLE_REPLY } from "@/lib/example";
import { buildBrief } from "@/lib/brief";
import { applyEdit, buildBriefDoc, clientMessage, EMPTY_EDITS, projectName, type BriefDoc, type BriefEdits } from "@/lib/brief-doc";
import { addMatchResult, applyReplyAction, EMPTY_REPLIES, matchContext, withReplies, type ReplyState } from "@/lib/reply";
import { matchReply } from "@/lib/reply-match";
import { DECISIONS, type Candidate } from "@/lib/schema";
import { splitSentences } from "@/lib/sentences";
import { STEP_VIEW } from "@/lib/steps";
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
/** The Brief tab's props for a brief state; Copy brief is `briefMarkdown` of the same state. */
const briefProps = (result: AnalyzeResponse, doc: BriefDoc, extra: Partial<BriefScreenProps> = {}): BriefScreenProps => ({
  result,
  doc,
  edits: EMPTY_EDITS,
  dispatch: () => {},
  title: projectName(doc),
  date: new Date(2026, 11, 21),
  replies: EMPTY_REPLIES,
  ...extra,
});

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
  // A lowercase decision id in a title position ("Settled · payment"); the summary's
  // "Later: blog." and "Not included: blog." are plain sentences, not titles.
  new RegExp(`(?<!Later|Not included)(?:·|:) (?:${DECISIONS.join("|")})\\b(?! [a-z])`),
];

/** No element whose whole text is a decision id, such as a card title "payment". */
const BARE_ID = new RegExp(`>\\s*(?:${DECISIONS.join("|")})\\s*<`);

/** The Review tab, then the Client reply tab when reply props are given: the page across both tabs. */
function renderBoth({ reply, ...props }: Parameters<typeof ReviewScreen>[0] & { reply?: ReplyProps }) {
  return (
    renderToStaticMarkup(createElement(ReviewScreen, { ...props, replySentences: reply?.replies.sentences ?? [] })) +
    (reply ? renderToStaticMarkup(createElement(ReplyScreen, { result: props.result, reply })) : "")
  );
}

function renderReview(edits: BriefEdits = EMPTY_EDITS, reviewStatus?: AnalyzeResponse["meta"]["reviewStatus"]) {
  const result = analysis(reviewStatus);
  const doc = buildBriefDoc(result, edits);
  return textOf(renderToStaticMarkup(createElement(ReviewScreen, { result, doc, dispatch: () => {} })));
}

describe("review screen", () => {
  it("renders every trace group in plain English", () => {
    const text = renderReview();
    for (const heading of ["Confirmed", "Unclear", "Missing", "Out of scope", "Not needed yet", "Corrected by the client", "Sentences with no requirement", "Rejected (1)"]) {
      expect(text).toContain(heading);
    }
    // "Maybe a blog later": listed under Unclear with why nothing is asked.
    expect(text).toContain("Deferred by client ('later')");
    expect(text).toContain("Vague: “modern”");
    expect(text).toContain("01 / Client's message");
    expect(text).not.toContain("01 / Source");
    expect(text).toContain("03 / Client questions");
    expect(text).toMatch(/Copy client message \(\d\)/);
    expect(text).toContain("AI review: done");
    for (const re of INTERNAL) expect(text).not.toMatch(re);
  });

  it("plain-language labels: the legend under the title, Addressed and Settled with worked examples", () => {
    const result = analysis();
    const text = renderReview();
    expect(text).toContain(
      "01 / Client's message Confirmed · said clearly i Unclear · vague or hedged Missing · needed, never mentioned Out of scope · ruled out",
    );
    expect(text).toContain("Addressed decisions the client mentioned");
    expect(text).toContain("Settled decisions clear enough to build");
    const html = renderToStaticMarkup(createElement(ReviewScreen, { result, doc: buildBriefDoc(result, EMPTY_EDITS), dispatch: () => {} }));
    expect(html).toContain('aria-label="About Addressed"');
    expect(html).toContain('aria-label="About Settled"');
    expect(scoreTip("addressed", { num: 6, den: 11 })).toContain("6 of 11: the client mentioned 6 of the 11 decisions a site like this needs.");
    expect(scoreTip("settled", { num: 4, den: 11 })).toContain("4 of 11: 4 of the 11 decisions are settled.");
    // Said once, as the Confirmed legend's tooltip; the legend's own words aren't repeated elsewhere.
    expect(CONFIRMED_MEANS).toBe("Confirmed means stated in the client’s message and passed the evidence checks. It is not yet signed off by the client.");
    expect(html).toMatch(/said clearly<span[^>]*><button[^>]*aria-label="About Confirmed"/);
    expect(text).not.toContain("Confirmed means");
    expect(text).not.toContain("needed for this project, never mentioned");
    expect(text).not.toContain("No client sentence");
  });

  it("no old label remains on either screen or in the copied brief", () => {
    const result = analysis();
    const doc = buildBriefDoc(result, EMPTY_EDITS);
    const shown = [
      renderReview(),
      textOf(renderToStaticMarkup(createElement(BriefScreen, briefProps(result, doc)))),
      briefMarkdown(result, doc),
    ].join("\n");
    for (const old of ["Requirement trace", "Coverage", "Resolution", "Dormant", "Not used in the brief", "decisions fully settled", "decisions the client addressed"]) {
      expect(shown).not.toContain(old);
    }
  });

  it("the timing line says cached for a result served from the server cache", () => {
    const result = { ...analysis(), meta: { ...analysis().meta, cached: true } };
    const text = textOf(renderToStaticMarkup(createElement(ReviewScreen, { result, doc: buildBriefDoc(result, EMPTY_EDITS), dispatch: () => {} })));
    expect(text).toContain("Model: test-model · 3000 ms · cached · AI review: done (800 ms)");
  });

  it("the model/timing line is the Review tab's footer: small, muted, last, said once", () => {
    const result = analysis();
    const html = renderToStaticMarkup(createElement(ReviewScreen, { result, doc: buildBriefDoc(result, EMPTY_EDITS), dispatch: () => {} }));
    expect(html).toMatch(/<footer class="[^"]*text-\[11px\] text-muted">Model: test-model/);
    expect(html.match(/Model: /g)).toHaveLength(1);
    expect(html.slice(html.indexOf("</footer>")).replace(/<\/(div|section)>/g, "")).toBe("</footer>");
  });

  it("the timing line shows retries only when there were any", () => {
    expect(renderReview()).toContain("Model: test-model · 3000 ms · AI review: done (800 ms)");
    const result = { ...analysis(), meta: { ...analysis().meta, retries: 1, reviewRetries: 1 } };
    const text = textOf(renderToStaticMarkup(createElement(ReviewScreen, { result, doc: buildBriefDoc(result, EMPTY_EDITS), dispatch: () => {} })));
    expect(text).toContain("Model: test-model · 3000 ms (1 retry) · AI review: done (800 ms, 1 retry)");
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

describe("example flow", () => {
  const reviewWith = (sampleReply?: string) => {
    const result = analysis();
    return renderBoth({
      result, doc: buildBriefDoc(result, EMPTY_EDITS), dispatch: () => {},
      reply: { replies: EMPTY_REPLIES, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {}, sampleReply },
    });
  };

  it("the landing page keeps Try an example, with the one-line promise under it", () => {
    const html = renderToStaticMarkup(createElement(InputScreen, {
      text: "", onTextChange: () => {}, onExample: () => {}, onAnalyze: () => {}, loading: false, error: null,
    }));
    const text = textOf(html);
    expect(text).toContain("Try an example");
    expect(text.indexOf("See a real client message turned into a brief in about 3 seconds.")).toBeGreaterThan(text.indexOf("Try an example"));
  });

  it("the landing page shows one static, decorative brief preview: four rows, the question count, the trust line; steps below it", () => {
    const html = renderToStaticMarkup(createElement(InputScreen, {
      text: "", onTextChange: () => {}, onExample: () => {}, onAnalyze: () => {}, loading: false, error: null,
    }));
    const previews = html.match(/<figure[^>]*data-brief-preview[^>]*>[\s\S]*?<\/figure>/g) ?? [];
    expect(previews).toHaveLength(1);
    const p = previews[0] ?? "";
    expect(p).toMatch(/^<figure[^>]*aria-hidden="true"/);
    expect(p).not.toMatch(/<(button|a|input|textarea)\b|tabindex/i);
    expect(textOf(p)).toMatch(
      /Confirmed\s+“…order cakes online for pickup”\s+S2\s+Unclear\s+Launch date · Vague: “ASAP”\s+S1\s+Later\s+Blog · “Maybe a blog later”\s+S3\s+Out of scope\s+Online payments\s+S4\s+Every evidence-backed item cites the client’s exact words\.\s+7 questions drafted for the client/,
    );
    const text = textOf(html);
    // DOM order is the phone order: headline, request box, preview; the steps come after (below the fold).
    expect(text.indexOf("Paste the client’s message.")).toBeLessThan(text.indexOf("Analyze request"));
    expect(text.indexOf("Analyze request")).toBeLessThan(text.indexOf("Preview · the bakery example"));
    expect(text.indexOf("Statuses come from code, not the AI. Nothing changes until you accept.")).toBeGreaterThan(text.indexOf("7 questions drafted"));
    expect(text.indexOf("How it works in 30 seconds")).toBeGreaterThan(text.indexOf("Statuses come from code"));
    // Each row's pill fades in after its quote (CSS only, delays inline); the highlighted message fades in too.
    expect(p.match(/class="preview-in/g)).toHaveLength(PREVIEW_ROWS.length * 3 + 2);
  });

  it("the preview's quotes are the example's exact words, in the sentence they cite", () => {
    const sentences = splitSentences(EXAMPLE_REQUEST);
    for (const row of PREVIEW_ROWS) {
      expect(sentences.find((s) => s.id === row.sentenceId)?.text, row.status).toContain(row.quote);
    }
  });

  it("the preview matches the precomputed example: each row's status and sentence, and its question count", () => {
    const example = precomputedAnalysis(EXAMPLE_REQUEST)!;
    const status: Record<string, (i: (typeof example.items)[number]) => boolean> = {
      Confirmed: (i) => i.status === "Confirmed",
      Unclear: (i) => i.status === "Unclear",
      Later: (i) => i.status === "Unclear" && i.reasons.some((r) => r.startsWith("deferred")),
      "Out of scope": (i) => i.status === "OutOfScope",
    };
    for (const row of PREVIEW_ROWS) {
      const item = example.items.find((i) => i.sentenceId === row.sentenceId && i.quote.includes(row.quote) && status[row.status](i));
      expect(item, `${row.status} ${row.sentenceId}`).toBeDefined();
    }
    expect(PREVIEW_QUESTIONS).toBe(example.questions.length);
  });

  it("the proof strip: four stats under the fold; the attack test and live results link to their docs on GitHub", () => {
    const html = renderToStaticMarkup(createElement(InputScreen, {
      text: "", onTextChange: () => {}, onExample: () => {}, onAnalyze: () => {}, loading: false, error: null,
    }));
    const strip = html.match(/<ul[^>]*data-proof[^>]*>[\s\S]*?<\/ul>/)?.[0] ?? "";
    expect(textOf(strip)).toMatch(/\d+\+ automated tests .* 3\/3 prompt-injection attacks held .* 0 invented confirmations in 9 live scenarios .* ₹0 evaluation cost All tests above ran on Gemini’s free tier\./);
    const links = [...strip.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[2], m[1]]);
    expect(links).toEqual([
      ["3/3 prompt-injection attacks held", "https://github.com/Palak8825/Brief-Ready/blob/main/docs/security-test.md"],
      ["0 invented confirmations in 9 live scenarios", "https://github.com/Palak8825/Brief-Ready/blob/main/docs/live-results.md"],
    ]);
    // The linked docs exist in this repo.
    for (const [, href] of links) expect(readFileSync(join(process.cwd(), "docs", href.split("/docs/")[1]), "utf8").length).toBeGreaterThan(0);
    expect(html.indexOf("data-proof")).toBeGreaterThan(html.indexOf("Every claim has a source"));
  });

  it("the request box offers 'Import from screenshot' (PNG/JPG), says the image goes to Gemini and isn't stored, and shows the check-it note", () => {
    const html = renderToStaticMarkup(createElement(InputScreen, {
      text: "Priya: Hi", onTextChange: () => {}, onExample: () => {}, onAnalyze: () => {}, loading: false, error: null,
      onImportScreenshot: () => {}, importNote: "Text read from your screenshot. Check it before analysing.",
    }));
    expect(html).toMatch(/<label[^>]*>Import from screenshot<input type="file" accept="image\/png,image\/jpeg"/);
    const text = textOf(html);
    expect(text).toContain("Text read from your screenshot. Check it before analysing.");
    expect(text).toContain("The image is sent to Google Gemini (free tier) to read the text, and is not stored.");
  });

  it("the landing page's 'How it works' is the example run, in order: request, result, questions, reply, the change, the brief", () => {
    const text = textOf(renderToStaticMarkup(createElement(InputScreen, {
      text: "", onTextChange: () => {}, onExample: () => {}, onAnalyze: () => {}, loading: false, error: null,
    })));
    expect(text).toMatch(/How it works in 30 seconds Client · sends the request\. .* BriefReady · sorts .* You · send .* Client · replies\. .* BriefReady · flags: this changes a decision .* Brief ready · .* Example run on the built-in bakery request\./);
  });

  it("'Try a sample reply' shows only for the exact example request", () => {
    expect(isExampleRequest(EXAMPLE_REQUEST)).toBe(true);
    for (const other of [EXAMPLE_REQUEST + " ", EXAMPLE_REQUEST.replace("ASAP", "soon"), EXAMPLE_REQUEST.toLowerCase(), "We need a website for our gym."]) {
      expect(isExampleRequest(other)).toBe(false);
    }
    expect(textOf(reviewWith(isExampleRequest(EXAMPLE_REQUEST) ? SAMPLE_REPLY : undefined))).toContain("Try a sample reply");
    expect(textOf(reviewWith(isExampleRequest("We need a website for our gym.") ? SAMPLE_REPLY : undefined))).not.toContain("Try a sample reply");
  });

  it("the sample reply is the fixed text from the brief for this milestone", () => {
    expect(SAMPLE_REPLY).toBe(
      "We'd like it live by 15 January. Orders can come on WhatsApp, my sister handles them. Pages: home, menu, contact. Something modern I guess. Actually we do want online payments after all. Yes, cash at the counter is right. Our cat is called Biscuit.",
    );
  });
});

describe("guided tour", () => {
  it("every Client reply step's anchor is on the page: the sample and Match buttons (example), the paste box, both tab buttons", () => {
    const result = analysis();
    const reply = (sampleReply?: string) =>
      renderToStaticMarkup(createElement(ReplyScreen, { result, reply: { replies: EMPTY_REPLIES, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {}, sampleReply } }));
    const example = reply(SAMPLE_REPLY);
    for (const anchor of ["sample-reply", "match-reply", "reply-box"]) expect(example.match(new RegExp(`data-tour="${anchor}"`, "g")), anchor).toHaveLength(1);
    expect(example).toMatch(/<button[^>]*data-tour="sample-reply"[^>]*>Try a sample reply<\/button>/);
    // Not the example: no sample button, so the tour explains the paste box instead.
    expect(reply()).not.toContain('data-tour="sample-reply"');
    const header = renderToStaticMarkup(createElement(AppHeader, { project: "Bakery", view: "review", onView: () => {}, onNewRequest: () => {} }));
    expect(header).toContain('data-tour="tab-reply"');
    expect(header).toContain('data-tour="tab-brief"');
  });

  it("the landing page has no tour: no chip and no offer", () => {
    const html = renderToStaticMarkup(createElement(InputScreen, { text: "", onTextChange: () => {}, onExample: () => {}, onAnalyze: () => {}, loading: false, error: null }));
    expect(html).not.toContain("data-tour-chip");
    expect(textOf(html)).not.toMatch(/take (?:the|a) (?:quick|30-second) tour/i);
  });

  it("the project title gets room: at least 14 characters with an ellipsis and the full name on hover, hidden below 768px; 'How it works' is icon-only below 1280px but keeps its name", () => {
    const html = renderToStaticMarkup(createElement(AppHeader, { project: "Website for our bakery with online cake orders", view: "review", onView: () => {}, onNewRequest: () => {}, onHowItWorks: () => {} }));
    const title = html.match(/<span data-project-title="true" title="([^"]*)" class="([^"]*)"/);
    expect(title?.[1]).toBe("Website for our bakery with online cake orders");
    for (const c of ["hidden", "md:block", "min-w-[14ch]", "flex-1", "truncate"]) expect(title?.[2].split(" "), c).toContain(c);
    expect(html).toMatch(/<button type="button" aria-label="How it works"[^>]*>[\s\S]*?<span class="hidden xl:inline">How it works<\/span>/);
  });

  it("the header has '? How it works' to replay the tour", () => {
    const header = (onHowItWorks?: () => void) =>
      textOf(renderToStaticMarkup(createElement(AppHeader, { project: "Bakery", view: "brief", onView: () => {}, onNewRequest: () => {}, onHowItWorks })));
    expect(header(() => {})).toContain("? How it works");
    expect(header()).not.toContain("How it works");
  });

  it("every Review step's anchor is on the Review screen (the whole first Confirmed card); the last is the Client reply tab", async () => {
    const result = analysis();
    const html = renderToStaticMarkup(createElement(ReviewScreen, { result, doc: buildBriefDoc(result, EMPTY_EDITS), dispatch: () => {} }));
    expect(renderToStaticMarkup(createElement(AppHeader, { project: "Bakery", view: "review", onView: () => {}, onNewRequest: () => {} }))).toContain('data-tour="tab-reply"');
    for (const anchor of ["source", "confirmed-row", "legend", "scores", "questions"]) {
      expect(html.match(new RegExp(`data-tour="${anchor}"`, "g")), anchor).toHaveLength(1);
    }
    // The highlighted card holds the label, the quote and its S2 chip.
    const card = html.slice(html.indexOf('data-tour="confirmed-row"'));
    expect(textOf(card.slice(0, card.indexOf("</li>")))).toMatch(/Online cake ordering for pickup.*“Customers should be able to order cakes online for pickup”.*S2/);
    // The questions step covers Copy client message.
    const questions = html.slice(html.indexOf('data-tour="questions"'), html.indexOf("</section>", html.indexOf('data-tour="questions"')));
    expect(textOf(questions)).toContain("Copy client message");
  });

  it("hint anchors: the Accept button after a match, the Brief tab's header line", async () => {
    const result = analysis();
    const doc = buildBriefDoc(result, EMPTY_EDITS);
    expect(renderToStaticMarkup(createElement(BriefScreen, briefProps(result, doc)))).toContain('data-tour="brief"');
  });

  it("export: Copy brief, Download PDF and Download .md at the top, with the hint and toast; print shows the document alone", () => {
    const result = analysis();
    const html = renderToStaticMarkup(createElement(BriefScreen, briefProps(result, buildBriefDoc(result, EMPTY_EDITS), { onMatchReply: () => {} })));
    expect(textOf(html)).toMatch(/^\s*Copy brief Download PDF Download \.md Paste into email, Google Docs or Notion\./);
    expect(html.indexOf("Download .md")).toBeLessThan(html.indexOf("<article"));
    // The toast's live region is in the page, empty until the copy.
    expect(html).toMatch(/<p aria-live="polite" data-toast="true" class="fixed [^"]*print:hidden"><\/p>/);
    // Print: the article alone; no side panels. The toolbar is hidden; inside the document, buttons and
    // inputs go by CSS, and a tick box prints as ☐/☑.
    expect(html).toMatch(/<article data-print-brief="true" data-tour="brief" class="[^"]*print:border-0/);
    expect(html).not.toContain("<aside");
    expect(html).toMatch(/<div data-tour="brief-send" class="[^"]*print:hidden/);
    expect(html).toContain('<span aria-hidden="true" class="hidden print:inline">☐</span>');
    const header = textOf(renderToStaticMarkup(createElement(AppHeader, { project: "Bakery", view: "brief", onView: () => {}, onNewRequest: () => {} })));
    expect(header).toContain("New request");
    expect(renderToStaticMarkup(createElement(AppHeader, { project: "Bakery", view: "brief", onView: () => {}, onNewRequest: () => {} }))).toMatch(/^<header class="[^"]*print:hidden/);
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    expect(css).toMatch(/@media print \{[\s\S]*\[data-print-brief\] :is\(button, form, input, textarea, \[data-row-actions\]\)[\s\S]*display: none !important/);
  });

  it("every Brief tour step's highlighted element is on the Brief screen, once, and is the section it describes", () => {
    const result = analysis();
    const html = renderToStaticMarkup(createElement(BriefScreen, briefProps(result, buildBriefDoc(result, EMPTY_EDITS))));
    const anchors = guidedSteps({ sampleAvailable: true, hasReply: false, isExample: true }).filter((s) => s.tab === "brief").map((s) => s.anchor);
    expect(anchors).toEqual(["brief-summary", "brief-decisions", "brief-deliverables", "brief-questions", "brief-send"]);
    for (const anchor of anchors) {
      expect(html.match(new RegExp(`data-tour="${anchor}"`, "g")), anchor).toHaveLength(1);
    }
    const section = (anchor: string) => textOf(html.slice(html.indexOf(`data-tour="${anchor}"`)));
    expect(section("brief-summary")).toMatch(/^[^<]*Summary/);
    expect(section("brief-decisions")).toMatch(/^[^<]*Key decisions/);
    expect(section("brief-deliverables")).toMatch(/^[^<]*Deliverables/);
    expect(section("brief-questions")).toMatch(/^[^<]*Questions for the client .*Copy client message Your notes/);
    expect(section("brief-send")).toMatch(/^[^<]*Copy brief Download PDF Download \.md/);
  });
});

describe("step bar", () => {
  const bar = (active: 1 | 2 | 3 | 4) => renderToStaticMarkup(createElement(StepBar, { active, onStep: () => {} }));
  const stateOf = (html: string, step: number) => html.match(new RegExp(`data-step="${step}" data-state="(\\w+)"`))?.[1];

  it.each([
    [1, ["active", "next", "next", "next"], "Check each item against the client’s words: click S1, S2… to see them."],
    [2, ["done", "active", "next", "next"], "Tick the questions you want, then copy the message."],
    [3, ["done", "done", "active", "next"], "On the Client reply tab, paste the client’s answer, then accept or reject each proposed update."],
    [4, ["done", "done", "done", "active"], "Open the Brief tab to copy the final brief, or keep editing."],
  ] as const)("step %i active: earlier steps done, its hint shown", (active, states, hint) => {
    const html = bar(active);
    expect([1, 2, 3, 4].map((s) => stateOf(html, s))).toEqual(states);
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toContain(`data-step="${active}" data-state="active" aria-current="step"`);
    expect(textOf(html)).toContain(hint);
  });

  it("names all four steps; on phones only numbers and the active label show", () => {
    const html = bar(2);
    const text = textOf(html);
    for (const label of ["Review what the client said", "Send questions", "Paste their reply", "Copy the final brief"]) {
      expect(text).toContain(label);
    }
    // Labels beside the dots are hidden below sm; the active label leads the hint there instead.
    expect(html.match(/class="hidden text-sm sm:inline/g)).toHaveLength(4);
    expect(html).toContain('<span class="font-semibold text-ink sm:hidden">Send questions: </span>');
    expect(textOf(html)).toContain("✓"); // step 1 done
  });

  it("leads every tab from the app shell, sticky from md up, never printed; the Review tab no longer holds it", () => {
    expect(bar(1)).toMatch(/aria-label="What happens next"[^>]*class="[^"]*md:sticky md:top-0[^"]*print:hidden/);
    expect(renderReview()).not.toContain("What happens next");
  });

  it("steps open tabs: 1–2 Review, 3 Client reply, 4 Brief", () => {
    expect(STEP_VIEW).toEqual({ 1: "review", 2: "review", 3: "reply", 4: "brief" });
  });
});

describe("three tabs", () => {
  const header = (view: "review" | "reply" | "brief", pendingReplies?: number) =>
    renderToStaticMarkup(createElement(AppHeader, { project: "Bakery", view, onView: () => {}, onNewRequest: () => {}, pendingReplies }));

  it("Review · Client reply · Brief, with the pending count on Client reply", () => {
    expect(textOf(header("review"))).toMatch(/Review Client reply Brief/);
    expect(textOf(header("reply", 2))).toMatch(/Review Client reply · 2 Brief/);
    expect(header("reply", 2)).toMatch(/aria-pressed="true" data-tour="tab-reply"/);
  });

  it("the Review tab is steps 1–2 only: summary, source, sorted list, questions; no reply box", () => {
    const html = renderReview();
    for (const s of ["02 / What the client said, sorted", "03 / Client questions"]) expect(html).toContain(s);
    expect(html).not.toContain("Paste the client’s reply here");
  });

  it("the Client reply tab: paste box and sample on top, proposals below, a compact Source panel beside them (toggle on phones)", async () => {
    const result = analysis();
    const reply = (replies: ReplyState): ReplyProps => ({ replies, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {}, sampleReply: SAMPLE_REPLY });
    const empty = renderToStaticMarkup(createElement(ReplyScreen, { result, reply: reply(EMPTY_REPLIES) }));
    expect(empty.indexOf('data-tour="reply-box"')).toBeLessThan(empty.indexOf("Try a sample reply"));
    expect(empty).toMatch(/class="grid grid-cols-1 gap-6 lg:grid-cols-/);
    expect(empty).toMatch(/<button[^>]*class="[^"]*lg:hidden"[^>]*aria-expanded="false"[^>]*>Show the client’s words \(S and R\)<\/button>/);
    expect(empty).toMatch(/id="reply-source" class="hidden lg:block"/);
    expect(textOf(empty)).toContain("Client's message · request and replies");
    expect(textOf(empty)).not.toContain("Source · request and replies");
    expect(empty).not.toContain('data-tour="source"');

    const call = async () => JSON.stringify({ matches: [{ questionId: result.questions.find((q) => q.decision === "launch_date")!.id, sentenceId: "R1", quote: "15 January works for us", answer: "15 January", label: "Launch on 15 January", modality: "required", status: "clear", contradicts: false, vagueTerms: [] }] });
    const matched = await matchReply("15 January works for us.", matchContext(result, () => undefined), call, "m", 1, new Date(2026, 11, 20));
    const state = addMatchResult(EMPTY_REPLIES, result, "15 January works for us.", matched);
    const html = renderToStaticMarkup(createElement(ReplyScreen, { result: withReplies(result, state), reply: reply(state) }));
    const at = (s: string) => html.indexOf(s);
    expect(at('id="reply"')).toBeLessThan(at("Proposed updates from reply 1"));
    expect(at("Proposed updates from reply 1")).toBeLessThan(at('id="reply-source"'));
    // R sentences are in the side panel, ready to highlight.
    expect(textOf(html.slice(at('id="reply-source"')))).toMatch(/Client reply R1 15 January works for us\./);
    // The Client reply tour's anchors: the proposals area and a card's Accept/Reject.
    expect(html).toMatch(/data-tour="reply-updates"/);
    expect(html).toMatch(/<div data-tour="decide"[^>]*><button[^>]*aria-label="Accept: [^"]*"[^>]*>Accept<\/button><button[^>]*>Reject<\/button>/);
  });
});

describe("brief screen", () => {
  function renderBrief(result: AnalyzeResponse, edits: BriefEdits = EMPTY_EDITS) {
    const doc = buildBriefDoc(result, edits);
    return { doc, text: textOf(renderToStaticMarkup(createElement(BriefScreen, briefProps(result, doc, { edits })))) };
  }

  it("renders one document: header, then the seven sections in order; Copy client message sits with the questions", () => {
    const { text } = renderBrief(analysis());
    expect(text).toMatch(/Project brief Website for bakery 21 Dec 2026 · \d+ of \d+ decisions settled · \d+ questions open/);
    const order = ["Summary", "Key decisions", "Deliverables", "Scope and pending items", "Questions for the client", "Your notes", "Original request"].map((s) => text.indexOf(` ${s} `));
    expect(order.every((at) => at > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(text.indexOf("Copy client message")).toBeGreaterThan(text.indexOf("Questions for the client"));
    expect(text.indexOf("Copy client message")).toBeLessThan(text.indexOf("Your notes"));
    expect(text).toMatch(/\+\d more open questions?, not included in this brief\./);
    // Scope always shows its three parts.
    for (const s of ["Out of scope", "Later / future phase", "Waiting on the client"]) expect(text).toContain(s);
    // The side panels are gone.
    for (const s of ["Client message · Ready to copy", "Saved in this browser", "Client replied?"]) expect(text).not.toContain(s);
    for (const re of INTERNAL) expect(text).not.toMatch(re);
  });

  it("shows one reason per open decision", () => {
    const { text } = renderBrief(analysis());
    expect(text).toContain("Vague: “modern”");
    // A missing decision shows "—" and its Missing chip, no reason.
    expect(text).not.toContain("Not mentioned");
    expect(text).toMatch(/Content owner — Edit Missing Domain and hosting — Edit Missing/);
    expect(text).not.toContain("Vague: “modern”; ");
  });

  it("marks your values 'Set by you', your lines 'Added by you', and lists hidden lines", () => {
    const result = analysis();
    const doc = buildBriefDoc(result, EMPTY_EDITS);
    let edits = applyEdit(EMPTY_EDITS, doc, { type: "setDecision", decision: "order_handling", text: "WhatsApp to the owner", original: null });
    const deliverable = doc.lines.find((l) => l.section === "deliverables")!;
    edits = applyEdit(edits, buildBriefDoc(result, edits), { type: "hideLine", id: deliverable.id });
    edits = applyEdit(edits, buildBriefDoc(result, edits), { type: "addLine", text: "Mobile-friendly layout" });
    const { text } = renderBrief(result, edits);
    expect(text).toMatch(/Order handling WhatsApp to the owner Edit · Reset Set by you the client said nothing about this/);
    expect(text).toContain("Hidden by you");
    expect(text).toMatch(/Mobile-friendly layout Edit Added by you/);
  });

  it("names an open 'other' decision after the item, on screen and in the copied brief", () => {
    const text = "We need a website for our yoga studio. Maybe a newsletter.";
    const sentences = splitSentences(text);
    const candidates: Candidate[] = [
      { label: "Yoga studio website", decision: "project", modality: "required", sentenceId: "S1", quote: "We need a website for our yoga studio" },
      { label: "Newsletter", decision: "other", modality: "tentative", sentenceId: "S2", quote: "Maybe a newsletter" },
    ];
    const brief = buildBrief(text, sentences, { candidates, vagueTerms: [] }, new Date(2026, 11, 20));
    const result: AnalyzeResponse = { ...brief, sentences, meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "disabled" } };
    const { doc, text: shown } = renderBrief(result);
    expect(shown).toContain("Newsletter");
    expect(shown).toContain('Tentative ("maybe")');
    for (const re of INTERNAL) expect(shown).not.toMatch(re);
    const copied = briefMarkdown(result, doc);
    expect(copied).toMatch(/^# Yoga studio website/);
    expect(copied).toContain("Newsletter");
    for (const re of INTERNAL) expect(copied).not.toMatch(re);
  });
});

describe("folded groups", () => {
  it("'Not needed yet', 'Sentences with no requirement' and 'Corrected by the client' are closed, with counts", () => {
    const result = analysis();
    const html = renderToStaticMarkup(createElement(ReviewScreen, { result, doc: buildBriefDoc(result, EMPTY_EDITS), dispatch: () => {} }));
    const dormant = result.checklist.filter((r) => r.state === "Dormant").length;
    const corrected = result.items.filter((i) => i.status === "Superseded").length;
    expect(dormant).toBeGreaterThan(0);
    expect(corrected).toBeGreaterThan(0);
    expect(result.notUsed.length).toBeGreaterThan(0);
    for (const title of [`Not needed yet (${dormant})`, `Corrected by the client (${corrected})`, `Sentences with no requirement (${result.notUsed.length})`]) {
      const at = html.indexOf(title);
      expect(at, title).toBeGreaterThan(-1);
      const open = html.lastIndexOf("<details", at);
      expect(html.slice(open, html.indexOf(">", open))).not.toContain("open");
    }
    // The entries are still there, ready to open: "Our cat is called Biscuit."
    expect(textOf(html)).toContain("Our cat is called Biscuit");
  });
});

describe("2E polish", () => {
  it("ends the Confirmed checks line with 'Fulfilment: pickup', not a bare mode", () => {
    const text = renderReview();
    expect(text).toContain("AI check: no doubts · Fulfilment: pickup");
    expect(text).not.toMatch(/no doubts · pickup/);
  });

  it("each Confirmed card folds its check line behind a closed 'Why?' toggle", () => {
    const result = analysis();
    const html = renderToStaticMarkup(createElement(ReviewScreen, { result, doc: buildBriefDoc(result, EMPTY_EDITS), dispatch: () => {} }));
    const confirmed = result.items.filter((i) => i.status === "Confirmed").length;
    const folds = [...html.matchAll(/<button type="button" aria-expanded="(\w+)"[^>]*>Why\?<\/button><p (hidden="")[^>]*>([^<]*)<\/p>/g)];
    // Every row's "Why?" starts closed; the Confirmed rows' hold the checks line (Out of scope rows hold their reasons).
    for (const [, expanded, hidden] of folds) {
      expect(expanded).toBe("false");
      expect(hidden).toBe('hidden=""');
    }
    expect(folds.filter(([, , , line]) => /^Exact quote found/.test(line))).toHaveLength(confirmed);
    // Never shown outside its toggle.
    expect(html.match(/Exact quote found/g)).toHaveLength(confirmed);
  });

  it("puts each question's Edit and Remove inline as 'Edit · Remove', both real buttons", () => {
    const result = analysis();
    const doc = buildBriefDoc(result, EMPTY_EDITS);
    const html = renderToStaticMarkup(createElement(ReviewScreen, { result, doc, dispatch: () => {} }));
    const groups = [...html.matchAll(/<span class="[^"]*" data-row-actions="[^"]*">(.*?)<\/span><\/span>/g)].map((m) => m[1]);
    const questionGroups = groups.filter((g) => g.includes("Remove question:"));
    expect(questionGroups).toHaveLength(doc.questions.length);
    for (const g of questionGroups) {
      expect(textOf(g).trim()).toBe("Edit · Remove");
      expect(g.match(/<button type="button"/g)).toHaveLength(2);
    }
  });
});

describe("client reply (2E)", () => {
  const BAKERY_TEXT =
    "We need a modern website for our bakery ASAP. Customers should be able to order cakes online for pickup. " +
    "Maybe a blog later. We don't want online payments, we'll take cash at the counter.";

  function bakery(): AnalyzeResponse {
    const sentences = splitSentences(BAKERY_TEXT);
    const candidates = CANDIDATES.slice(0, 5).map(([label, decision, modality, sentenceId, quote]) => ({ label, decision, modality, sentenceId, quote }));
    const brief = buildBrief(BAKERY_TEXT, sentences, { candidates, vagueTerms: [{ term: "modern", sentenceId: "S1" }, { term: "ASAP", sentenceId: "S1" }] }, new Date(2026, 11, 20));
    return { ...brief, sentences, meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "done" } };
  }

  async function matched(reply: string, matches: Record<string, unknown>[]) {
    const a = bakery();
    const q = (d: string) => (d.startsWith("D:") || d === "NEW" ? d : a.questions.find((x) => x.decision === d)!.id);
    const full = matches.map((m) => ({
      answer: String(m.quote), label: String(m.quote), modality: "required", status: "clear", contradicts: false, vagueTerms: [],
      ...m, questionId: q(String(m.questionId)),
    }));
    const call = async () => JSON.stringify({ matches: full });
    const result = await matchReply(reply, matchContext(a, () => undefined), call, "m", 1, new Date(2026, 11, 20));
    return { a, state: addMatchResult(EMPTY_REPLIES, a, reply, result) };
  }

  function review(a: AnalyzeResponse, state: ReplyState, open = false) {
    const effective = withReplies(a, state);
    const doc = buildBriefDoc(effective, EMPTY_EDITS);
    const reply = { replies: state, replyOpen: open, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {} };
    return textOf(renderBoth({ result: effective, doc, dispatch: () => {}, reply }));
  }

  it("'Not answered in this reply' lists only open client questions: no 'D:' or 'NEW' anywhere", async () => {
    const { a, state } = await matched("15 January works. Please add an Instagram link in the footer.", [
      { questionId: "launch_date", sentenceId: "R1", quote: "15 January works" },
      { questionId: "NEW", sentenceId: "R2", quote: "Please add an Instagram link in the footer", label: "Instagram link in the footer" },
    ]);
    // As the live server returned it before the request schema kept the dormant/NEW flags.
    const live = { ...state, last: { ...state.last!, unanswered: [...state.last!.unanswered, "D:delivery_area", "D:analytics", "NEW"] } };
    const text = review(a, live, true);
    expect(text).toContain("Not answered in this reply");
    expect(text).toContain("Which pages should the site have?");
    expect(text).not.toMatch(/\bD:|\bNEW\b/);
  });

  it("plain wording: a dormant decision reads 'New for the brief: …'; a later proposal never shows the AI-may-disagree note", async () => {
    const { a, state } = await matched("We'll deliver within 5 km. Let's add the blog after launch.", [
      { questionId: "D:delivery_area", sentenceId: "R1", quote: "We'll deliver within 5 km", label: "Delivery within 5 km" },
      { questionId: "D:blog", sentenceId: "R2", quote: "Let's add the blog after launch", contradicts: true },
    ]);
    expect(state.proposals.map((p) => p.kind ?? "answers")).toEqual(["answers", "later"]);
    const text = review(a, state, true);
    expect(text).toContain("New for the brief: Delivery area");
    expect(text).not.toContain("Not in the brief yet");
    expect(text).not.toContain("Question New for the brief");
    expect(text).not.toContain("AI check: this may disagree");
    expect(text).not.toContain("By part");
  });

  it("offers Match client reply and explains that nothing changes without approval", () => {
    const text = review(bakery(), EMPTY_REPLIES);
    expect(text).toContain("Match client reply");
    expect(text).toContain("Nothing changes in the brief until you accept each one.");
  });

  it("shows the reply box straight away: 3 rows, placeholder, then a disabled Match client reply button", () => {
    const html = renderBoth({
        result: bakery(), doc: buildBriefDoc(bakery(), EMPTY_EDITS), dispatch: () => {},
        reply: { replies: EMPTY_REPLIES, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {} },
      });
    const box = html.match(/<textarea[^>]*>/)?.[0] ?? "";
    expect(box).toContain('id="reply"');
    expect(box).toContain('rows="3"');
    expect(box).toContain('placeholder="Paste the client’s reply here…"');
    const button = html.match(/<button[^>]*>Match client reply/)?.[0] ?? "";
    expect(button).toContain("disabled");
    expect(html.indexOf("<textarea")).toBeLessThan(html.indexOf(button));
    expect(textOf(html)).toContain("0 / 4000");
    expect(textOf(html)).not.toContain("Cancel");
    // Only one way in: no separate button that reveals the box.
    expect(html.match(/Match client reply/g)).toHaveLength(1);
  });

  it("keeps the reply box after a reply was matched, above the proposed updates", async () => {
    const { a, state } = await matched("15 January works for us.", [{ questionId: "launch_date", sentenceId: "R1", quote: "15 January works for us", label: "Launch on 15 January" }]);
    const effective = withReplies(a, state);
    const html = renderBoth({
      result: effective, doc: buildBriefDoc(effective, EMPTY_EDITS), dispatch: () => {},
      reply: { replies: state, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {} },
    });
    expect(html).toContain('id="reply"');
    expect(html.indexOf('id="reply"')).toBeLessThan(html.indexOf("Proposed updates from reply 1"));
  });

  it("the first Accept button is the anchor for the one-time hint", async () => {
    const { a, state } = await matched("15 January works for us. Orders come by email to Anna.", [
      { questionId: "launch_date", sentenceId: "R1", quote: "15 January works for us" },
      { questionId: "order_handling", sentenceId: "R2", quote: "Orders come by email to Anna" },
    ]);
    const effective = withReplies(a, state);
    const html = renderBoth({
      result: effective, doc: buildBriefDoc(effective, EMPTY_EDITS), dispatch: () => {},
      reply: { replies: state, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {} },
    });
    expect(html.match(/data-tour="accept"/g)?.length).toBeGreaterThanOrEqual(1);
    expect(html).toMatch(/aria-label="Accept: [^"]*" data-tour="accept"/);
  });

  it("R10 + R11: one card listing both quotes, settled part and open part, no 'says no'", async () => {
    const reply = "We already bought sweetcrumbs.in, but I don't know anything about hosting. You can suggest what would be best.";
    const { a, state } = await matched(reply, [
      { questionId: "domain_hosting", sentenceId: "R1", quote: "We already bought sweetcrumbs.in, but I don't know anything about hosting", status: "partial" },
      { questionId: "domain_hosting", sentenceId: "R2", quote: "You can suggest what would be best", label: "Hosting setup" },
    ]);
    const text = review(a, state);
    expect(text.match(/DOMAIN AND HOSTING ·/g)).toHaveLength(1);
    expect(text).toContain("Domain: already bought (R1) · Hosting: recommendation requested (R1, R2)");
    expect(text).not.toContain("By part");
    for (const q of ["“We already bought sweetcrumbs.in”", "“I don't know anything about hosting”", "“You can suggest what would be best”"]) expect(text).toContain(q);
    expect(text).toContain("Domain: settled · Hosting: still to be confirmed");
    expect(text).toContain("Follow-up question: For hosting, I'd recommend ___. Shall I go ahead and set it up?");
    expect(text).not.toContain("Client's wording says no");
    expect(text).not.toContain("Hosting setup");
  });

  it("a reply that contradicts itself asks which answer to use, with no Accept", async () => {
    const { a, state } = await matched("Launch on 15 January. Actually launch on 20 January.", [
      { questionId: "launch_date", sentenceId: "R1", quote: "Launch on 15 January" },
      { questionId: "launch_date", sentenceId: "R2", quote: "launch on 20 January" },
    ]);
    const html = renderBoth({
      result: withReplies(a, state), doc: buildBriefDoc(withReplies(a, state), EMPTY_EDITS), dispatch: () => {},
      reply: { replies: state, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {} },
    });
    const text = textOf(html);
    expect(text).toContain("The reply says two different things here. Choose which answer the brief should use.");
    expect(html).toContain('aria-label="Use R1: Launch on 15 January"');
    expect(html).toContain('aria-label="Use R2: launch on 20 January"');
    expect(html).not.toMatch(/aria-label="Accept: /);
  });

  it("shows a clear proposal with question, quote, status, Before → After, Accept and Reject", async () => {
    const { a, state } = await matched("15 January works for us.", [{ questionId: "launch_date", sentenceId: "R1", quote: "15 January works for us", label: "Launch on 15 January" }]);
    const text = review(a, state);
    expect(text).toContain("What date does \"ASAP\" mean for you?");
    expect(text).toContain("“15 January works for us” R1");
    expect(text).toContain("Clear");
    expect(text).toContain("Before To be confirmed · Vague: “ASAP”");
    expect(text).toContain("After → Settled · Launch on 15 January (15 Jan 2027)");
    expect(text).toMatch(/Accept\s+Reject/);
    expect(text).toContain("Client reply R1 15 January works for us.");
    expect(text).toContain("Not answered in this reply");
    for (const re of INTERNAL) expect(text).not.toMatch(re);
  });

  it("a reply that changes a settled decision shows the conflict card with both quotes", async () => {
    const a = bakery();
    const call = async () =>
      JSON.stringify({ matches: [{ questionId: "D:payment", sentenceId: "R1", quote: "Actually we do want online payments", answer: "Wants online payments", label: "Online payments", modality: "required", status: "clear", contradicts: true, vagueTerms: [] }] });
    const result = await matchReply("Actually we do want online payments.", matchContext(a, () => undefined), call, "m", 1, new Date(2026, 11, 20));
    const text = review(a, addMatchResult(EMPTY_REPLIES, a, "Actually we do want online payments.", result));
    expect(text).toContain("Already settled: Payment");
    expect(text).toContain("PAYMENT · ALREADY SETTLED");
    expect(text).not.toContain("D:payment");
    expect(text).toContain("This contradicts what the client said earlier.");
    expect(text).toContain("Earlier “We don't want online payments” S4");
    expect(text).toContain("Reply “Actually we do want online payments” R1");
    expect(text).toMatch(/Use the reply\s+Keep the original/);
    expect(text).not.toMatch(/\bAccept\b/);
  });

  it("a launch date inside the earlier window shows 'Refines S2' with both quotes and no conflict", async () => {
    const text0 = "We need a website for our bakery. We'd like to launch by the end of January.";
    const sentences = splitSentences(text0);
    const brief = buildBrief(text0, sentences, {
      candidates: [
        { label: "Bakery website", decision: "project", modality: "required", sentenceId: "S1", quote: "We need a website for our bakery" },
        { label: "Launch", decision: "launch_date", modality: "required", sentenceId: "S2", quote: "We'd like to launch by the end of January" },
      ],
      vagueTerms: [],
    }, new Date(2026, 11, 20));
    const a: AnalyzeResponse = { ...brief, sentences, meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "disabled" } };
    const call = async () =>
      JSON.stringify({ matches: [{ questionId: "D:launch_date", sentenceId: "R1", quote: "January 28th should work for launch", answer: "28 January", label: "Launch date", modality: "required", status: "clear", contradicts: true, kind: "changes", vagueTerms: [] }] });
    const result = await matchReply("January 28th should work for launch.", matchContext(a, () => undefined), call, "m", 1, new Date(2026, 11, 20));
    const text = review(a, addMatchResult(EMPTY_REPLIES, a, "January 28th should work for launch.", result));
    expect(text).toContain("LAUNCH DATE · REFINES AN EARLIER DATE");
    expect(text).toContain("Client’s words “January 28th should work for launch” R1");
    expect(text).toContain("Refines “We'd like to launch by the end of January” S2");
    expect(text).toContain("Follow-up question: Shall I lock in 28 January as the launch date?");
    expect(text).not.toContain("This contradicts what the client said earlier.");
  });

  it("a reply that restates a settled decision shows 'Confirms existing decision' with no actions", async () => {
    const a = bakery();
    const call = async () =>
      JSON.stringify({ matches: [{ questionId: "D:payment", sentenceId: "R1", quote: "cash at the counter is right", answer: "Cash", label: "Cash", modality: "required", status: "clear", contradicts: false, vagueTerms: [] }] });
    const result = await matchReply("Yes, cash at the counter is right.", matchContext(a, () => undefined), call, "m", 1, new Date(2026, 11, 20));
    const text = review(a, addMatchResult(EMPTY_REPLIES, a, "Yes, cash at the counter is right.", result));
    expect(text).toContain("Confirms existing decision");
    expect(text).toContain("Agrees with “we'll take cash at the counter” S4");
    expect(text).not.toMatch(/\bAccept\b|Use the reply|Keep question open/);
    for (const re of INTERNAL) expect(text).not.toMatch(re);
    // A real space in the markup, not only a margin: copied text reads "Agrees with “…”".
    const replies = addMatchResult(EMPTY_REPLIES, a, "Yes, cash at the counter is right.", result);
    const effective = withReplies(a, replies);
    const html = renderBoth({
      result: effective, doc: buildBriefDoc(effective, EMPTY_EDITS), dispatch: () => {},
      reply: { replies, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {} },
    });
    expect(html).toContain("Agrees with</span> “we&#x27;ll take cash at the counter”");
  });

  it("lists reply sentences that answer no open question, so nothing the client said disappears", async () => {
    const { a, state } = await matched("Actually we do want online payments. 15 January works.", [{ questionId: "launch_date", sentenceId: "R2", quote: "15 January works" }]);
    expect(review(a, state)).toContain("Not matched to an open question (1) · check these yourself; nothing was changed R1 “Actually we do want online payments.”");
  });

  it("an ambiguous proposal keeps the question open, or you accept it anyway: never a plain Accept", async () => {
    const { a, state } = await matched("ASAP again.", [{ questionId: "launch_date", sentenceId: "R1", quote: "ASAP again" }]);
    const text = review(a, state);
    expect(text).toContain("Ambiguous");
    expect(text).toContain("Keep question open");
    expect(text).toContain("Accept anyway");
    expect(text.replace(/Accept anyway/g, "")).not.toMatch(/\bAccept\b/);
  });

  it("a missing decision shows the proposed new entry", async () => {
    const { a, state } = await matched("Orders come by email to Anna.", [{ questionId: "order_handling", sentenceId: "R1", quote: "Orders come by email to Anna", label: "Orders by email to Anna" }]);
    expect(review(a, state)).toContain("Before Missing · never mentioned After → New entry: Orders by email to Anna");
  });

  it("lists quotes that failed verification as not offered", async () => {
    const { a, state } = await matched("15 January works for us.", [{ questionId: "launch_date", sentenceId: "R1", quote: "Launch is 15 January" }]);
    const text = review(a, state);
    expect(text).toContain("Couldn’t verify (1)");
    expect(text).not.toMatch(/\bAccept\b/);
  });

  it("a resolved row stacks label, quote + source and status below 640px, one row from sm up", async () => {
    const { a, state } = await matched("15 January works for us.", [{ questionId: "launch_date", sentenceId: "R1", quote: "15 January works for us" }]);
    const rejected = applyReplyAction(state, a, { type: "reject", id: "P1" });
    const effective = withReplies(a, rejected);
    const html = renderBoth({
      result: effective, doc: buildBriefDoc(effective, EMPTY_EDITS), dispatch: () => {},
      reply: { replies: rejected, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {} },
    });
    const row = html.match(/<li data-resolved-row="true" class="([^"]+)"[^>]*>(.*?)<\/li>/);
    expect(row).not.toBeNull();
    const classes = row![1].split(" ");
    expect(classes).toEqual(expect.arrayContaining(["flex", "flex-col", "sm:flex-row", "sm:items-center"]));
    expect(classes).not.toContain("flex-wrap"); // wrapping only from sm up
    // Children in order: label, quote + source, status, then Undo.
    expect(textOf(row![2]).trim()).toBe("LAUNCH DATE “15 January works for us” R1 Rejected · the brief is unchanged Undo");
  });

  it("handled proposals fold into one closed 'Reviewed (n)' list; pending ones stay full cards", async () => {
    const { a, state } = await matched("15 January works for us. Orders come by email to Anna.", [
      { questionId: "launch_date", sentenceId: "R1", quote: "15 January works for us" },
      { questionId: "order_handling", sentenceId: "R2", quote: "Orders come by email to Anna" },
    ]);
    const handled = applyReplyAction(state, a, { type: "reject", id: "P1" });
    const effective = withReplies(a, handled);
    const html = renderBoth({
      result: effective, doc: buildBriefDoc(effective, EMPTY_EDITS), dispatch: () => {},
      reply: { replies: handled, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {} },
    });
    const fold = html.indexOf("Reviewed (1)");
    expect(fold).toBeGreaterThan(-1);
    const details = html.lastIndexOf("<details", fold);
    expect(html.slice(details, html.indexOf(">", details))).not.toContain("open");
    // The rejected one is a row inside the fold; the pending one is a full card above it, with Accept.
    expect(html.indexOf("data-resolved-row")).toBeGreaterThan(fold);
    expect(html.indexOf('aria-label="Accept: Orders come by email to Anna"')).toBeLessThan(fold);
    expect(html.match(/aria-label="Accept: /g)).toHaveLength(1);
    expect(textOf(html)).not.toContain("Earlier replies");

    // A second reply: the earlier handled one stays in the same single list.
    const second = "Our cat is called Biscuit.";
    const r2 = await matchReply(second, matchContext(effective, () => undefined), async () => JSON.stringify({ matches: [] }), "m", handled.sentences.length + 1, new Date(2026, 11, 20));
    const next = addMatchResult(handled, effective, second, r2);
    const text = review(a, next);
    expect(text).toContain("Reviewed (1)");
    expect(text.match(/Reviewed \(/g)).toHaveLength(1);
  });

  it("next-step states: an empty reply box invites the reply; once every update is handled, it points to the Brief tab", async () => {
    const empty = review(bakery(), EMPTY_REPLIES);
    expect(empty).toContain("Sent your questions? When the client answers, paste the reply here. Nothing changes in the brief until you accept each one.");
    expect(empty).not.toContain("All updates reviewed.");

    const { a, state } = await matched("15 January works for us.", [{ questionId: "launch_date", sentenceId: "R1", quote: "15 January works for us" }]);
    const pending = review(a, state);
    expect(pending).not.toContain("Sent your questions?");
    expect(pending).not.toContain("All updates reviewed.");

    const handled = applyReplyAction(state, a, { type: "accept", id: "P1" });
    const effective = withReplies(a, handled);
    const html = renderBoth({
      result: effective, doc: buildBriefDoc(effective, EMPTY_EDITS), dispatch: () => {},
      reply: { replies: handled, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {}, onOpenBrief: () => {} },
    });
    expect(textOf(html)).toContain("All updates reviewed. Open the Brief tab →");
    expect(html).toMatch(/<button[^>]*>Open the Brief tab <span/);
  });

  it("counts waiting updates in the singular and the plural", async () => {
    const one = await matched("15 January works for us.", [{ questionId: "launch_date", sentenceId: "R1", quote: "15 January works for us" }]);
    const oneText = review(one.a, one.state);
    expect(oneText).toContain("1 proposed update waiting");
    expect(oneText).toContain("1 update waiting for you");
    expect(oneText).not.toMatch(/\b1 (proposed )?updates\b/);

    const two = await matched("15 January works for us. Orders come by email to Anna.", [
      { questionId: "launch_date", sentenceId: "R1", quote: "15 January works for us" },
      { questionId: "order_handling", sentenceId: "R2", quote: "Orders come by email to Anna" },
    ]);
    const twoText = review(two.a, two.state);
    expect(twoText).toContain("2 proposed updates waiting");
    expect(twoText).toContain("2 updates waiting for you");
  });

  it("answers whose model label is a decision id get a human title, on the Review and Brief screens", async () => {
    const reply = "We'd like to launch on 15 January. Actually we do want online payments.";
    const { a, state } = await matched(reply, [
      { questionId: "launch_date", sentenceId: "R1", quote: "launch on 15 January", label: "launch_date" },
      { questionId: "D:payment", sentenceId: "R2", quote: "Actually we do want online payments", label: "payment", contradicts: true },
    ]);
    expect(state.proposals.map((p) => p.label)).toEqual(["Launch date", "Online payments"]);
    const before = review(a, state);
    expect(before).toContain("Settled · Launch date");
    for (const re of INTERNAL) expect(before).not.toMatch(re);

    const done = applyReplyAction(applyReplyAction(state, a, { type: "accept", id: "P1" }), a, { type: "useReply", id: "P2" });
    const effective = withReplies(a, done);
    const doc = buildBriefDoc(effective, EMPTY_EDITS);
    const reviewHtml = renderBoth({
      result: effective, doc, dispatch: () => {},
      reply: { replies: done, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {} },
    });
    const briefHtml = renderToStaticMarkup(createElement(BriefScreen, briefProps(effective, doc, { onMatchReply: () => {} })));
    expect(effective.items.filter((i) => i.fromReply).map((i) => i.label)).toEqual(["Launch date", "Online payments"]);
    for (const html of [reviewHtml, briefHtml]) {
      expect(html).not.toMatch(BARE_ID);
      for (const re of INTERNAL) expect(textOf(html)).not.toMatch(re);
    }
    expect(textOf(briefHtml)).toContain("Online payments");
  });

  it("an accepted partial answer cites only the reply, with 'replaces S1', on screen and in the copied/downloaded brief", async () => {
    const { a, state } = await matched("Sometime in January, maybe.", [
      { questionId: "launch_date", sentenceId: "R1", quote: "Sometime in January, maybe", status: "partial", modality: "tentative" },
    ]);
    const accepted = applyReplyAction(state, a, { type: "accept", id: "P1" });
    expect(accepted.proposals[0].state).toBe("accepted");
    const effective = withReplies(a, accepted);
    const doc = buildBriefDoc(effective, EMPTY_EDITS);
    const line = doc.lines.find((l) => l.id === "tbc:launch_date")!;
    expect([line.sources, line.replaces]).toEqual([["R1"], ["S1"]]);
    const md = briefMarkdown(effective, doc);
    expect(md).toMatch(/^- Launch date: .* — Unclear · .*\(R1; replaces S1\)$/m);
    expect(md).not.toMatch(/S1, R1|R1, S1/);
    const brief = renderToStaticMarkup(createElement(BriefScreen, briefProps(effective, doc)));
    expect(brief).toContain('<span class="font-mono text-[13px] text-teal">(R1; replaces S1)</span>');
  });

  it("after Accept: the question moves to Answered, the trace marks the reply evidence, the brief says clarified", async () => {
    const { a, state } = await matched("15 January works for us.", [{ questionId: "launch_date", sentenceId: "R1", quote: "15 January works for us", label: "Launch on 15 January" }]);
    const accepted = applyReplyAction(state, a, { type: "accept", id: "P1" });
    const text = review(a, accepted);
    expect(text).toContain("Answered (1)");
    expect(text).toContain("ANSWERED IN R1 What date does \"ASAP\" mean for you?");
    expect(text).toContain("FROM CLIENT REPLY · R1");
    expect(text).toContain("Accepted · applied to the brief");
    expect(text).toContain("Corrected or clarified by the client");

    const effective = withReplies(a, accepted);
    const doc = buildBriefDoc(effective, EMPTY_EDITS);
    const brief = textOf(renderToStaticMarkup(createElement(BriefScreen, briefProps(effective, doc, { onMatchReply: () => {}, replies: accepted }))));
    expect(brief).toMatch(/Launch date 15 Jan 2027 Edit Settled “15 January works for us” \(R1; replaces S1\)/);
    // The reply is part of the document's original text.
    expect(brief).toMatch(/Client reply 1 R1 15 January works for us\./);
    expect(briefMarkdown(effective, doc, { replies: accepted })).toContain("- Launch date: 15 Jan 2027 — Settled · “15 January works for us” (R1; replaces S1)");
    expect(clientMessage(doc)).not.toContain("ASAP");
  });
});

describe("My briefs dashboard", () => {
  const noop = () => {};
  const T = new Date("2026-12-21T09:00:00Z");
  function briefs(n: number) {
    let store = EMPTY_STORE;
    for (let i = 1; i <= n; i++) store = createBrief(store, { request: `R${i}`, analysis: analysis(), title: `Brief ${i}` }, new Date(T.getTime() + i * 60_000), `b${i}`).store;
    return store.briefs;
  }
  const dash = (list: ReturnType<typeof briefs>) =>
    renderToStaticMarkup(createElement(BriefsDashboard, { briefs: list, onRename: noop, onDuplicate: noop, onDelete: noop }));

  it("empty state: the message, both buttons and the browser-only note; never an empty page", () => {
    const html = dash([]);
    const text = textOf(html);
    expect(text).toContain("No briefs yet. Paste a client message or try the example.");
    expect(html).toMatch(/<a[^>]*href="\/\?new"[^>]*>Paste a client message<\/a>/);
    expect(html).toMatch(/<a[^>]*href="\/\?example"[^>]*>Try the example<\/a>/);
    expect(text).toContain(STORAGE_NOTE);
    expect(STORAGE_NOTE).toBe("Saved only in this browser. Nothing is stored on a server.");
  });

  it("each card: title, created/updated, Addressed and Settled, the status chip, Open · Duplicate · Rename · Delete", () => {
    const [b] = briefs(1);
    const card = textOf(dash([{ ...b, lastReplyAt: "2026-12-21T10:00:00Z" }]));
    expect(card).toContain("Brief 1");
    expect(card).toMatch(/Created 21 Dec 2026 · Updated 21 Dec 2026, \d\d:\d\d · Last reply 21 Dec 2026/);
    const a = analysis();
    expect(card).toContain(`Addressed ${a.coverage.num}/${a.coverage.den} · Settled ${a.resolution.num}/${a.resolution.den}`);
    expect(card).toContain("Questions to send");
    expect(card).toMatch(/Open Brief 1\s+Duplicate\s+Rename\s+Delete/);
    expect(dash([b])).toContain('href="/?brief=b1"');
    // The confirm text appears only after Delete is pressed.
    expect(card).not.toContain(DELETE_CONFIRM);
    expect(DELETE_CONFIRM).toBe("Delete this brief? This can't be undone.");
  });

  it("most recently updated first; search by title only from 6 briefs", () => {
    const five = dash(briefs(5));
    expect(textOf(five).indexOf("Brief 5")).toBeLessThan(textOf(five).indexOf("Brief 1"));
    expect(five).not.toContain("Search by title");
    expect(dash(briefs(6))).toContain("Search by title");
  });

  it("at 20 briefs Duplicate is disabled and the cap is explained", () => {
    const html = dash(briefs(20));
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Duplicate<\/button>/);
    expect(textOf(html)).toContain("20 briefs is the most this browser keeps.");
  });

  it("the landing page links to 'Your briefs (n) →' only when there are briefs; the header shows 'My briefs (n)'", () => {
    const landing = (savedBriefs: number) =>
      renderToStaticMarkup(createElement(InputScreen, { text: "", onTextChange: noop, onExample: noop, onAnalyze: noop, loading: false, error: null, savedBriefs }));
    expect(landing(0)).not.toContain("Your briefs");
    expect(landing(3)).toMatch(/<a[^>]*href="\/briefs"[^>]*>Your briefs \(3\)/);
    const header = renderToStaticMarkup(createElement(AppHeader, { project: "Bakery", view: "review", onView: noop, onNewRequest: noop, briefCount: 4 }));
    expect(header).toMatch(/<a[^>]*href="\/briefs"[^>]*>My briefs \(4\)<\/a>/);
  });

  it("the main page remounts on every Link navigation (bfcacheId key), so /?new and Open aren't served the kept-alive old state", () => {
    const wrapper = readFileSync(join(process.cwd(), "src/components/FreshBriefApp.tsx"), "utf8");
    expect(wrapper).toMatch(/const \{ bfcacheId \} = useRouter\(\);\s+return <BriefApp key=\{bfcacheId\} \/>/);
    expect(readFileSync(join(process.cwd(), "src/app/page.tsx"), "utf8")).toContain("<FreshBriefApp />");
    // My briefs re-reads the list whenever it is shown again.
    expect(readFileSync(join(process.cwd(), "src/components/MyBriefs.tsx"), "utf8")).toMatch(/useEffect\(\(\) => \{[\s\S]*?setStore\(readStore\(browserStorage\(\)\)\);\s+\}, \[\]\);/);
  });

  it("the precomputed example: Model line says 'precomputed example' with no timing; the header shows the example's title", () => {
    const analysis = precomputedAnalysis(EXAMPLE_REQUEST)!;
    const text = textOf(renderToStaticMarkup(createElement(ReviewScreen, { result: analysis, doc: buildBriefDoc(analysis, EMPTY_EDITS), dispatch: () => {} })));
    expect(text).toContain(`Model: precomputed example (${analysis.meta.model}) · AI review:`);
    expect(text).not.toMatch(/Model:[^·]*· \d+ ms/);
    const doc = buildBriefDoc(analysis, EMPTY_EDITS);
    const header = textOf(renderToStaticMarkup(createElement(AppHeader, { project: headerTitle(EXAMPLE_ID, EXAMPLE_TITLE, doc), view: "review", onView: () => {}, onNewRequest: () => {} })));
    expect(header).toContain("Example: Website for our bakery");
  });

  it("'New request' in the header asks nothing: no confirm, nothing is cleared", () => {
    const html = renderToStaticMarkup(createElement(AppHeader, { project: "Bakery", view: "review", onView: noop, onNewRequest: noop }));
    expect(html).toMatch(/<button[^>]*>New request<\/button>/);
    const source = readFileSync(join(process.cwd(), "src/components/AppHeader.tsx"), "utf8");
    expect(source).not.toMatch(/Yes, clear|Clear the request|setConfirming/);
  });

  it("the landing page warns, naming the brief, before the 21st brief would replace it", () => {
    const html = renderToStaticMarkup(createElement(InputScreen, {
      text: "", onTextChange: noop, onExample: noop, onAnalyze: noop, loading: false, error: null,
      capWarning: { title: "Old yoga site", updatedAt: "2026-11-02T09:00:00Z" },
    }));
    expect(textOf(html)).toContain("Analyzing this request removes the one untouched longest: “Old yoga site” (last changed 2 Nov 2026).");
  });
});
