import { briefMarkdown } from "./brief-document";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildBrief } from "./brief";
import { buildBriefDoc, EMPTY_EDITS } from "./brief-doc";
import { briefStatus, createBrief, EMPTY_STORE } from "./briefs";
import { reasonLabels } from "./copy";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "./example";
import { retryTiming } from "./gemini";
import {
  addMatchResult,
  applyReplyAction,
  EMPTY_REPLIES,
  findContradictions,
  followUpFor,
  matchContext,
  NEW_TARGET,
  partSummary,
  passagesOf,
  withReplies,
  type ReplyState,
} from "./reply";
import { matchReply, type MatchOutput } from "./reply-match";
import type { Candidate } from "./schema";
import { splitSentences } from "./sentences";
import { STYLE_OPTIONS_FOLLOW_UP, VISUAL_STYLE_QUESTION } from "./style";
import type { AnalyzeResponse } from "./types";

/**
 * Round 2 fixtures (F1–F10) and the bakery regression, end to end: scripted
 * model output (extraction and match) through the whole code pipeline. No
 * Gemini calls. The scripted output is what the model is asked to return;
 * every assertion is about what code does with it.
 */

const DAY = new Date(2026, 11, 20);

type Row = [string, Candidate["decision"], Candidate["modality"], string, string];

function analysisOf(text: string, rows: Row[], vague: [string, string][] = []): AnalyzeResponse {
  const sentences = splitSentences(text);
  const candidates = rows.map(([label, decision, modality, sentenceId, quote]) => ({ label, decision, modality, sentenceId, quote }));
  const vagueTerms = vague.map(([term, sentenceId]) => ({ term, sentenceId }));
  const brief = buildBrief(text, sentences, { candidates, vagueTerms }, DAY);
  return { ...brief, sentences, meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "disabled" } };
}

type Match = MatchOutput["matches"][number];
const m = (questionId: string, sentenceId: string, quote: string, extra: Partial<Match> = {}): Match => ({
  questionId,
  sentenceId,
  quote,
  answer: quote,
  label: quote,
  modality: "required",
  status: "clear",
  contradicts: false,
  vagueTerms: [],
  ...extra,
});

async function run(a: AnalyzeResponse, reply: string, matches: Match[], state: ReplyState = EMPTY_REPLIES) {
  const call = vi.fn(async () => JSON.stringify({ matches }));
  const result = await matchReply(reply, matchContext(a, () => undefined), call, "m", state.sentences.length + 1, DAY);
  return { result, state: addMatchResult(state, a, reply, result) };
}

const qid = (a: AnalyzeResponse, decision: string) => a.questions.find((q) => q.decision === decision && !q.answeredIn)?.id;
const accept = (a: AnalyzeResponse, state: ReplyState, ...ids: string[]) =>
  withReplies(a, ids.reduce((s, id) => applyReplyAction(s, a, { type: "accept", id }), state));
const openQuestions = (a: AnalyzeResponse) => a.questions.filter((q) => !q.answeredIn);
const rowOf = (a: AnalyzeResponse, decision: string) => a.checklist.find((r) => r.decision === decision);

beforeEach(() => {
  vi.spyOn(retryTiming, "sleep").mockResolvedValue();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("regression: the bakery example and its sample reply", () => {
  const BAKERY = analysisOf(
    EXAMPLE_REQUEST,
    [
      ["Website for bakery", "project", "required", "S1", "We need a modern website for our bakery"],
      ["Online cake ordering for pickup", "online_ordering", "required", "S2", "Customers should be able to order cakes online for pickup"],
      ["Blog", "blog", "tentative", "S3", "Maybe a blog later"],
      ["Online payments", "payment", "excluded", "S4", "We don't want online payments"],
      ["Cash payment at the counter", "payment", "required", "S4", "we'll take cash at the counter"],
    ],
    [
      ["modern", "S1"],
      ["ASAP", "S1"],
    ],
  );

  it("the sample reply: 15 Jan Clear, WhatsApp order handling, 'modern I guess' Ambiguous, a payments conflict card, cash confirms, the cat not matched", async () => {
    const { state } = await run(BAKERY, SAMPLE_REPLY, [
      m(qid(BAKERY, "launch_date")!, "R1", "We'd like it live by 15 January", { modality: "preferred" }),
      m(qid(BAKERY, "order_handling")!, "R2", "Orders can come on WhatsApp", { label: "Orders via WhatsApp" }),
      m(qid(BAKERY, "pages")!, "R3", "Pages: home, menu, contact", { label: "Pages: home, menu, contact" }),
      m(qid(BAKERY, "visual_style")!, "R4", "Something modern I guess", { modality: "tentative", vagueTerms: ["modern"], status: "ambiguous" }),
      m("D:payment", "R5", "Actually we do want online payments after all", { label: "Online payments", contradicts: true, kind: "changes" }),
      m("D:payment", "R6", "Yes, cash at the counter is right", { label: "Cash payment at the counter", kind: "confirms" }),
    ]);
    const by = (s: string) => state.proposals.filter((p) => passagesOf(p).some((x) => x.sentenceId === s));
    expect(by("R1")[0]).toMatchObject({ decision: "launch_date", status: "Clear", parsedDate: "2027-01-15" });
    expect(by("R2")[0]).toMatchObject({ decision: "order_handling", status: "Clear" });
    expect(by("R4")[0]).toMatchObject({ decision: "visual_style", status: "Ambiguous" });
    const payment = by("R5")[0];
    expect(findContradictions(payment, BAKERY.items).map((i) => i.quote)).toEqual(["We don't want online payments"]);
    expect(by("R6").some((p) => p.state === "confirms")).toBe(true);
    expect(state.last?.unused).toEqual(["R7"]);

    // My briefs status chip on this state: before the reply "Questions to send"; with the reply's updates
    // decided (launch date accepted, the rest rejected) and questions still open, "Follow-up questions to send".
    const saved = createBrief(EMPTY_STORE, { request: EXAMPLE_REQUEST, analysis: BAKERY }, DAY, "bakery").brief;
    expect(briefStatus(saved).label).toBe("Questions to send");
    const launch = by("R1")[0].id;
    const decided = state.proposals
      .filter((p) => p.state === "pending")
      .reduce((s, p) => applyReplyAction(s, BAKERY, { type: p.id === launch ? "accept" : "reject", id: p.id }), state);
    expect(decided.proposals.some((p) => p.state === "pending")).toBe(false);
    expect(briefStatus({ ...saved, replies: decided, lastReplyAt: DAY.toISOString() }).label).toBe("Follow-up questions to send");
    expect(briefStatus({ ...saved, replies: state }).label).toMatch(/^\d+ updates to review$/);
  });

  it("the original analysis: questions in order, the order-handling question uses notification wording; the deferred blog is not asked about", () => {
    expect(BAKERY.questions.map((q) => q.text)).toEqual([
      'What date does "ASAP" mean for you?',
      "When someone places an order, how should you be notified: email, WhatsApp, or an admin page?",
      "Which pages should the site have?",
      'What does "modern" mean to you? Are there sites you like?',
      "Who will provide the photos, text and prices?",
      "Do you already have a domain and hosting, or should I set them up?",
      "What would make you consider the site finished?",
    ]);
    expect(BAKERY.items.find((i) => i.decision === "blog")).toMatchObject({ status: "Unclear", reasons: ['deferred: "later"'] });
  });
});

describe("F1: blog later", () => {
  const STUDIO = analysisOf("We need a website for our architecture studio. We don't need a blog.", [
    ["Studio website", "project", "required", "S1", "We need a website for our architecture studio"],
    ["Blog", "blog", "excluded", "S2", "We don't need a blog"],
  ]);
  const REPLY =
    "A blog might be useful after all. We could publish articles about our projects every month. " +
    "But let's not include it in the first version. Maybe add it later once the website is running.";

  it("ONE later proposal; the exclusion stays; 'might be useful' settles nothing", async () => {
    const { state } = await run(STUDIO, REPLY, [
      m("D:blog", "R1", "A blog might be useful after all", { modality: "tentative" }),
      m("D:blog", "R2", "We could publish articles about our projects every month", { modality: "tentative" }),
      m("D:blog", "R3", "let's not include it in the first version", { modality: "excluded", kind: "later" }),
      m("D:blog", "R4", "Maybe add it later once the website is running", { modality: "tentative", kind: "later" }),
    ]);
    expect(state.proposals.map((p) => [p.kind, p.label])).toEqual([["later", "Blog: not in version 1; possible after launch"]]);
    const after = accept(STUDIO, state, "P1");
    expect(after.items.filter((i) => i.decision === "blog").map((i) => [i.label, i.status])).toEqual([["Blog", "OutOfScope"]]);
    expect(after.items.some((i) => i.status === "Confirmed" && i.decision === "blog")).toBe(false);
    expect(rowOf(after, "blog")?.note).toBe("Not wanted");
  });

  it("live-shaped: the elaborating sentence joins the later group when the model links it or it names the blog", async () => {
    const later = [
      m("D:blog", "R1", "A blog might be useful after all", { modality: "tentative" }),
      m("D:blog", "R3", "let's not include it in the first version", { modality: "excluded", kind: "later" }),
      m("D:blog", "R4", "Maybe add it later once the website is running", { modality: "tentative", kind: "later" }),
    ];
    const linked = await run(STUDIO, REPLY, [
      ...later,
      m("D:blog", "R2", "We could publish articles about our projects every month", { kind: "refines", label: "Monthly project articles", modality: "tentative" }),
    ]);
    const named = await run(STUDIO, REPLY, [
      ...later,
      m("NEW", "R2", "We could publish articles about our projects every month", { label: "Monthly blog articles", modality: "tentative" }),
    ]);
    for (const { state } of [linked, named]) {
      expect(state.proposals.map((p) => [p.kind, p.label])).toEqual([["later", "Blog: not in version 1; possible after launch"]]);
      expect(passagesOf(state.proposals[0]).map((x) => x.sentenceId)).toEqual(["R1", "R2", "R3", "R4"]);
      expect(state.last?.unused).toEqual([]);
    }
  });

  it("live-shaped: a sentence the model left unmatched, or a new feature that does not name the blog, stays apart", async () => {
    const reply = `${REPLY} Our office moved to Pune last year.`;
    const { state } = await run(STUDIO, reply, [
      m("D:blog", "R1", "A blog might be useful after all", { modality: "tentative" }),
      m("NEW", "R2", "We could publish articles about our projects every month", { label: "Monthly project articles", modality: "tentative" }),
      m("D:blog", "R3", "let's not include it in the first version", { modality: "excluded", kind: "later" }),
      m("D:blog", "R4", "Maybe add it later once the website is running", { modality: "tentative", kind: "later" }),
    ]);
    expect(state.proposals.map((p) => [p.kind ?? "new", p.questionId])).toEqual([["later", "D:blog"], ["new", "NEW"]]);
    expect(passagesOf(state.proposals[0]).map((x) => x.sentenceId)).toEqual(["R1", "R3", "R4"]);
    expect(state.last?.unused).toEqual(["R5"]);
  });
});

describe("visual-style question: multiple choice", () => {
  const CAFE = analysisOf("We need a website for our cafe. It needs a menu page.", [
    ["Cafe website", "project", "required", "S1", "We need a website for our cafe"],
    ["Menu page", "pages", "required", "S2", "It needs a menu page"],
  ]);
  const style = () => qid(CAFE, "visual_style")!;

  it("never mentioned: the numbered question; a vague style word keeps the 'What does … mean' version", () => {
    expect(CAFE.questions.find((q) => q.decision === "visual_style")?.text).toBe(VISUAL_STYLE_QUESTION);
    const MODERN = analysisOf("We need a modern website for our cafe.", [["Cafe website", "project", "required", "S1", "We need a modern website for our cafe"]], [["modern", "S1"]]);
    expect(MODERN.questions.find((q) => q.decision === "visual_style")?.text).toBe('What does "modern" mean to you? Are there sites you like?');
  });

  it("'2' answers it: Clear, titled with the option; accepted, the question is answered", async () => {
    const { state } = await run(CAFE, "2", [m(style(), "R1", "2", { label: "2", answer: "2" })]);
    expect(state.proposals.map((p) => [p.status, p.label, p.answer])).toEqual([["Clear", "Visual style: warm and friendly", "Warm and friendly"]]);
    const after = accept(CAFE, state, "P1");
    expect(rowOf(after, "visual_style")?.state).toBe("Settled");
    expect(openQuestions(after).some((q) => q.decision === "visual_style")).toBe(false);
  });

  it("the option words answer it: 'Clean and minimal' is a choice, not a vague word", async () => {
    const { state } = await run(CAFE, "Clean and minimal, please.", [
      m(style(), "R1", "Clean and minimal", { label: "Clean and minimal style", vagueTerms: ["clean", "minimal"] }),
    ]);
    expect(state.proposals.map((p) => p.status)).toEqual(["Clear"]);
    expect(state.proposals[0].reasons, String(state.proposals[0].reasons)).toEqual(state.proposals[0].reasons.filter((r) => !r.startsWith("vague")));
  });

  it("'You decide' or '4': Partial, and the follow-up offers style options", async () => {
    for (const [reply, quote] of [["You decide.", "You decide"], ["4", "4"]]) {
      const { state } = await run(CAFE, reply, [m(style(), "R1", quote, { label: "Style left to you" })]);
      expect(state.proposals.map((p) => p.status), reply).toEqual(["Partial"]);
      expect(state.proposals[0].reasons.some((r) => r.startsWith("delegated: ")), reply).toBe(true);
      expect(followUpFor(state.proposals[0]), reply).toBe(STYLE_OPTIONS_FOLLOW_UP);
      const after = accept(CAFE, state, "P1");
      expect(openQuestions(after).find((q) => q.decision === "visual_style")?.text, reply).toBe(STYLE_OPTIONS_FOLLOW_UP);
    }
  });

  it("accepted answers are titled 'Visual style: <answer>' in Review, the Brief and the copied/downloaded Markdown", async () => {
    for (const [reply, extra, title] of [
      ["2", { label: "2", answer: "2" }, "Visual style: warm and friendly"],
      ["Clean and minimal, please.", { label: "Clean and minimal style", answer: "Clean and minimal" }, "Visual style: clean and minimal"],
      ["Like the Apple website, lots of white space.", { label: "Apple-like style", answer: "Like the Apple website, lots of white space" }, "Visual style: like the Apple website, lots of white space"],
    ] as const) {
      const { state } = await run(CAFE, reply, [m(style(), "R1", reply.replace(/[.!]$/, ""), extra)]);
      expect(state.proposals[0].label, reply).toBe(title);
      const after = accept(CAFE, state, "P1");
      expect(after.items.filter((i) => i.decision === "visual_style").map((i) => i.label), reply).toEqual([title]);
      const doc = buildBriefDoc(after, EMPTY_EDITS);
      expect(doc.lines.some((l) => l.text === title), reply).toBe(true);
      expect(briefMarkdown(after, doc), reply).toContain(title);
    }
  });

  it("a request for a recommendation keeps its own title", async () => {
    const { state } = await run(CAFE, "You decide.", [m(style(), "R1", "You decide", { label: "Style left to you" })]);
    expect(state.proposals[0].label).toBe("Visual style: recommendation requested");
  });

  it("a vague style word in a reply that names no option stays vague", async () => {
    const { state } = await run(CAFE, "Something modern.", [m(style(), "R1", "Something modern", { vagueTerms: ["modern"] })]);
    expect(state.proposals[0].status).not.toBe("Clear");
  });
});

describe("F2: refinement of a settled page", () => {
  it("'Also, the Projects page should have filters by category.' refines; never 'already settled'", async () => {
    const PORTFOLIO = analysisOf("We need a portfolio website. It needs a Projects page.", [
      ["Portfolio website", "project", "required", "S1", "We need a portfolio website"],
      ["Projects page", "pages", "required", "S2", "It needs a Projects page"],
    ]);
    const { state } = await run(PORTFOLIO, "Also, the Projects page should have filters by category.", [
      m("D:pages", "R1", "the Projects page should have filters by category", { kind: "refines", label: "Category filters on Projects page" }),
    ]);
    expect(state.proposals.map((p) => [p.kind, p.state, p.label])).toEqual([["refines", "pending", "Category filters on Projects page"]]);
    const after = accept(PORTFOLIO, state, "P1");
    expect(after.items.filter((i) => i.decision === "pages" && i.status === "Confirmed").map((i) => i.label)).toEqual([
      "Projects page",
      "Category filters on Projects page",
    ]);
  });
});

describe("F3: payments", () => {
  const STORE = analysisOf(
    "We need an online store for handmade jewellery. Customers should be able to browse products and purchase them. We need to discuss payment methods and delivery arrangements.",
    [
      ["Online jewellery store", "project", "required", "S1", "We need an online store for handmade jewellery"],
      ["Online product purchase", "online_ordering", "required", "S2", "Customers should be able to browse products and purchase them"],
      ["Payment methods", "payment", "tentative", "S3", "We need to discuss payment methods"],
      ["Delivery", "fulfilment", "required", "S3", "delivery arrangements"],
    ],
  );
  const REPLY = "For payments, UPI and cards would be good. Actually, let's keep cash on delivery too.";

  it("UPI, cards and cash on delivery: one Clear payment answer, no conflict; no payment question afterwards", async () => {
    const payment = qid(STORE, "payment")!;
    expect(payment).toBeDefined();
    const { state } = await run(STORE, REPLY, [
      m(payment, "R1", "UPI and cards would be good", { modality: "preferred", label: "UPI and card payments" }),
      m(payment, "R2", "let's keep cash on delivery too", { label: "Cash on delivery" }),
    ]);
    expect(state.proposals).toHaveLength(1);
    const p = state.proposals[0];
    expect(p).toMatchObject({ decision: "payment", status: "Clear" });
    expect(p.innerConflict).toBeUndefined();
    expect(findContradictions(p, STORE.items)).toEqual([]);
    const after = accept(STORE, state, "P1");
    expect(rowOf(after, "payment")?.state).toBe("Settled");
    expect(openQuestions(after).map((q) => q.decision)).not.toContain("payment");
    expect(openQuestions(after).find((q) => q.decision === "order_handling")?.text).toBe(
      "When someone places an order, how should you be notified: email, WhatsApp, or an admin page?",
    );
    // Delivery stays open: the area (and charges) are still to be settled.
    expect(openQuestions(after).find((q) => q.decision === "delivery_area")?.text).toBe("Which areas should delivery cover?");
  });
});

describe("F4: design feedback", () => {
  const FIRM = analysisOf(
    "We need a website for our architecture firm. It should look premium and modern, with neutral colours and large photos.",
    [
      ["Architecture firm website", "project", "required", "S1", "We need a website for our architecture firm"],
      ["Premium, modern look", "visual_style", "required", "S2", "It should look premium and modern"],
      ["Neutral colours and large photos", "visual_style", "required", "S2", "with neutral colours and large photos"],
    ],
    [["modern", "S2"], ["premium", "S2"]],
  );
  const REPLY =
    "I saw the first design. It's nice, but something feels off. It looks a little too corporate. " +
    "Can we make it feel more welcoming and less like a bank website? I liked the photographs, though. Those are good.";
  const LABEL = "More welcoming, less corporate; keep the photography";

  it("ONE refines on visual style from R2–R6; R1 is context; no question from R2; nothing invented", async () => {
    // Visual style is already settled in this request (neutral colours, large photos): the reply refines it.
    const visual = qid(FIRM, "visual_style") ?? "D:visual_style";
    const { state } = await run(FIRM, REPLY, [
      m(visual, "R1", "I saw the first design", { kind: "none" }),
      m(visual, "R2", "It's nice, but something feels off", { kind: "refines", label: LABEL, vagueTerms: ["nice"] }),
      m(visual, "R3", "It looks a little too corporate", { kind: "refines", label: LABEL }),
      m(visual, "R4", "Can we make it feel more welcoming and less like a bank website?", { kind: "refines", label: LABEL }),
      m(visual, "R5", "I liked the photographs, though", { kind: "refines", label: LABEL }),
      m(visual, "R6", "Those are good", { kind: "refines", label: LABEL }),
    ]);
    expect(state.proposals.map((p) => [p.kind, p.label, [...new Set(passagesOf(p).map((x) => x.sentenceId))]])).toEqual([
      ["refines", LABEL, ["R2", "R3", "R4", "R5", "R6"]],
    ]);
    expect(state.last?.unused).toEqual([]);
    const before = openQuestions(FIRM).map((q) => q.text);
    const after = accept(FIRM, state, "P1");
    const added = after.items.filter((i) => i.fromReply);
    expect(added.map((i) => i.label)).toEqual([LABEL]);
    expect(added.map((i) => i.label).join(" ")).not.toMatch(/colou?r|font|layout/i);
    // The existing visual-style question stays as it was; nothing new is asked about R2.
    expect(openQuestions(after).map((q) => q.text)).toEqual(before);
    expect(openQuestions(after).map((q) => q.text).join(" ")).not.toMatch(/nice|feels off/i);
  });
});

describe("F5: restaurant reservations", () => {
  const RESTAURANT = analysisOf(
    "We need a restaurant website. We don't want online ordering. Customers should call us to place orders.",
    [
      ["Restaurant website", "project", "required", "S1", "We need a restaurant website"],
      ["Online ordering", "online_ordering", "excluded", "S2", "We don't want online ordering"],
      ["Phone orders", "order_handling", "required", "S3", "Customers should call us to place orders"],
    ],
  );
  const REPLY =
    "We still don't want customers ordering directly through the website. But it would be nice if they could reserve tables online. " +
    "For now, reservations should just be requests. We'll call customers to confirm them.";
  const LABEL = "Online table reservation requests (staff call to confirm)";

  it("the analysis settles order handling by phone, with no order-handling question", () => {
    expect(rowOf(RESTAURANT, "order_handling")?.state).toBe("Settled");
    expect(RESTAURANT.questions.map((q) => q.decision)).not.toContain("order_handling");
  });

  it("online ordering is ruled out, so no 'Not needed yet' rows for its children (no delivery row)", () => {
    expect(RESTAURANT.checklist.filter((r) => r.state === "Dormant")).toEqual([]);
    expect(rowOf(RESTAURANT, "delivery_area")).toBeUndefined();
  });

  it("R1 confirms (no second Out-of-scope item); R2–R4 are ONE new reservation item", async () => {
    const { state } = await run(RESTAURANT, REPLY, [
      m("D:online_ordering", "R1", "We still don't want customers ordering directly through the website", { modality: "excluded", label: "Online ordering", kind: "confirms" }),
      m(NEW_TARGET, "R2", "it would be nice if they could reserve tables online", { modality: "preferred", label: LABEL, kind: "refines" }),
      m(NEW_TARGET, "R3", "reservations should just be requests", { label: LABEL, kind: "refines" }),
      m(NEW_TARGET, "R4", "We'll call customers to confirm them", { label: LABEL, kind: "refines" }),
    ]);
    expect(state.proposals.map((p) => [p.state, p.decision])).toEqual([
      ["confirms", "online_ordering"],
      ["pending", "other"],
    ]);
    const reservation = state.proposals[1];
    expect(reservation.label).toBe(LABEL);
    expect([...new Set(passagesOf(reservation).map((x) => x.sentenceId))]).toEqual(["R2", "R3", "R4"]);
    expect(reservation.status).toBe("Clear");
    const after = accept(RESTAURANT, state, "P2");
    expect(after.items.filter((i) => i.status === "OutOfScope")).toHaveLength(1);
    expect(after.items.filter((i) => i.fromReply).map((i) => [i.label, i.decision, i.status])).toEqual([[LABEL, "other", "Confirmed"]]);
    expect(after.checklist.map((r) => r.decision)).not.toContain("delivery_area");
  });
});

describe("F6: coaching registration with a condition and a fallback", () => {
  const COACHING = analysisOf(
    "We need a website for our coaching institute. Students should be able to view courses, faculty profiles and contact information.",
    [
      ["Coaching institute website", "project", "required", "S1", "We need a website for our coaching institute"],
      ["Courses, faculty profiles and contact pages", "pages", "required", "S2", "Students should be able to view courses, faculty profiles and contact information"],
    ],
  );
  const REPLY =
    "We'd like online registration, but only if students can pay the registration fee through UPI. " +
    "If UPI integration isn't possible, we'll continue with manual registration for now. " +
    "The course pages and faculty profiles are definitely required.";
  const LABEL = "Online registration with UPI fee payment";

  it("R1+R2 are ONE Partial conditional proposal with condition and fallback; R3 confirms; payment is triggered", async () => {
    const { state } = await run(COACHING, REPLY, [
      m(NEW_TARGET, "R1", "We'd like online registration, but only if students can pay the registration fee through UPI", { modality: "conditional", label: LABEL, status: "partial" }),
      m(NEW_TARGET, "R2", "If UPI integration isn't possible, we'll continue with manual registration for now", { modality: "conditional", label: LABEL, status: "partial" }),
      m("D:pages", "R3", "The course pages and faculty profiles are definitely required", { label: "Courses, faculty profiles and contact pages", kind: "confirms" }),
    ]);
    const reg = state.proposals.find((p) => p.label === LABEL)!;
    expect(reg).toMatchObject({ status: "Partial", decision: "other" });
    expect(partSummary(reg)).toBe("Condition: students can pay the registration fee through UPI · Fallback: manual registration");
    expect(state.proposals.find((p) => p.decision === "pages")?.state).toBe("confirms");

    const after = accept(COACHING, state, reg.id);
    expect(rowOf(after, "payment")).toBeDefined();
    expect(after.questions.find((q) => q.id === `F${reg.id}`)?.text).toBe(
      "Shall I build online registration with UPI fee payment? If not, I'll keep manual registration.",
    );
    const decisions = [...after.checklist.map((r) => r.decision), ...openQuestions(after).map((q) => q.decision)];
    for (const d of ["online_ordering", "order_handling", "delivery_area"]) expect(decisions).not.toContain(d);
    // Done criteria is always active: never stated, so Missing, with its question.
    expect(rowOf(after, "done_criteria")).toMatchObject({ state: "Missing" });
    expect(openQuestions(after).find((q) => q.decision === "done_criteria")?.text).toBe("What would make you consider the site finished?");
  });
});

describe("F7: photography", () => {
  const PHOTO = analysisOf(
    "We need a website for our photography business. We need a gallery, About page, contact details and an enquiry form.",
    [
      ["Photography website", "project", "required", "S1", "We need a website for our photography business"],
      ["Gallery, About, contact and enquiry form", "pages", "required", "S2", "We need a gallery, About page, contact details and an enquiry form"],
    ],
  );
  const REPLY =
    "The gallery should have separate sections for weddings, portraits and events. Also, our Instagram is @lensandlight. " +
    "Please link it somewhere in the footer. We have already registered the domain lensandlight.in.";

  it("R1 refines the gallery; R2+R3 ONE Instagram item; R4 domain only, hosting follow-up; nothing about orders", async () => {
    const domain = qid(PHOTO, "domain_hosting")!;
    const { state } = await run(PHOTO, REPLY, [
      m("D:pages", "R1", "The gallery should have separate sections for weddings, portraits and events", { kind: "refines", label: "Gallery sections: weddings, portraits, events" }),
      m(NEW_TARGET, "R2", "our Instagram is @lensandlight", { label: "Instagram link (@lensandlight) in the footer" }),
      m(NEW_TARGET, "R3", "Please link it somewhere in the footer", { label: "Instagram link (@lensandlight) in the footer" }),
      m(domain, "R4", "We have already registered the domain lensandlight.in", { label: "Domain: already registered" }),
    ]);
    expect(state.proposals.map((p) => [p.kind ?? "answers", p.label, p.status])).toEqual([
      ["refines", "Gallery sections: weddings, portraits, events", "Clear"],
      ["answers", "Instagram link (@lensandlight) in the footer", "Clear"],
      ["answers", "Domain: already registered", "Partial"],
    ]);
    const after = accept(PHOTO, state, "P1", "P2", "P3");
    expect(openQuestions(after).find((q) => q.decision === "domain_hosting")?.text).toBe(
      "Your domain's sorted. Do you also have hosting, or should I set it up?",
    );
    const decisions = [...after.checklist.map((r) => r.decision), ...openQuestions(after).map((q) => q.decision)];
    for (const d of ["online_ordering", "order_handling", "payment", "delivery_area"]) expect(decisions).not.toContain(d);
    // Done criteria is always active: never stated, so Missing, with its question.
    expect(rowOf(after, "done_criteria")).toMatchObject({ state: "Missing" });
    expect(openQuestions(after).find((q) => q.decision === "done_criteria")?.text).toBe("What would make you consider the site finished?");
  });
});

describe("F8: domain bought, hosting delegated", () => {
  it("ONE Partial proposal 'Domain: already bought · Hosting: recommendation requested'; no 'Hosting setup'", async () => {
    const BAKERY = analysisOf("We need a website for our bakery.", [["Bakery website", "project", "required", "S1", "We need a website for our bakery"]]);
    const domain = qid(BAKERY, "domain_hosting")!;
    const { state } = await run(BAKERY, "We already bought sweetcrumbs.in, but I don't know anything about hosting. You can suggest what would be best.", [
      m(domain, "R1", "We already bought sweetcrumbs.in, but I don't know anything about hosting", { status: "partial" }),
      m(domain, "R2", "You can suggest what would be best", { label: "Hosting setup" }),
    ]);
    expect(state.proposals).toHaveLength(1);
    const p = state.proposals[0];
    expect(p.status).toBe("Partial");
    expect(partSummary(p)).toBe("Domain: already bought (R1) · Hosting: recommendation requested (R1, R2)");
    const after = accept(BAKERY, state, "P1");
    expect(after.items.map((i) => i.label)).not.toContain("Hosting setup");
    expect(after.items.filter((i) => i.status === "Confirmed").map((i) => i.label)).toEqual(["Domain: already bought"]);
  });
});

describe("F9: pay on collection", () => {
  it("payment Partial (timing known, method open) with the C3 follow-up, never 'What does that depend on?'", async () => {
    const SHOP = analysisOf("We need a website for our bakery. Customers can order cakes online for pickup.", [
      ["Bakery website", "project", "required", "S1", "We need a website for our bakery"],
      ["Online cake orders for pickup", "online_ordering", "required", "S2", "Customers can order cakes online for pickup"],
    ]);
    const payment = qid(SHOP, "payment")!;
    const { state } = await run(SHOP, "Customers can pay when they collect their orders.", [
      m(payment, "R1", "Customers can pay when they collect their orders"),
    ]);
    expect(state.proposals[0].status).toBe("Partial");
    const after = accept(SHOP, state, "P1");
    const texts = openQuestions(after).map((q) => q.text);
    expect(texts).toContain("For payment on collection, should customers pay by cash, card/UPI, or both?");
    expect(texts.join(" ")).not.toMatch(/depend/i);
  });
});

describe("F10: filler", () => {
  it("greetings, thanks and apologies are not listed and ask nothing; 'No blog.' is still handled", () => {
    const GYM = analysisOf("Hi! We need a website for our gym. No blog. Thanks so much! Sorry for the late reply.", [
      ["Gym website", "project", "required", "S2", "We need a website for our gym"],
      ["Blog", "blog", "excluded", "S3", "No blog"],
    ]);
    expect(GYM.notUsed).toEqual([]);
    expect(GYM.questions.map((q) => q.decision)).not.toContain("blog");
    expect(GYM.questions.map((q) => q.text).join(" ")).not.toMatch(/Hi!|Thanks|Sorry/);
    expect(rowOf(GYM, "blog")).toMatchObject({ state: "Settled", note: "Not wanted" });
    const doc = buildBriefDoc(GYM, EMPTY_EDITS);
    expect(doc.lines.filter((l) => l.section === "outOfScope").map((l) => l.text)).toEqual(["Blog"]);
  });

  it("in a reply too: filler is never 'not matched'", async () => {
    const GYM = analysisOf("We need a website for our gym.", [["Gym website", "project", "required", "S1", "We need a website for our gym"]]);
    const { state } = await run(GYM, "Hi! Thanks so much! Sorry for the late reply.", []);
    expect(state.last?.unused).toEqual([]);
    expect(reasonLabels([])).toEqual([]);
  });
});

describe("F11 (D7): customer accounts reconsidered", () => {
  const SHOP = analysisOf(
    "We need an online shop for our tea company. Customers should be able to order online. We don't need customer accounts.",
    [
      ["Tea shop website", "project", "required", "S1", "We need an online shop for our tea company"],
      ["Online ordering", "online_ordering", "required", "S2", "Customers should be able to order online"],
      ["Customer accounts", "other", "excluded", "S3", "We don't need customer accounts"],
    ],
  );
  const REPLY =
    "Customers should be able to order without creating an account. Actually, maybe they should register so they can track their orders. " +
    "But I don't want the checkout process to become complicated. Let's discuss this.";
  const QUOTES: [string, string][] = [
    ["R1", "Customers should be able to order without creating an account"],
    ["R2", "maybe they should register so they can track their orders"],
    ["R3", "I don't want the checkout process to become complicated"],
    ["R4", "Let's discuss this"],
  ];

  for (const [name, kinds] of [
    ["as the model is asked to mark it", ["confirms", "reopens", "reopens", "reopens"]],
    ["even when the model calls R1 'confirms' and the rest plain answers", ["confirms", "answers", "answers", "answers"]],
  ] as const) {
    it(`ONE reopens proposal R1–R4, not a confirms card, nothing unmatched (${name})`, async () => {
      expect(rowOf(SHOP, "other")?.state).toBe("Settled");
      const { state } = await run(
        SHOP,
        REPLY,
        QUOTES.map(([id, quote], i) => m("D:other", id, quote, { kind: kinds[i], modality: i === 1 ? "tentative" : "required", label: "Customer accounts" })),
      );
      expect(state.proposals).toHaveLength(1);
      const p = state.proposals[0];
      expect(p).toMatchObject({ kind: "reopens", state: "pending", label: "Customer accounts: client is reconsidering" });
      expect(p.status).not.toBe("Clear");
      expect([...new Set(passagesOf(p).map((x) => x.sentenceId))]).toEqual(["R1", "R2", "R3", "R4"]);
      expect(state.last?.unused).toEqual([]);
      expect(partSummary(p)).toBe(
        "Earlier decision: “We don't need customer accounts” (S3) · Reconsidering: “maybe they should register so they can track their orders” (R2) · " +
          "Constraint: “I don't want the checkout process to become complicated” (R3) · Client wants to discuss",
      );
    });
  }

  it("Accept: Unclear, not reversed; constraint kept; follow-up offers both ways; no account deliverable", async () => {
    const { state } = await run(
      SHOP,
      REPLY,
      QUOTES.map(([id, quote], i) => m("D:other", id, quote, { kind: i === 0 ? "confirms" : "reopens", label: "Customer accounts" })),
    );
    const after = accept(SHOP, state, "P1");
    expect(rowOf(after, "other")?.state).toBe("Unclear");
    expect(after.items.find((i) => i.label === "Customer accounts")?.status).toBe("OutOfScope");
    const added = after.items.filter((i) => i.fromReply);
    expect(added.map((i) => [i.label, i.status])).toEqual([["Customer accounts: client is reconsidering", "Unclear"]]);
    expect(reasonLabels(added[0].reasons)).toContain("Constraint: “I don't want the checkout process to become complicated” (R3)");
    expect(after.items.filter((i) => i.status === "Confirmed").map((i) => i.label).join(" ")).not.toMatch(/account|regist/i);
    expect(openQuestions(after).find((q) => q.decision === "other")?.text).toBe(
      "Would you prefer guest checkout with an order-tracking link, or optional customer accounts for order tracking?",
    );
  });

  it("Reject: the brief is unchanged", async () => {
    const { state } = await run(SHOP, REPLY, QUOTES.map(([id, quote]) => m("D:other", id, quote, { kind: "reopens" })));
    expect(withReplies(SHOP, applyReplyAction(state, SHOP, { type: "reject", id: "P1" }))).toEqual(SHOP);
  });
});

describe("new-requirement titles (F5 live)", () => {
  const RESTAURANT = analysisOf(
    "We need a restaurant website. We don't want online ordering. Customers should call us to place orders. We'd like a newsletter signup.",
    [
      ["Restaurant website", "project", "required", "S1", "We need a restaurant website"],
      ["Online ordering", "online_ordering", "excluded", "S2", "We don't want online ordering"],
      ["Phone orders", "order_handling", "required", "S3", "Customers should call us to place orders"],
      ["Newsletter signup", "other", "preferred", "S4", "We'd like a newsletter signup"],
    ],
  );
  const REPLY = "But it would be nice if they could reserve tables online.";
  const QUOTE = "it would be nice if they could reserve tables online";

  it("uses the model's readable label", async () => {
    const { state } = await run(RESTAURANT, REPLY, [m(NEW_TARGET, "R1", QUOTE, { label: "Online table reservations" })]);
    expect(state.proposals[0].label).toBe("Online table reservations");
  });

  it("never 'Something else' or another feature's title: falls back to the quote's first phrase", async () => {
    for (const label of ["other", "Something else", "", "other_feature"]) {
      const { state } = await run(RESTAURANT, REPLY, [m(NEW_TARGET, "R1", QUOTE, { label })]);
      expect(state.proposals[0].label).toBe("Reserve tables online");
    }
  });
});

describe("F6 live-shaped: the model splits the conditional feature", () => {
  const COACHING = analysisOf(
    "We need a website for our coaching institute. Students should be able to view courses, faculty profiles and contact information.",
    [
      ["Coaching institute website", "project", "required", "S1", "We need a website for our coaching institute"],
      ["Courses, faculty profiles and contact pages", "pages", "required", "S2", "Students should be able to view courses, faculty profiles and contact information"],
    ],
  );
  const REPLY =
    "We'd like online registration, but only if students can pay the registration fee through UPI. " +
    "If UPI integration isn't possible, we'll continue with manual registration for now. " +
    "The course pages and faculty profiles are definitely required.";

  it("condition and fallback groups merge into ONE Partial proposal; the payment trigger shows inside it; 'for now' is not vague", async () => {
    const { state } = await run(COACHING, REPLY, [
      m(NEW_TARGET, "R1", "We'd like online registration, but only if students can pay the registration fee through UPI", { modality: "conditional", label: "Online registration with UPI fee payment", status: "partial" }),
      m("D:payment", "R1", "students can pay the registration fee through UPI", { label: "UPI payment for registration fee" }),
      m(NEW_TARGET, "R2", "If UPI integration isn't possible, we'll continue with manual registration for now", { label: "Manual registration", vagueTerms: ["for now"] }),
      m("D:pages", "R3", "The course pages and faculty profiles are definitely required", { kind: "confirms" }),
    ]);
    const pending = state.proposals.filter((p) => p.state === "pending");
    expect(pending).toHaveLength(1);
    const p = pending[0];
    expect(p).toMatchObject({ label: "Online registration with UPI fee payment", status: "Partial", decision: "other" });
    expect([...new Set(passagesOf(p).map((x) => x.sentenceId))]).toEqual(["R1", "R2"]);
    expect(partSummary(p)).toBe(
      "Condition: students can pay the registration fee through UPI · Fallback: manual registration · Also activates: Payment (UPI)",
    );
    expect(p.reasons.join(" ")).not.toMatch(/vague/);
    expect(state.proposals.some((x) => x.decision === "payment")).toBe(false);
    expect(state.last?.unused).toEqual([]);

    const after = accept(COACHING, state, p.id);
    expect(rowOf(after, "payment")).toBeDefined();
  });
});

describe("'Agrees with' lists only items the reply's words overlap", () => {
  it("courses and faculty profiles: not contact information", async () => {
    const COACHING = analysisOf(
      "We need a website for our coaching institute. Students should be able to view courses, faculty profiles and contact information.",
      [
        ["Coaching institute website", "project", "required", "S1", "We need a website for our coaching institute"],
        ["Courses page", "pages", "required", "S2", "courses"],
        ["Faculty profiles", "pages", "required", "S2", "faculty profiles"],
        ["Contact information", "pages", "required", "S2", "contact information"],
      ],
    );
    const { state } = await run(COACHING, "The course pages and faculty profiles are definitely required.", [
      m("D:pages", "R1", "The course pages and faculty profiles are definitely required", { kind: "confirms" }),
    ]);
    const p = state.proposals[0];
    expect(p.state).toBe("confirms");
    expect(p.agreesWith?.map((e) => e.quote)).toEqual(["courses", "faculty profiles"]);
  });
});

describe("launch dates as intervals: refines, not a false conflict", () => {
  const site = (launch: string) =>
    analysisOf(`We need a website for our bakery. ${launch}`, [
      ["Bakery website", "project", "required", "S1", "We need a website for our bakery"],
      ["Launch", "launch_date", "required", "S2", launch.replace(/\.$/, "")],
    ]);
  const answer = (a: AnalyzeResponse, reply: string, extra: Partial<Match> = {}) =>
    run(a, reply, [m(qid(a, "launch_date") ?? "D:launch_date", "R1", reply.replace(/\.$/, ""), { label: "Launch date", ...extra })]);

  it("repro: 'by the end of January' then 'January 28th should work for launch': refines S2, Partial, asks to lock it in", async () => {
    const a = site("We'd like to launch by the end of January.");
    expect(a.items.find((i) => i.decision === "launch_date")?.status).toBe("Confirmed");
    const { state } = await answer(a, "January 28th should work for launch.", { kind: "changes", contradicts: true });
    const [p] = state.proposals;
    expect([p.kind, p.state, p.status, p.label, p.parsedDate]).toEqual(["refines", "pending", "Partial", "Launch: 28 Jan 2027", "2027-01-28"]);
    expect(p.narrows).toEqual([a.items.find((i) => i.sentenceId === "S2")!.id]);
    expect(findContradictions(p, a.items)).toEqual([]);
    expect(reasonLabels(p.reasons)).toContain('Tentative ("should work")');
    expect(followUpFor(p)).toBe("Shall I lock in 28 January as the launch date?");
    // Accepted while tentative: the earlier date stays as it is, and the lock-in question is asked.
    const after = accept(a, state, "P1");
    expect(after.items.find((i) => i.sentenceId === "S2")?.status).toBe("Confirmed");
    expect(openQuestions(after).find((q) => q.decision === "launch_date")?.text).toBe("Shall I lock in 28 January as the launch date?");
  });

  it("'end of January', 'sometime in January', 'by January 31' + 'January 28th it is': refines; accepted, both quotes kept", async () => {
    for (const launch of ["We'd like to launch by the end of January.", "We want to launch sometime in January.", "We need to launch by January 31."]) {
      const a = site(launch);
      const { state } = await answer(a, "January 28th it is.", { kind: "changes" });
      const [p] = state.proposals;
      expect([p.kind, p.status, p.label], launch).toEqual(["refines", "Clear", "Launch: 28 Jan 2027"]);
      const after = accept(a, state, "P1");
      const launchItems = after.items.filter((i) => i.decision === "launch_date");
      expect(launchItems.map((i) => [i.sentenceId, i.status]), launch).toEqual([
        ["S2", "Superseded"],
        ["R1", "Confirmed"],
      ]);
      expect(launchItems[0].reasons, launch).toContain("clarified by the client in R1");
      expect(launchItems[1].parsedDate, launch).toBe("2027-01-28");
      expect(rowOf(after, "launch_date")?.state, launch).toBe("Settled");
    }
  });

  it("mid June + June 15 refines; mid June + June 25 is a conflict", async () => {
    const a = site("We plan to launch in mid June.");
    expect(a.items.find((i) => i.decision === "launch_date")?.status).toBe("Confirmed");
    const inside = (await answer(a, "June 15 works.")).state.proposals[0];
    expect([inside.kind, findContradictions(inside, a.items).length]).toEqual(["refines", 0]);
    const outside = (await answer(a, "Let's launch on June 25.")).state.proposals[0];
    expect(outside.kind).toBe("changes");
    expect(findContradictions(outside, a.items).map((i) => i.sentenceId)).toEqual(["S2"]);
  });

  it("no overlap stays a conflict: 'January 28' then 'February 15'; a date after an earlier deadline", async () => {
    for (const [launch, reply] of [
      ["We want to launch on January 28.", "Let's launch on February 15."],
      ["We need to launch by the end of January.", "Let's launch on February 15."],
    ]) {
      const { state } = await answer(site(launch), reply, { kind: "refines" });
      expect([state.proposals[0].kind, state.proposals[0].narrows], launch).toEqual(["changes", undefined]);
    }
  });

  it("a preference and a hard limit in one passage are one item: target 28 Jan · latest 5 Feb, no conflict", async () => {
    const quote = "January 28 is ideal, but February 5 is the absolute latest";
    const a = site(`${quote}.`);
    const items = a.items.filter((i) => i.decision === "launch_date");
    expect(items.map((i) => [i.status, i.parsedDate, i.launch?.target, i.launch?.latest])).toEqual([["Confirmed", "2027-01-28", "2027-01-28", "2027-02-05"]]);
    const OPEN = analysisOf("We need a website for our bakery.", [["Bakery website", "project", "required", "S1", "We need a website for our bakery"]]);
    const { state } = await answer(OPEN, `${quote}.`);
    expect(state.proposals.map((p) => [p.status, p.label])).toEqual([["Clear", "Launch: target 28 Jan 2027 · latest 5 Feb 2027"]]);
    const after = accept(OPEN, state, "P1");
    expect(after.items.filter((i) => i.decision === "launch_date").length).toBe(1);
  });

  it("vague wording is unchanged: 'soon' stays Unclear", () => {
    const a = site("We want to launch soon.");
    expect(a.items.find((i) => i.decision === "launch_date")).toMatchObject({ status: "Unclear", reasons: expect.arrayContaining(["no concrete date"]) });
  });

  it("plain 'should' is not a hedge: 'Customers should be able to order cakes online' stays Confirmed", () => {
    const a = analysisOf("Customers should be able to order cakes online.", [["Online ordering", "online_ordering", "required", "S1", "Customers should be able to order cakes online"]]);
    expect(a.items[0].status).toBe("Confirmed");
  });

  it("a December analysis reads 'January' as next year", () => {
    const a = site("We'd like to launch by the end of January.");
    expect(a.items.find((i) => i.decision === "launch_date")?.launch?.latest).toBe("2027-01-31");
  });
});

describe("Hinglish cue words v1 (Latin script)", () => {
  const one = (text: string, decision: Candidate["decision"], modality: Candidate["modality"], label = "Blog") =>
    analysisOf(text, [[label, decision, modality, "S1", text.replace(/[.!]$/, "")]]).items[0];

  it("'Blog nahi chahiye' → Out of scope; so do 'bilkul nahi', 'zaroorat nahi', 'nahi' and 'mat dalo'", () => {
    for (const text of ["Blog nahi chahiye.", "Blog bilkul nahi.", "Blog ki zaroorat nahi.", "Blog nahi.", "Blog mat dalo."]) {
      expect(one(text, "blog", "excluded"), text).toMatchObject({ status: "OutOfScope", reasons: ["explicit exclusion"] });
    }
  });

  it("code never upgrades: 'nahi' with the model saying required is lowered, never Confirmed", () => {
    expect(one("Blog nahi chahiye.", "blog", "required")).toMatchObject({ status: "Unclear", reasons: ["negation in clause"] });
  });

  it("'shayad blog baad mein' → Deferred ('baad mein'), never asked about; each hedge quotes the word found", () => {
    const item = one("Shayad blog baad mein.", "blog", "tentative");
    expect(item.status).toBe("Unclear");
    expect(reasonLabels(item.reasons)).toEqual(["Deferred by client ('baad mein')"]);
    expect(reasonLabels(one("Blog abhi nahi.", "blog", "excluded").reasons)).toEqual(["Deferred by client ('abhi nahi')"]);
    for (const [text, word] of [
      ["Blog dekhte hain.", "dekhte hain"],
      ["Blog ho sakta hai.", "ho sakta hai"],
      ["Blog ka socha hai.", "socha hai"],
    ]) {
      expect(reasonLabels(one(text, "blog", "tentative").reasons), text).toContain(`Tentative ("${word}")`);
    }
  });

  it("word boundaries: 'format' is not 'mat'; an English 'yoga mat' is not a negative either", () => {
    expect(one("Please send the menu in PDF format.", "pages", "required", "Menu as PDF").status).toBe("Confirmed");
    expect(one("Add a product page for the yoga mat.", "pages", "required", "Yoga mat page").status).toBe("Confirmed");
    expect(one("Blog nahi chahiye.", "blog", "excluded").status).toBe("OutOfScope");
  });

  it("'pata nahi' means 'I don't know': undecided, never a refusal (like 'I don't know')", () => {
    const item = one("Hosting ka pata nahi.", "domain_hosting", "excluded", "Hosting");
    expect(item.status).toBe("Unclear");
    expect(item.reasons).toEqual(['unknown: "pata nahi"']);
  });
});
