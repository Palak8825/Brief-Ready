import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BriefScreen, briefDocumentOf, type BriefScreenProps } from "@/components/BriefScreen";
import { ReviewScreen } from "@/components/ReviewScreen";
import { analyzeText, matchText } from "./api-client";
import { buildBrief } from "./brief";
import { applyEdit, buildBriefDoc, EMPTY_EDITS, type BriefEdits, type EditAction } from "./brief-doc";
import { briefMarkdown, buildBriefDocument, DOCUMENT_SECTIONS, documentToMarkdown, featurePhrase, projectNoun, SECTION_TITLE, untickedLine } from "./brief-document";
import { createBrief, EMPTY_STORE, EXAMPLE_ID, EXAMPLE_TITLE, readStore, updateBrief, writeStore } from "./briefs";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "./example";
import { addMatchResult, applyReplyAction, EMPTY_REPLIES, matchContext, tourConflictAction, withReplies, type ReplyState } from "./reply";
import type { Candidate } from "./schema";
import { splitSentences } from "./sentences";
import type { AnalyzeResponse } from "./types";

/** The Brief tab as one document: one builder for the screen, Copy brief, .md and PDF. */

const DATE = new Date(2026, 11, 21);

const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** The example and its sample reply, from the committed fixture. Any network call fails the test. */
async function example() {
  const fetcher = vi.fn<typeof fetch>(async () => {
    throw new Error("the example must not call the network");
  });
  const analysis = await analyzeText(EXAMPLE_REQUEST, fetcher);
  const doc = buildBriefDoc(analysis, EMPTY_EDITS);
  const shown = new Map(doc.questions.map((q) => [q.id, q.text]));
  const matched = await matchText(SAMPLE_REPLY, matchContext(analysis, (id) => shown.get(id)), 1, fetcher);
  const replies = addMatchResult(EMPTY_REPLIES, analysis, SAMPLE_REPLY, matched);
  return { analysis, replies, fetcher };
}

/** The tour's choices on the sample reply: the clear answers, then "Use the reply" on online payments. */
function acceptSample(analysis: AnalyzeResponse, replies: ReplyState): ReplyState {
  const clear = applyReplyAction(replies, analysis, { type: "acceptClear" });
  return applyReplyAction(clear, analysis, tourConflictAction(clear, withReplies(analysis, clear))!);
}

/** One brief state: what BriefApp passes the Brief tab. */
function state(analysis: AnalyzeResponse, replies: ReplyState = EMPTY_REPLIES, actions: EditAction[] = []) {
  const effective = withReplies(analysis, replies);
  let edits: BriefEdits = EMPTY_EDITS;
  for (const a of actions) edits = applyEdit(edits, buildBriefDoc(effective, edits), a);
  const doc = buildBriefDoc(effective, edits);
  const props: BriefScreenProps = { result: effective, doc, edits, dispatch: () => {}, title: EXAMPLE_TITLE, date: DATE, replies };
  const html = renderToStaticMarkup(createElement(BriefScreen, props));
  const review = textOf(renderToStaticMarkup(createElement(ReviewScreen, { result: effective, doc, dispatch: () => {} })));
  const document = briefDocumentOf(props);
  const markdown = documentToMarkdown(document);
  return { effective, edits, doc, props, html, screen: textOf(html), review, document, markdown };
}

const rowsOf = (s: ReturnType<typeof state>) => s.document.decisions.map((r) => [r.name, r.value, r.status, r.sources.join(", ")]);
const sectionOf = (md: string, title: string) => {
  const start = md.indexOf(`## ${title}\n`);
  const end = md.indexOf("\n## ", start + 3);
  return md.slice(start, end === -1 ? undefined : end).trimEnd();
};

describe("one builder: the same sections, in the same order, on screen and in Copy / .md / PDF", () => {
  it("the screen renders the header and sections 1–7 in DOCUMENT_SECTIONS order; the Markdown has the same headings in the same order", async () => {
    const { analysis, replies } = await example();
    const s = state(analysis, acceptSample(analysis, replies), [{ type: "editNotes", text: "Call Anna." }]);
    const titles = DOCUMENT_SECTIONS.map(([, t]) => t);
    expect(titles).toEqual(["Summary", "Key decisions", "Deliverables", "Scope and pending items", "Questions for the client", "Your notes", "Original request"]);
    const onScreen = [...s.html.matchAll(/data-doc-section="(\w+)"/g)].map((m) => m[1]);
    expect(onScreen).toEqual(["header", ...DOCUMENT_SECTIONS.map(([k]) => k)]);
    expect(s.markdown.match(/^## .+$/gm)!.map((h) => h.slice(3))).toEqual(titles);
    // Header first: the stored title, the date, settled decisions and open questions.
    expect(s.markdown.split("\n").slice(0, 3)).toEqual(["# Example: Website for our bakery", "", "21 Dec 2026 · 5 of 10 decisions settled · 4 questions open"]);
    expect(s.screen).toContain("Project brief Example: Website for our bakery 21 Dec 2026 · 5 of 10 decisions settled · 4 questions open");
  });

  it("Download PDF prints the same document: every section is inside the printed article and none is hidden from print", async () => {
    const { analysis, replies } = await example();
    const s = state(analysis, replies, [{ type: "editNotes", text: "Call Anna." }]);
    const article = s.html.slice(s.html.indexOf("<article data-print-brief"), s.html.lastIndexOf("</article>"));
    for (const [key] of DOCUMENT_SECTIONS) {
      const tag = article.match(new RegExp(`<section data-doc-section="${key}"[^>]*>`))?.[0];
      expect(tag, key).toBeDefined();
      expect(tag, key).not.toContain("print:hidden");
    }
    // The original request is collapsed on screen and always printed.
    expect(article).toMatch(/id="doc-original-text" class="hidden flex-col gap-4 print:flex"/);
  });

  it("Copy brief and Download .md are the same builder's output", async () => {
    const { analysis, replies } = await example();
    const s = state(analysis, replies, [{ type: "editNotes", text: "Call Anna on Monday." }]);
    const direct = briefMarkdown(s.effective, s.doc, { edits: s.edits, title: EXAMPLE_TITLE, date: DATE, replies });
    expect(s.markdown).toBe(direct);
    expect(documentToMarkdown(buildBriefDocument({ title: EXAMPLE_TITLE, date: DATE, analysis: s.effective, doc: s.doc, edits: s.edits, replies }))).toBe(direct);
  });
});

describe("Summary", () => {
  it("uses settled facts only: the open launch date, visual style and pages are never stated as decided", async () => {
    const { analysis } = await example();
    const { document } = state(analysis);
    expect(document.summary.text).toBe(
      "A website for a bakery. Customers can order cakes online for pickup. Payment: cash at the counter. Not included: online payments. Later: blog.",
    );
    for (const open of [/ASAP/i, /modern/i, /launch/i, /visual/i, /pages/i, /order handling/i, /content/i, /domain/i]) expect(document.summary.text).not.toMatch(open);
  });

  it("after the sample reply it gains the settled answers, and drops the exclusion the client reversed", async () => {
    const { analysis, replies } = await example();
    const { document } = state(analysis, acceptSample(analysis, replies));
    expect(document.summary.text).toBe(
      "A website for a bakery. Customers can order cakes online for pickup. Pages: home, menu, contact. Launch: 15 Jan 2027. Payment: cash at the counter and online payments. Order handling: orders can come on WhatsApp. Later: blog.",
    );
    expect(document.summary.text).toContain("Launch: 15 Jan 2027.");
    expect(document.summary.text).toContain("Pages: home, menu, contact.");
    expect(document.summary.text).not.toMatch(/modern|Not included/);
  });

  it("never mentions Unclear or Missing items, nor the old wording", async () => {
    const { analysis, replies } = await example();
    for (const r of [EMPTY_REPLIES, acceptSample(analysis, replies)]) {
      const { document } = state(analysis, r);
      const open = document.decisions.filter((d) => d.status === "Unclear" || d.status === "Missing");
      expect(open.length).toBeGreaterThan(0);
      for (const d of open) expect(document.summary.text).not.toContain(d.name);
      expect(document.summary.text).not.toMatch(/Unclear|Missing|not stated|Not mentioned|Settled decisions|Postponed|—/i);
    }
  });

  it("reads item labels as phrases: a verb label becomes what customers can do; any other label is used as is", () => {
    expect(featurePhrase("Order cakes online for pickup")).toBe("Customers can order cakes online for pickup");
    expect(featurePhrase("Book a table online.")).toBe("Customers can book a table online");
    expect(featurePhrase("Online cake ordering for pickup")).toBe("Online cake ordering for pickup");
    expect(projectNoun("Website for bakery")).toBe("a bakery");
    expect(projectNoun("Website for our bakery")).toBe("a bakery");
    expect(projectNoun("Yoga studio website")).toBe("a yoga studio");
    expect(projectNoun("Website for an architect")).toBe("an architect");
    expect(projectNoun("Website")).toBeNull();
  });

  it("a value you set yourself is not a settled fact: it stays out of the summary", async () => {
    const { analysis } = await example();
    const { document } = state(analysis, EMPTY_REPLIES, [{ type: "setDecision", decision: "launch_date", text: "1 March 2027", original: null }]);
    expect(document.summary.text).not.toMatch(/March|launch/i);
  });

  it("an unclear project type: 'A website project', never an invented one", () => {
    const text = "Customers should be able to book a table online. Maybe a blog later.";
    const sentences = splitSentences(text);
    const candidates: Candidate[] = [
      { label: "Online table booking", decision: "online_ordering", modality: "required", sentenceId: "S1", quote: "Customers should be able to book a table online" },
      { label: "Blog", decision: "blog", modality: "tentative", sentenceId: "S2", quote: "Maybe a blog later" },
    ];
    const brief = buildBrief(text, sentences, { candidates, vagueTerms: [] }, new Date(2026, 11, 20));
    const a: AnalyzeResponse = { ...brief, sentences, meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "disabled" } };
    expect(a.project).toEqual([]);
    expect(state(a).document.summary.text).toMatch(/^A website project\. Online table booking\./);
  });

  it("your edit is kept, tagged 'Edited by you', survives a reply and a reload, and 'Regenerate from brief' restores the generated one", async () => {
    const { analysis, replies } = await example();
    const mine = "A cake shop site with online orders for pickup.";
    const edited = state(analysis, EMPTY_REPLIES, [{ type: "editSummary", text: mine }]);
    expect(edited.document.summary).toMatchObject({ text: mine, edited: true });
    expect(sectionOf(edited.markdown, "Summary")).toBe(`## Summary\n${mine} [Edited by you]`);
    expect(edited.screen).toContain(`${mine} Edited by you`);
    expect(edited.screen).toContain("Regenerate from brief");

    // Saved with the brief; read back after a reload.
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
    const store = createBrief(EMPTY_STORE, { request: EXAMPLE_REQUEST, analysis }).store;
    writeStore(storage, updateBrief(store, EXAMPLE_ID, { edits: edited.edits, replies: acceptSample(analysis, replies) }));
    const saved = readStore(storage).briefs.find((b) => b.id === EXAMPLE_ID)!;
    expect(saved.edits.summary).toBe(mine);
    // New settled facts don't overwrite it.
    const after = buildBriefDocument({ title: saved.title, date: DATE, analysis: withReplies(analysis, saved.replies), doc: buildBriefDoc(withReplies(analysis, saved.replies), saved.edits), edits: saved.edits, replies: saved.replies });
    expect(after.summary.text).toBe(mine);
    expect(after.summary.generated).toContain("15 Jan 2027");

    const regenerated = applyEdit(saved.edits, buildBriefDoc(analysis, saved.edits), { type: "regenerateSummary" });
    expect(regenerated.summary).toBeUndefined();
    const back = state(analysis, EMPTY_REPLIES, [{ type: "editSummary", text: mine }, { type: "regenerateSummary" }]);
    expect(back.document.summary).toMatchObject({ edited: false, text: state(analysis).document.summary.text });
    expect(back.markdown).not.toContain("[Edited by you]");
  });
});

describe("Key decisions on the example", () => {
  it("before the reply: value · status · source, with the reason when unclear", async () => {
    const { analysis } = await example();
    const s = state(analysis);
    expect(rowsOf(s)).toEqual([
      ["Pages", null, "Missing", ""],
      ["Visual style", "modern", "Unclear", "S1"],
      ["Launch date", "ASAP", "Unclear", "S1"],
      ["Content owner", null, "Missing", ""],
      ["Domain and hosting", null, "Missing", ""],
      ["Payment", "Cash payment at the counter (not wanted: Online payments)", "Settled", "S4"],
      ["Order handling", null, "Missing", ""],
      ["Fulfilment", "pickup", "Settled", "S2"],
      ["Done criteria", null, "Missing", ""],
    ]);
    const decisions = sectionOf(s.markdown, "Key decisions");
    expect(decisions).toContain("- Visual style: modern — Unclear · Vague: “modern” (S1)");
    expect(decisions).toContain("- Pages: — Missing");
    expect(decisions).not.toMatch(/not stated|Not mentioned/);
    // On screen: "—", the Missing chip, and Edit still there (starting empty).
    expect(s.screen).toContain("Pages — Edit Missing");
    expect(s.screen).not.toMatch(/not stated|Not mentioned/);
    // A settled row shows the client's words and its source, like a deliverable.
    const payment = s.document.decisions.find((r) => r.key === "payment")!;
    expect(payment.quote).toBeTruthy();
    expect(decisions).toContain(`- Payment: Cash payment at the counter (not wanted: Online payments) — Settled · “${payment.quote}” (S4)`);
    expect(s.screen).toContain(`Settled “${payment.quote}” (S4)`);
    expect(s.screen).toContain("Visual style modern Edit Unclear Vague: “modern” (S1)");
  });

  it("after accepting the sample reply: the answers settle their rows, cited to the reply", async () => {
    const { analysis, replies } = await example();
    const s = state(analysis, acceptSample(analysis, replies));
    expect(rowsOf(s)).toEqual([
      ["Pages", "home, menu, contact", "Settled", "R3"],
      ["Visual style", "modern", "Unclear", "S1"],
      ["Launch date", "15 Jan 2027", "Settled", "R1"],
      ["Content owner", null, "Missing", ""],
      ["Domain and hosting", null, "Missing", ""],
      ["Payment", "Cash payment at the counter, Online payments", "Settled", "S4, R5"],
      ["Order handling", "Orders can come on WhatsApp", "Settled", "R2"],
      ["Fulfilment", "pickup", "Settled", "S2"],
      ["Done criteria", null, "Missing", ""],
    ]);
    expect(sectionOf(s.markdown, "Key decisions")).toContain("- Launch date: 15 Jan 2027 — Settled · “live by 15 January” (R1; replaces S1)");
    expect(s.screen).toContain("Launch date 15 Jan 2027 Edit Settled “live by 15 January” (R1; replaces S1)");
  });
});

describe("editing vs evidence: the labels, identical on screen and in every export", () => {
  it("visual style 'modern' → 'Minimal, premium': Set by you, the client's 'modern' kept visible; never presented as the client's", async () => {
    const { analysis } = await example();
    const s = state(analysis, EMPTY_REPLIES, [{ type: "setDecision", decision: "visual_style", text: "Minimal, premium", original: "modern" }]);
    const row = s.document.decisions.find((r) => r.key === "visual_style")!;
    expect(row).toMatchObject({ value: "Minimal, premium", status: "Set by you", clientSaid: ["modern"], original: "modern" });
    expect(s.markdown).toContain("- Visual style: Minimal, premium — Set by you · client said: “modern” (S1)");
    expect(s.screen).toContain("Visual style Minimal, premium Edit · Reset Set by you client said: “modern” (S1)");
    expect(s.markdown).not.toMatch(/Minimal, premium — Settled/);
    // The analysis is unchanged: still an open question, still Unclear in the counts.
    expect(s.effective.checklist.find((r) => r.decision === "visual_style")?.state).toBe("Unclear");
    expect(s.document.questions.some((q) => /modern/.test(q.text))).toBe(true);
    // Setting it back to the brief's own value clears your edit.
    const reset = state(analysis, EMPTY_REPLIES, [
      { type: "setDecision", decision: "visual_style", text: "Minimal, premium", original: "modern" },
      { type: "setDecision", decision: "visual_style", text: "modern", original: "modern" },
    ]);
    expect(reset.edits.decisions).toBeUndefined();
  });

  it("Accept anyway → 'Settled by you' with the client's words; an added deliverable → 'Added by you'; an edited one → 'Set by you'", async () => {
    const { analysis, replies } = await example();
    const style = replies.proposals.find((p) => p.decision === "visual_style")!;
    const anyway = applyReplyAction(replies, analysis, { type: "acceptAnyway", id: style.id });
    const s = state(analysis, anyway, [{ type: "addLine", text: "Instagram feed" }, { type: "editLine", id: "item:I2", text: "Cake orders for pickup" }]);
    const row = s.document.decisions.find((r) => r.key === "visual_style")!;
    expect(row.status).toBe("Settled by you");
    expect(sectionOf(s.markdown, "Key decisions")).toMatch(/- Visual style: .+ — Settled by you · client said: “Something modern I guess” \(R4/);
    expect(s.screen).toMatch(/Settled by you client said: “Something modern I guess”/);
    const deliverables = sectionOf(s.markdown, "Deliverables");
    expect(deliverables).toContain("- [ ] Instagram feed [Added by you]");
    expect(deliverables).toMatch(/- \[ \] Cake orders for pickup — client said: “Customers should be able to order cakes online for pickup” \(S2\) \[Set by you\]/);
    expect(s.screen).toMatch(/Instagram feed Edit Added by you/);
    expect(s.screen).toMatch(/Cake orders for pickup Edit Set by you client said: “Customers should be able to order cakes online for pickup” \(S2\)/);
  });

  it("deliverables are features, pages and what 'Use the reply' brought into scope; decisions stay in Key decisions", async () => {
    const { analysis, replies } = await example();
    const s = state(analysis, acceptSample(analysis, replies));
    expect(s.document.deliverables.map((l) => [l.line.text, l.tag])).toEqual([
      ["Order cakes online for pickup", "Settled"],
      ["Pages", "Settled"],
      ["Online payments", "Settled"],
    ]);
    expect(sectionOf(s.markdown, "Deliverables")).not.toMatch(/Launch|Cash|WhatsApp/);
  });
});

describe("questions: one set of data, edited from the Brief or Review", () => {
  it("an edit made on the Brief shows on Review, and one made on Review shows on the Brief (and in the export)", async () => {
    const { analysis } = await example();
    const first = state(analysis).document.questions[0];
    const fromBrief = state(analysis, EMPTY_REPLIES, [{ type: "editQuestion", id: first.id, text: "Which launch date works for you?" }]);
    expect(fromBrief.screen).toContain("1. Which launch date works for you? Edit Set by you");
    expect(fromBrief.review).toContain("Which launch date works for you?");
    expect(fromBrief.review).not.toContain(first.text);
    expect(sectionOf(fromBrief.markdown, "Questions for the client")).toContain("1. Which launch date works for you? [Set by you]");
    // The other way: Review dispatches the same action on the same edits.
    const second = state(analysis).document.questions[1];
    const fromReview = state(analysis, EMPTY_REPLIES, [{ type: "editQuestion", id: second.id, text: "How should orders reach you?" }]);
    expect(fromReview.review).toContain("How should orders reach you?");
    expect(fromReview.screen).toContain("2. How should orders reach you? Edit Set by you");
  });

  it("only ticked questions are listed; Copy client message is in this section", async () => {
    const { analysis } = await example();
    const s = state(analysis);
    expect(s.document.questions.every((q) => q.included)).toBe(true);
    const at = s.html.indexOf('data-doc-section="questions"');
    expect(s.html.indexOf("Copy client message")).toBeGreaterThan(at);
    expect(s.html.indexOf("Copy client message")).toBeLessThan(s.html.indexOf('data-doc-section="notes"'));
  });
});

describe("the open count is explained in every export", () => {
  it("unticking a question: the header still counts it, and the same line says so on screen, in print and in Copy / .md", async () => {
    const { analysis } = await example();
    const all = state(analysis);
    const s = state(analysis, EMPTY_REPLIES, [{ type: "toggleQuestion", id: all.document.questions[0].id }]);
    // Count logic unchanged: unticking moves a question out of the list, not out of the header count.
    expect(s.document.openQuestions).toBe(all.document.openQuestions);
    expect(s.document.unticked).toBe(all.document.unticked + 1);
    expect(s.document.questions.length + s.document.unticked).toBe(s.document.openQuestions);
    const line = untickedLine(s.document.unticked)!;
    expect(line).toBe(`+${s.document.unticked} more open questions, not included in this brief.`);
    // Printed (Download PDF): inside the article, not print:hidden.
    const article = s.html.slice(s.html.indexOf("<article data-print-brief"), s.html.lastIndexOf("</article>"));
    expect(article).toContain(`<p class="text-sm text-muted">${line}</p>`);
    // Copy / .md: the same line, after the listed questions.
    expect(sectionOf(s.markdown, "Questions for the client").endsWith(`\n\n${line}`)).toBe(true);
  });

  it("untickedLine: singular, plural, and nothing when every open question is listed", async () => {
    expect(untickedLine(1)).toBe("+1 more open question, not included in this brief.");
    expect(untickedLine(2)).toBe("+2 more open questions, not included in this brief.");
    expect(untickedLine(0)).toBeNull();
    const { analysis } = await example();
    const { document } = state(analysis);
    expect(documentToMarkdown({ ...document, unticked: 0 })).not.toContain("not included in this brief");
    expect(documentToMarkdown({ ...document, unticked: 1 })).toContain("\n\n+1 more open question, not included in this brief.");
  });
});

describe("Download PDF: no blank last page", () => {
  it("the page wrapper drops its trailing padding in print, and html/body lose their screen height", () => {
    const app = readFileSync(new URL("../components/BriefApp.tsx", import.meta.url), "utf8");
    expect(app).toMatch(/px-\[3%\] pb-16 break-words print:p-0"/);
    expect(app).toContain('"flex flex-col gap-8 pt-6 print:gap-0 print:pt-0"');
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
    const print = css.slice(css.indexOf("@media print"));
    expect(print).toMatch(/html,\s*body\s*\{\s*height: auto;\s*min-height: 0;\s*\}/);
  });
});

describe("Your notes", () => {
  it("are saved with the brief's edits, marked as yours, and exported", async () => {
    const { analysis } = await example();
    const s = state(analysis, EMPTY_REPLIES, [{ type: "editNotes", text: "Quote sent 20 Dec." }]);
    expect(s.edits.notes).toBe("Quote sent 20 Dec.");
    expect(sectionOf(s.markdown, "Your notes")).toBe("## Your notes\nQuote sent 20 Dec. [Added by you]");
    expect(s.html).toContain(">Quote sent 20 Dec.</textarea>");
    expect(state(analysis, EMPTY_REPLIES, [{ type: "editNotes", text: "x" }, { type: "editNotes", text: "" }]).edits.notes).toBeUndefined();
  });
});

describe("empty notes are left out of every export", () => {
  it("no notes: no 'Your notes' in Copy / .md, and the section is print:hidden (PDF); the textarea stays on screen", async () => {
    const { analysis } = await example();
    const s = state(analysis, EMPTY_REPLIES, [{ type: "editNotes", text: "   " }]);
    expect(s.markdown).not.toContain("## Your notes");
    expect(s.markdown).toMatch(/## Questions for the client\n[\s\S]*\n\n## Original request\n/);
    expect(s.html).toMatch(/<section data-doc-section="notes"[^>]*class="[^"]*print:hidden"/);
    expect(s.html).toContain('id="your-notes"');
    // With notes: back in every export.
    const withNotes = state(analysis, EMPTY_REPLIES, [{ type: "editNotes", text: "Call Anna." }]);
    expect(sectionOf(withNotes.markdown, "Your notes")).toBe("## Your notes\nCall Anna. [Added by you]");
    expect(withNotes.html).not.toMatch(/<section data-doc-section="notes"[^>]*print:hidden/);
  });
});

describe("'Use the reply' on an out-of-scope item: the deliverables follow the decision", () => {
  it("online payments becomes a deliverable from the structured decision; Undo takes it back out", async () => {
    const { analysis, replies } = await example();
    const before = state(analysis, applyReplyAction(replies, analysis, { type: "acceptClear" }));
    const deliverables = (st: ReturnType<typeof state>) => st.document.deliverables.map((l) => l.line.text);
    expect(deliverables(before)).not.toContain("Online payments");
    expect(before.document.scope.outOfScope.map((l) => l.line.text)).toContain("Online payments");

    const used = acceptSample(analysis, replies);
    const after = state(analysis, used);
    const item = after.effective.items.find((i) => i.fromReply && i.supersedes?.length && i.decision === "payment")!;
    expect(item).toMatchObject({ status: "Confirmed", intoScope: true, label: "Online payments" });
    expect(deliverables(after)).toContain("Online payments");
    expect(after.document.scope.outOfScope.map((l) => l.line.text)).not.toContain("Online payments");
    expect(sectionOf(after.markdown, "Deliverables")).toContain("- [ ] Online payments");
    // A Confirmed payment detail that replaced nothing out of scope is still a decision, not a deliverable.
    expect(deliverables(after)).not.toContain("Cash payment at the counter");
    // The summary text plays no part: rewriting it changes nothing in the deliverables.
    const edited = state(analysis, used, [{ type: "editSummary", text: "No payments online." }]);
    expect(deliverables(edited)).toEqual(deliverables(after));

    // Undo reverses both: the decision and the checklist.
    const conflict = used.proposals.find((p) => p.supersedes?.length)!;
    const undone = state(analysis, applyReplyAction(used, analysis, { type: "undo", id: conflict.id }));
    expect(undone.effective.items.some((i) => i.intoScope)).toBe(false);
    expect(deliverables(undone)).toEqual(deliverables(before));
    expect(undone.document.scope.outOfScope.map((l) => l.line.text)).toContain("Online payments");
  });
});

describe("Original request", () => {
  it("the request with S1…, then each reply with R1…, in every export; zero network calls on the example", async () => {
    const { analysis, replies, fetcher } = await example();
    const s = state(analysis, acceptSample(analysis, replies));
    const original = sectionOf(s.markdown, "Original request");
    expect(original).toBe(
      [
        "## Original request",
        "S1 We need a modern website for our bakery ASAP.",
        "S2 Customers should be able to order cakes online for pickup.",
        "S3 Maybe a blog later.",
        "S4 We don't want online payments, we'll take cash at the counter.",
        "",
        "### Client reply 1",
        "R1 We'd like it live by 15 January.",
        "R2 Orders can come on WhatsApp, my sister handles them.",
        "R3 Pages: home, menu, contact.",
        "R4 Something modern I guess.",
        "R5 Actually we do want online payments after all.",
        "R6 Yes, cash at the counter is right.",
        "R7 Our cat is called Biscuit.",
      ].join("\n"),
    );
    // On screen (and so in the PDF): the same words, behind "Show the client's words".
    expect(s.screen).toContain("Show the client’s words (4 sentences, 1 reply)");
    expect(s.screen).toContain("Client reply 1 R1 We'd like it live by 15 January.");
    expect(SECTION_TITLE.original).toBe("Original request");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("two replies are listed apart, in order", async () => {
    const { analysis, replies } = await example();
    const second = "Domain is sweetcrumbs.in. My nephew writes the text.";
    const two: ReplyState = {
      ...replies,
      texts: [...replies.texts, second],
      sentences: [
        ...replies.sentences,
        { id: "R8", text: "Domain is sweetcrumbs.in.", start: 0, end: 0 },
        { id: "R9", text: "My nephew writes the text.", start: 0, end: 0 },
      ],
    };
    const d = state(analysis, two).document;
    expect(d.original.replies.map((r) => r.map((s) => s.id))).toEqual([["R1", "R2", "R3", "R4", "R5", "R6", "R7"], ["R8", "R9"]]);
  });
});
