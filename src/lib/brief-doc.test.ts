import { beforeAll, describe, expect, it } from "vitest";
import { analyzeRequest } from "./analyze";
import {
  applyEdit,
  buildBriefDoc,
  clientMessage,
  EMPTY_EDITS,
  type BriefEdits,
  type EditAction,
} from "./brief-doc";
import { briefMarkdown } from "./brief-document";
import type { AnalyzeResponse } from "./types";

const BAKERY =
  "We need a modern website for our bakery ASAP. Customers should be able to order cakes online for pickup. " +
  "Maybe a blog later. We don't want online payments, we'll take cash at the counter.";

const MODEL_OUTPUT = {
  candidates: [
    { label: "Website for bakery", decision: "project", modality: "required", sentenceId: "S1", quote: "We need a modern website for our bakery" },
    { label: "Online cake ordering for pickup", decision: "online_ordering", modality: "required", sentenceId: "S2", quote: "Customers should be able to order cakes online for pickup" },
    { label: "Blog", decision: "blog", modality: "tentative", sentenceId: "S3", quote: "Maybe a blog later" },
    { label: "Online payments", decision: "payment", modality: "excluded", sentenceId: "S4", quote: "We don't want online payments" },
    { label: "Cash payment at the counter", decision: "payment", modality: "required", sentenceId: "S4", quote: "we'll take cash at the counter" },
  ],
  vagueTerms: [
    { term: "modern", sentenceId: "S1" },
    { term: "ASAP", sentenceId: "S1" },
  ],
};

let analysis: AnalyzeResponse;
beforeAll(async () => {
  analysis = await analyzeRequest(BAKERY, async () => JSON.stringify(MODEL_OUTPUT), "test-model", new Date(2026, 11, 20));
});

function run(...actions: EditAction[]): { edits: BriefEdits; doc: ReturnType<typeof buildBriefDoc> } {
  let edits = EMPTY_EDITS;
  for (const action of actions) edits = applyEdit(edits, buildBriefDoc(analysis, edits), action);
  return { edits, doc: buildBriefDoc(analysis, edits) };
}

const section = (doc: ReturnType<typeof buildBriefDoc>, s: string) =>
  doc.lines.filter((l) => l.section === s).map((l) => [l.text, l.detail, l.sources]);

describe("buildBriefDoc", () => {
  it("builds the sections from the analysis", () => {
    const { doc } = run();
    expect(section(doc, "overview")).toEqual([["Website for bakery", '"We need a modern website for our bakery"', ["S1"]]]);
    expect(section(doc, "deliverables")).toEqual([
      ["Online cake ordering for pickup", '"Customers should be able to order cakes online for pickup"', ["S2"]],
      ["Cash payment at the counter", '"we\'ll take cash at the counter"', ["S4"]],
    ]);
    expect(section(doc, "tbc")).toEqual([
      ["Order handling", "not mentioned", []],
      ["Pages", "not mentioned", []],
      ["Visual style", 'vague: "modern"', ["S1"]],
      ["Launch date", 'vague: "ASAP"', ["S1"]],
      ["Content owner", "not mentioned", []],
      ["Domain and hosting", "not mentioned", []],
      ["Done criteria", "not mentioned", []],
    ]);
    // "Maybe a blog later": deferred by the client, listed under Later, never asked about.
    expect(section(doc, "later")).toEqual([["Blog", '"Maybe a blog later"', ["S3"]]]);
    expect(section(doc, "waiting")).toEqual([]);
    expect(section(doc, "outOfScope")).toEqual([["Online payments", '"We don\'t want online payments"', ["S4"]]]);
    expect(section(doc, "added")).toEqual([]);
    expect(doc.questions).toHaveLength(7);
    const md = briefMarkdown(analysis, doc);
    expect(md).toContain("### Later / future phase\n- Blog — “Maybe a blog later” (S3)");
    expect(md).toContain("### Waiting on the client\n- None");
    expect(md).not.toContain("### Context from the client");
  });
});

describe("editing keeps provenance", () => {
  it("editing a client line keeps its source and marks it edited; editing back clears the tag", () => {
    const { doc } = run({ type: "editLine", id: "item:I2", text: "Online cake orders (pickup only)" });
    const line = doc.lines.find((l) => l.id === "item:I2")!;
    expect(line).toMatchObject({ text: "Online cake orders (pickup only)", sources: ["S2"], edited: true, userAdded: false });

    const back = run(
      { type: "editLine", id: "item:I2", text: "changed" },
      { type: "editLine", id: "item:I2", text: "Online cake ordering for pickup" },
    );
    expect(back.doc.lines.find((l) => l.id === "item:I2")?.edited).toBe(false);
    expect(back.edits.text).toEqual({});
  });

  it("toggles deliverables", () => {
    const { doc } = run({ type: "toggleLine", id: "item:I2" });
    expect(doc.lines.find((l) => l.id === "item:I2")?.checked).toBe(true);
    expect(run({ type: "toggleLine", id: "item:I2" }, { type: "toggleLine", id: "item:I2" }).doc.lines[1].checked).toBe(false);
  });

  it("added items go under Added by you, never into deliverables, and leave coverage alone", () => {
    const { doc } = run({ type: "addLine", text: "Instagram feed" });
    const added = doc.lines.filter((l) => l.section === "added");
    expect(added).toMatchObject([{ id: "user:U1", text: "Instagram feed", userAdded: true, sources: [], originalText: null }]);
    expect(doc.lines.filter((l) => l.section === "deliverables").map((l) => l.text)).not.toContain("Instagram feed");
    expect(analysis.coverage).toEqual({ num: 5, den: 10 });
  });

  it("user lines can be edited, toggled and deleted", () => {
    const { doc } = run(
      { type: "addLine", text: "Instagram feed" },
      { type: "editLine", id: "user:U1", text: "Instagram feed on home page" },
      { type: "toggleLine", id: "user:U1" },
    );
    expect(doc.lines.find((l) => l.id === "user:U1")).toMatchObject({ text: "Instagram feed on home page", checked: true });
    const deleted = run({ type: "addLine", text: "x" }, { type: "deleteLine", id: "user:U1" });
    expect(deleted.doc.lines.some((l) => l.userAdded)).toBe(false);
  });

  it("client lines are hidden, not deleted, and can be restored", () => {
    const hidden = run({ type: "hideLine", id: "item:I4" }, { type: "deleteLine", id: "item:I4" });
    expect(hidden.doc.lines.find((l) => l.id === "item:I4")).toMatchObject({ hidden: true });
    const restored = run({ type: "hideLine", id: "item:I4" }, { type: "restoreLine", id: "item:I4" });
    expect(restored.doc.lines.find((l) => l.id === "item:I4")?.hidden).toBe(false);
  });

  it("questions can be edited, removed and added", () => {
    const { doc } = run(
      { type: "editQuestion", id: "Q1", text: "Is there a launch event we should hit?" },
      { type: "removeQuestion", id: "Q7" },
      { type: "addQuestion", text: "Do you have a logo?" },
    );
    expect(doc.questions[0]).toMatchObject({ text: "Is there a launch event we should hit?", edited: true, priority: "High" });
    expect(doc.questions.map((q) => q.id)).not.toContain("Q7");
    expect(doc.questions.at(-1)).toMatchObject({ text: "Do you have a logo?", userAdded: true, priority: null });
  });
});

describe("copy", () => {
  it("brief markdown has headings, source refs and labels, and leaves hidden lines out", () => {
    const { doc, edits } = run(
      { type: "editLine", id: "item:I2", text: "Online cake orders" },
      { type: "toggleLine", id: "item:I2" },
      { type: "hideLine", id: "item:I4" },
      { type: "addLine", text: "Instagram feed" },
    );
    const md = briefMarkdown(analysis, doc, { edits });
    expect(md).toMatch(/^# Website for bakery\n\n\d+ \w+ \d{4} · 2 of 10 decisions settled · 7 questions open\n\n## Summary\n/);
    expect(md).toContain('- [x] Online cake orders — client said: “Customers should be able to order cakes online for pickup” (S2) [Set by you]');
    expect(md).toContain("- Visual style: modern — Unclear · Vague: “modern” (S1)");
    expect(md).toContain("### Out of scope\n- None");
    expect(md).toContain("- [ ] Instagram feed [Added by you]");
    expect(md).toContain('## Questions for the client\n1. What date does "ASAP" mean for you?');
  });

  it("client message lists the included questions, in rank order, without tags", () => {
    const { doc } = run({ type: "removeQuestion", id: "Q2" }, { type: "addQuestion", text: "Do you have a logo?" });
    const msg = clientMessage(doc);
    // Q2 removed, so the top 5 of the rest are Q1, Q3–Q6; the added question is included too.
    expect(msg.split("\n")).toEqual([
      "Hi! A few quick questions before we start:",
      '1. What date does "ASAP" mean for you?',
      "2. Which pages should the site have?",
      '3. What does "modern" mean to you? Are there sites you like?',
      "4. Who will provide the photos, text and prices?",
      "5. Do you already have a domain and hosting, or should I set them up?",
      "6. Do you have a logo?",
    ]);
    expect(msg).not.toMatch(/\[(High|Medium|Low|edited|Added by you)\]/);
  });
});

describe("question cap", () => {
  it("bakery: 7 questions, top 5 included by default", () => {
    const { doc } = run();
    expect(doc.questions).toHaveLength(7);
    expect(doc.questions.filter((q) => q.included).map((q) => q.text)).toEqual([
      'What date does "ASAP" mean for you?',
      "When someone places an order, how should you be notified: email, WhatsApp, or an admin page?",
      "Which pages should the site have?",
      'What does "modern" mean to you? Are there sites you like?',
      "Who will provide the photos, text and prices?",
    ]);
    expect(clientMessage(doc).split("\n")).toHaveLength(6);
  });

  it("the checkbox includes or excludes a question from the client message", () => {
    const { doc } = run({ type: "toggleQuestion", id: "Q6" }, { type: "toggleQuestion", id: "Q1" });
    expect(doc.questions.find((q) => q.id === "Q6")?.included).toBe(true);
    expect(doc.questions.find((q) => q.id === "Q1")?.included).toBe(false);
    const msg = clientMessage(doc);
    expect(msg).toContain("Do you already have a domain and hosting, or should I set them up?");
    expect(msg).not.toContain("ASAP");
  });

  it("user-added questions are included by default and can be excluded", () => {
    const added = run({ type: "addQuestion", text: "Do you have a logo?" });
    expect(added.doc.questions.at(-1)?.included).toBe(true);
    const excluded = run({ type: "addQuestion", text: "Do you have a logo?" }, { type: "toggleQuestion", id: "userq:U1" });
    expect(clientMessage(excluded.doc)).not.toContain("logo");
  });

  it("the brief lists only the questions ticked for the client message; the header counts every open one", () => {
    const md = briefMarkdown(analysis, run().doc);
    expect(md).toContain("· 7 questions open");
    const questions = md.slice(md.indexOf("## Questions for the client"), md.indexOf("## Original request"));
    expect(questions.match(/^\d+\. /gm)).toHaveLength(5);
    expect(questions).not.toContain("domain and hosting");
    expect(questions).not.toContain("consider the site finished");
  });
});

describe("source spans", () => {
  const quoteAt = (s: { start: number; end: number }) => BAKERY.slice(s.start, s.end);

  it("client lines carry their exact quote spans in the original request", () => {
    const { doc } = run();
    const byId = (id: string) => doc.lines.find((l) => l.id === id)!;
    expect(byId("overview:I1").spans.map(quoteAt)).toEqual(["We need a modern website for our bakery"]);
    expect(byId("item:I2").spans.map(quoteAt)).toEqual(["Customers should be able to order cakes online for pickup"]);
    expect(byId("tbc:visual_style").spans.map(quoteAt)).toEqual(["modern"]);
    expect(byId("item:I4").spans.map(quoteAt)).toEqual(["We don't want online payments"]);
  });

  it("Missing decisions and lines added by you have no spans", () => {
    const { doc } = run({ type: "addLine", text: "Instagram feed" });
    expect(doc.lines.find((l) => l.id === "tbc:pages")?.spans).toEqual([]);
    expect(doc.lines.find((l) => l.id === "user:U1")?.spans).toEqual([]);
  });

  it("questions point at their items' quotes; Missing-decision questions at nothing", () => {
    const { doc } = run({ type: "addQuestion", text: "Logo?" });
    expect(doc.questions[0].spans.map(quoteAt)).toEqual(["ASAP"]);
    expect(doc.questions.find((q) => q.text === "Which pages should the site have?")?.spans).toEqual([]);
    expect(doc.questions.at(-1)?.spans).toEqual([]);
  });
});

describe("sentences not used", () => {
  it("are listed under 'Sentences with no requirement', never turned into a question", async () => {
    const partial = { ...MODEL_OUTPUT, candidates: MODEL_OUTPUT.candidates.filter((c) => c.sentenceId !== "S3") };
    const a = await analyzeRequest(BAKERY, async () => JSON.stringify(partial), "m", new Date(2026, 11, 20));
    const doc = buildBriefDoc(a, EMPTY_EDITS);
    expect(doc.notUsed.map((n) => n.text)).toEqual(["Maybe a blog later."]);
    expect(doc.questions.some((x) => x.text.startsWith("Could you clarify"))).toBe(false);
    // Not a requirement, so not listed as one; the whole request is still in the document, word for word.
    expect(briefMarkdown(a, doc)).toContain("\nS3 Maybe a blog later.\n");
  });
});
