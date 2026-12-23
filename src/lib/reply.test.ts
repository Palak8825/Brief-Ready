import { briefMarkdown } from "./brief-document";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnalyzeError, toPublicError } from "./analyze";
import { buildBrief } from "./brief";
import { buildBriefDoc, clientMessage, EMPTY_EDITS } from "./brief-doc";
import { ModelCallError, retryTiming } from "./gemini";
import {
  addMatchResult,
  applyReplyAction,
  combineStatuses,
  EMPTY_REPLIES,
  findContradictions,
  matchContext,
  NEW_TARGET,
  partSummary,
  passagesOf,
  paymentMethodQuestion,
  replyBase,
  replyLabel,
  withReplies,
  type MatchQuestion,
  type ReplyAction,
  type ReplyState,
} from "./reply";
import { formatMatchInput, matchReply, type MatchOutput } from "./reply-match";
import type { Candidate } from "./schema";
import { splitSentences } from "./sentences";
import type { BriefItem } from "./status";
import type { AnalyzeResponse } from "./types";
import { reasonLabels } from "./copy";

const DAY = new Date(2026, 11, 20); // 20 Dec 2026

function analysisOf(text: string, rows: [string, Candidate["decision"], Candidate["modality"], string, string][], vague: [string, string][] = []): AnalyzeResponse {
  const sentences = splitSentences(text);
  const candidates = rows.map(([label, decision, modality, sentenceId, quote]) => ({ label, decision, modality, sentenceId, quote }));
  const vagueTerms = vague.map(([term, sentenceId]) => ({ term, sentenceId }));
  const brief = buildBrief(text, sentences, { candidates, vagueTerms }, DAY);
  return { ...brief, sentences, meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "disabled" } };
}

const BAKERY = analysisOf(
  "We need a modern website for our bakery ASAP. Customers should be able to order cakes online for pickup. " +
    "Maybe a blog later. We don't want online payments, we'll take cash at the counter.",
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

const YOGA = analysisOf(
  "We need a simple site for our yoga studio by 15 January. Add online payments. Actually, no online payments please. " +
    "Payments are not a priority anyway.",
  [
    ["Yoga studio website", "project", "required", "S1", "We need a simple site for our yoga studio"],
    ["Launch by 15 January", "launch_date", "required", "S1", "by 15 January"],
    ["Online payments", "payment", "required", "S2", "Add online payments"],
    ["Online payments", "payment", "excluded", "S3", "no online payments please"],
    ["Payments priority", "payment", "weak_negative", "S4", "Payments are not a priority anyway"],
  ],
  [["simple", "S1"]],
);

const context = (a: AnalyzeResponse): MatchQuestion[] => matchContext(a, () => undefined);
const questionId = (a: AnalyzeResponse, decision: string) => a.questions.find((q) => q.decision === decision)!.id;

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
const fakeModel = (matches: Match[]) => vi.fn(async () => JSON.stringify({ matches }));

async function run(a: AnalyzeResponse, reply: string, matches: Match[], state: ReplyState = EMPTY_REPLIES) {
  const result = await matchReply(reply, context(a), fakeModel(matches), "m", state.sentences.length + 1, DAY);
  return { result, state: addMatchResult(state, a, reply, result) };
}

const LAUNCH = questionId(BAKERY, "launch_date");
const ORDERS = questionId(BAKERY, "order_handling");
const PAGES = questionId(BAKERY, "pages");
const VISUAL = questionId(BAKERY, "visual_style");

// Retries wait 1–1.5s for real; tests skip the wait.
beforeEach(() => {
  vi.spyOn(retryTiming, "sleep").mockResolvedValue();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("matching", () => {
  it("1. one reply clearly answers one open question", async () => {
    const { result } = await run(BAKERY, "15 January works for us.", [m(LAUNCH, "R1", "15 January works for us")]);
    expect(result.sentences.map((s) => s.id)).toEqual(["R1"]);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]).toMatchObject({ questionId: LAUNCH, decision: "launch_date", status: "Clear", parsedDate: "2027-01-15", sentenceId: "R1" });
  });

  it("2. one reply answers several questions, and one passage may serve two", async () => {
    const reply = "Launch on 15 January. Orders should come to our email and Anna handles them.";
    const { result } = await run(BAKERY, reply, [
      m(LAUNCH, "R1", "Launch on 15 January"),
      m(ORDERS, "R2", "Orders should come to our email and Anna handles them"),
      m(VISUAL, "R1", "Launch on 15 January", { status: "ambiguous" }),
    ]);
    expect(result.proposals.map((p) => [p.questionId, p.sentenceId, p.status])).toEqual([
      [LAUNCH, "R1", "Clear"],
      [ORDERS, "R2", "Clear"],
      [VISUAL, "R1", "Ambiguous"],
    ]);
  });

  it("3. a partial answer: the model's own Partial, and code downgrading tentative and dateless wording", async () => {
    const reply = "Maybe next month. We want a few pages.";
    const { result } = await run(BAKERY, reply, [
      m(LAUNCH, "R1", "Maybe next month"),
      m(PAGES, "R2", "We want a few pages", { status: "partial" }),
    ]);
    expect(result.proposals[0]).toMatchObject({ modelStatus: "Clear", status: "Partial" });
    expect(result.proposals[0].reasons).toEqual(expect.arrayContaining(['tentative wording: "maybe"', "no concrete date"]));
    expect(result.proposals[0].parsedDate).toBeUndefined();
    expect(result.proposals[1]).toMatchObject({ modelStatus: "Partial", status: "Partial" });
  });

  it("4. an ambiguous answer: 'ASAP again' stays Ambiguous even when the model says clear", async () => {
    const { result } = await run(BAKERY, "ASAP again, honestly.", [m(LAUNCH, "R1", "ASAP again")]);
    expect(result.proposals[0]).toMatchObject({ modelStatus: "Clear", status: "Ambiguous" });
    expect(result.proposals[0].reasons).toContain('vague: "asap"');
  });

  it("code never raises the model's status", async () => {
    const { result } = await run(BAKERY, "15 January works for us.", [m(LAUNCH, "R1", "15 January works for us", { status: "ambiguous" })]);
    expect(result.proposals[0].status).toBe("Ambiguous");
  });

  it("5. questions the reply doesn't address are listed as unanswered", async () => {
    const { result } = await run(BAKERY, "15 January works for us.", [m(LAUNCH, "R1", "15 January works for us")]);
    expect(result.unanswered).toContain(PAGES);
    expect(result.unanswered).toContain(ORDERS);
    expect(result.unanswered).not.toContain(LAUNCH);
  });

  it("6. unrelated information produces no proposal and is listed as not matched; a match to an unknown question is unverified", async () => {
    const reply = "Our cat is called Biscuit. 15 January works.";
    const { result, state } = await run(BAKERY, reply, [m(LAUNCH, "R2", "15 January works"), m("Q99", "R1", "Our cat is called Biscuit")]);
    expect(state.last?.unused).toEqual(["R1"]);
    expect(result.proposals.map((p) => p.sentenceId)).toEqual(["R2"]);
    expect(result.unverified).toEqual([expect.objectContaining({ questionId: "Q99", reason: "unknown_question" })]);
  });

  it("7. a reply that contradicts an earlier statement is detected by code", async () => {
    const payment = questionId(YOGA, "payment");
    const { state } = await run(YOGA, "We do want online payments now.", [
      m(payment, "R1", "We do want online payments now", { contradicts: true }),
    ]);
    const conflicts = findContradictions(state.proposals[0], withReplies(YOGA, state).items);
    expect(conflicts.map((i) => [i.sentenceId, i.status])).toEqual([["S3", "OutOfScope"]]);
  });

  it("matches against every open question: unticked and removed ones too, never answered ones", () => {
    const ids = context(BAKERY).filter((q) => !q.settled && !q.dormant && !q.isNew).map((q) => q.id);
    expect(ids).toEqual(BAKERY.questions.filter((q) => q.decision).map((q) => q.id));
    expect(ids.length).toBeGreaterThan(5); // more than the 5 ticked by default
  });

  it("also sends settled decisions, marked settled, with their current evidence", () => {
    const settled = context(BAKERY).filter((q) => q.settled);
    expect(settled.map((q) => q.id)).toEqual(["D:online_ordering", "D:payment"]);
    expect(settled.find((q) => q.id === "D:payment")).toMatchObject({
      decision: "payment",
      state: "Settled",
      evidence: [
        { sentenceId: "S4", quote: "We don't want online payments", status: "OutOfScope" },
        { sentenceId: "S4", quote: "we'll take cash at the counter", status: "Confirmed" },
      ],
    });
  });

  it("D1: also sends every other decision (dormant or not in the brief yet) and a NEW entry, none of them 'unanswered'", async () => {
    const ctx = context(BAKERY);
    // The blog was deferred ("Maybe a blog later"): no question, but a reply can still answer or reopen it.
    // Done criteria is always active now: an open question (Missing), not a dormant entry.
    expect(ctx.filter((q) => q.dormant).map((q) => q.id)).toEqual(["D:delivery_area", "D:blog", "D:analytics"]);
    expect(ctx.find((q) => q.decision === "done_criteria")).toMatchObject({ state: "Missing", text: "What would make you consider the site finished?" });
    expect(ctx.find((q) => q.id === "D:delivery_area")).toMatchObject({ state: "Dormant", evidence: [] });
    expect(ctx.at(-1)).toMatchObject({ id: NEW_TARGET, decision: "other", isNew: true });
    expect(formatMatchInput(ctx, [])).toContain("D:delivery_area [delivery_area] NOT YET IN BRIEF");
    const { result } = await run(BAKERY, "15 January works for us.", [m(LAUNCH, "R1", "15 January works for us")]);
    expect(result.unanswered).not.toContain(NEW_TARGET);
    expect(result.unanswered.filter((id) => id.startsWith("D:"))).toEqual([]);
  });

  it("D1: new requirements group by the item they name, never into one proposal", async () => {
    const reply = "Please add an Instagram link in the footer. Our handle is @sweetcrumbs. We'd also like gift cards.";
    const { result } = await run(BAKERY, reply, [
      m(NEW_TARGET, "R1", "Please add an Instagram link in the footer", { label: "Instagram link in the footer" }),
      m(NEW_TARGET, "R2", "Our handle is @sweetcrumbs", { label: "Instagram link in the footer" }),
      m(NEW_TARGET, "R3", "We'd also like gift cards", { label: "Gift cards" }),
    ]);
    expect(result.proposals.map((p) => [p.label, p.decision, passagesOf(p).map((x) => x.sentenceId)])).toEqual([
      ["Instagram link in the footer", "other", ["R1", "R2"]],
      ["Gift cards", "other", ["R3"]],
    ]);
  });

  it("sends the wording the client saw when the freelancer edited a question", () => {
    const ctx = matchContext(BAKERY, (id) => (id === LAUNCH ? "When should the site go live?" : undefined));
    expect(ctx.find((q) => q.id === LAUNCH)?.text).toBe("When should the site go live?");
  });

  it("numbers reply sentences after earlier replies (R…, never S…)", async () => {
    const first = await run(BAKERY, "15 January works for us.", [m(LAUNCH, "R1", "15 January works for us")]);
    const second = await run(BAKERY, "Hi again. Anna takes the orders.", [m(ORDERS, "R3", "Anna takes the orders")], first.state);
    expect(second.state.sentences.map((s) => s.id)).toEqual(["R1", "R2", "R3"]);
    expect(second.state.proposals.map((p) => [p.id, p.sentenceId, p.round])).toEqual([
      ["P1", "R1", 1],
      ["P2", "R3", 2],
    ]);
  });
});

describe("reply titles", () => {
  const item = (over: Partial<BriefItem>): BriefItem => ({
    id: "I1", label: "Online payments", decision: "payment", modality: "excluded", status: "OutOfScope", reasons: [],
    sentenceId: "S4", quote: "q", clause: "q", offsets: { start: 0, end: 1 }, clauseOffsets: { start: 0, end: 1 }, ...over,
  });

  it("keeps a label that reads as a title", () => {
    expect(replyLabel({ label: " Launch on 15 January ", decision: "launch_date" }, [])).toBe("Launch on 15 January");
  });

  it.each(["payment", "launch_date", "online_ordering", "", "  ", "Which payment methods do you want?"])(
    "never uses %j: the matched item's label first, else the decision's name",
    (label) => {
      expect(replyLabel({ label, decision: "payment" }, [item({})])).toBe("Online payments");
      expect(replyLabel({ label, decision: "payment" }, [])).toBe("Payment");
    },
  );

  it("skips items code derived from a vague word, and rejected ones", () => {
    const derived = item({ label: 'Launch date: "ASAP"', decision: "launch_date", status: "Unclear", derivedFrom: "I0" });
    const rejected = item({ label: "Online stuff", status: "Rejected" });
    expect(replyLabel({ label: "launch_date", decision: "launch_date" }, [derived])).toBe("Launch date");
    expect(replyLabel({ label: "payment", decision: "payment" }, [rejected])).toBe("Payment");
  });
});

describe("settled decisions", () => {
  const act = (state: ReplyState, action: ReplyAction) => applyReplyAction(state, BAKERY, action);

  it("'Actually we do want online payments' after 'We don't want online payments' is a conflict, applied only by choice", async () => {
    const { result, state } = await run(BAKERY, "Actually we do want online payments.", [
      m("D:payment", "R1", "Actually we do want online payments", { label: "Online payments" }),
    ]);
    expect(result.unanswered).not.toContain("D:payment");
    const p = state.proposals[0];
    expect(p).toMatchObject({ settled: true, state: "pending", status: "Clear" });
    expect(findContradictions(p, BAKERY.items).map((i) => [i.sentenceId, i.quote])).toEqual([["S4", "We don't want online payments"]]);
    // Nothing changes until the freelancer chooses; Accept alone is refused.
    expect(withReplies(BAKERY, state)).toEqual(BAKERY);
    expect(act(state, { type: "accept", id: "P1" })).toBe(state);
    expect(withReplies(BAKERY, act(state, { type: "keepOriginal", id: "P1" }))).toEqual(BAKERY);
    const used = withReplies(BAKERY, act(state, { type: "useReply", id: "P1" }));
    expect(used.items.find((i) => i.quote === "We don't want online payments")).toMatchObject({ status: "Superseded", supersededBy: "RP1" });
    expect(used.items.find((i) => i.quote === "we'll take cash at the counter")?.status).toBe("Confirmed");
  });

  it("'Yes, cash at the counter is right' confirms the existing decision: information only", async () => {
    const { state } = await run(BAKERY, "Yes, cash at the counter is right.", [
      m("D:payment", "R1", "cash at the counter is right", { label: "Cash at the counter" }),
    ]);
    expect(state.proposals[0]).toMatchObject({
      state: "confirms",
      agreesWith: [{ sentenceId: "S4", quote: "we'll take cash at the counter" }],
    });
    expect(state.last?.unused).toEqual([]);
    expect(withReplies(BAKERY, state)).toEqual(BAKERY);
    for (const type of ["accept", "useReply", "reject", "keepOriginal"] as const) {
      expect(act(state, { type, id: "P1" })).toBe(state);
    }
  });

  it("an answer to a settled decision that neither conflicts nor clearly agrees is dropped and listed as not matched", async () => {
    const { state } = await run(BAKERY, "We'll print paper receipts.", [m("D:payment", "R1", "We'll print paper receipts")]);
    expect(state.proposals).toEqual([]);
    expect(state.last?.unused).toEqual(["R1"]);
    expect(withReplies(BAKERY, state)).toEqual(BAKERY);
  });

  it("D7: a hedged answer on a settled decision ('Maybe we'll take cash') reopens it; nothing applies until Accept", async () => {
    const { state } = await run(BAKERY, "Maybe we'll take cash.", [m("D:payment", "R1", "Maybe we'll take cash")]);
    expect(state.proposals.map((p) => [p.kind, p.state])).toEqual([["reopens", "pending"]]);
    expect(state.last?.unused).toEqual([]);
    expect(withReplies(BAKERY, state)).toEqual(BAKERY);
  });

  it("a decision settled by an accepted reply answer is matched as settled next time", async () => {
    const { state } = await run(BAKERY, "Launch on 15 January.", [m(LAUNCH, "R1", "Launch on 15 January")]);
    const after = withReplies(BAKERY, applyReplyAction(state, BAKERY, { type: "accept", id: "P1" }));
    const ctx = matchContext(after, () => undefined);
    expect(ctx.find((q) => q.id === LAUNCH)).toBeUndefined();
    expect(ctx.find((q) => q.id === "D:launch_date")?.evidence.map((e) => e.sentenceId)).toEqual(["R1"]);
  });

  it("a hedged answer ('I think', 'probably', 'I suppose', 'not sure') is Partial, never Clear", async () => {
    for (const [reply, quote, word] of [
      ["I think 15 January.", "I think 15 January", "I think"],
      ["Probably 15 January.", "Probably 15 January", "probably"],
      ["15 January, I suppose.", "15 January, I suppose", "I suppose"],
      ["Not sure, maybe 15 January.", "Not sure, maybe 15 January", "not sure"],
    ]) {
      const { result } = await run(BAKERY, reply, [m(LAUNCH, "R1", quote)]);
      expect(result.proposals[0], reply).toMatchObject({ modelStatus: "Clear", status: "Partial" });
      expect(result.proposals[0].reasons, reply).toContain(`tentative wording: "${word}"`);
    }
  });

  it("reason de-dup in replies: no Vague “guess” beside Tentative (\"I guess\"); the status stays as before", async () => {
    const visual = await run(BAKERY, "For the look, something modern I guess.", [
      m(VISUAL, "R1", "something modern I guess", { vagueTerms: ["modern", "guess"] }),
    ]);
    expect(visual.result.proposals[0].reasons).toEqual(['tentative wording: "I guess"', 'vague: "modern"']);
    expect(visual.result.proposals[0].status).toBe("Ambiguous");

    // Only the hedge word was flagged vague: still Ambiguous, as when "Vague: guess" was listed.
    const launch = await run(BAKERY, "15 January, I guess.", [m(LAUNCH, "R1", "15 January, I guess", { vagueTerms: ["guess"] })]);
    expect(launch.result.proposals[0].reasons).toEqual(['tentative wording: "I guess"']);
    expect(launch.result.proposals[0].status).toBe("Ambiguous");
  });

  it("'after all' no longer makes a reply answer Partial", async () => {
    const payment = questionId(YOGA, "payment");
    const { result } = await run(YOGA, "We do want online payments after all.", [m(payment, "R1", "We do want online payments after all")]);
    expect(result.proposals[0]).toMatchObject({ status: "Clear", itemStatus: "Confirmed" });
  });
});

describe("evidence", () => {
  it("8. an exact quote is accepted (curly vs straight apostrophes and spacing are the only leeway)", async () => {
    const { result } = await run(BAKERY, "We’ll launch on  15 January.", [m(LAUNCH, "R1", "We'll launch on 15 January")]);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].quote).toBe("We’ll launch on  15 January");
  });

  it("9. a paraphrased quote is rejected", async () => {
    const { result } = await run(BAKERY, "15 January works for us.", [m(LAUNCH, "R1", "Launch is on 15 January")]);
    expect(result.proposals).toEqual([]);
    expect(result.unverified).toEqual([expect.objectContaining({ reason: "quote_not_in_sentence" })]);
  });

  it("10. a quote absent from the reply is rejected, and so is an empty one", async () => {
    const { result } = await run(BAKERY, "15 January works for us.", [m(PAGES, "R1", "We want a shop page"), m(LAUNCH, "R1", "  ")]);
    expect(result.proposals).toEqual([]);
    expect(result.unverified.map((u) => u.reason)).toEqual(["quote_not_in_sentence", "quote_not_in_sentence"]);
  });

  it("11. a quote cited from the wrong passage is rejected", async () => {
    const { result } = await run(BAKERY, "Hello there. 15 January works for us.", [m(LAUNCH, "R1", "15 January works for us")]);
    expect(result.proposals).toEqual([]);
    expect(result.unverified[0]).toMatchObject({ sentenceId: "R1", reason: "quote_not_in_sentence" });
    const missing = await run(BAKERY, "15 January works for us.", [m(LAUNCH, "R7", "15 January works for us")]);
    expect(missing.result.unverified[0].reason).toBe("sentence_not_found");
  });

  it("12. invalid model output is a safe error, never a proposal; provider errors map to safe messages", async () => {
    const q = context(BAKERY);
    await expect(matchReply("15 January.", q, vi.fn(async () => "not json"), "m")).rejects.toMatchObject({ status: 502 });
    const wrong = vi.fn(async () => JSON.stringify({ matches: [{ questionId: LAUNCH, status: "sure" }] }));
    await expect(matchReply("15 January.", q, wrong, "m")).rejects.toBeInstanceOf(AnalyzeError);
    const quota = vi.fn(async (): Promise<string> => {
      throw new ModelCallError("quota", 429);
    });
    const error = await matchReply("15 January.", q, quota, "m").catch((e: unknown) => e);
    expect(toPublicError(error)).toMatchObject({ status: 429, message: "Free AI quota reached for this minute. Try again in about a minute." });
  });

  it("makes exactly one model call per reply", async () => {
    const call = fakeModel([]);
    const result = await matchReply("15 January.", context(BAKERY), call, "m");
    expect(call).toHaveBeenCalledTimes(1);
    expect(result.meta.retries).toBe(0);
  });

  it("retries once on 503: success the second time is a normal result; twice is the busy error", async () => {
    const ok = JSON.stringify({ matches: [] });
    const once = vi.fn<(prompt: string) => Promise<string>>()
      .mockRejectedValueOnce(new ModelCallError("upstream", 503))
      .mockResolvedValueOnce(ok);
    const result = await matchReply("15 January.", context(BAKERY), once, "m");
    expect(once).toHaveBeenCalledTimes(2);
    expect(result.meta.retries).toBe(1);

    const twice = vi.fn(async (): Promise<string> => {
      throw new ModelCallError("upstream", 503);
    });
    const error = await matchReply("15 January.", context(BAKERY), twice, "m").catch((e: unknown) => e);
    expect(twice).toHaveBeenCalledTimes(2);
    expect(toPublicError(error)).toMatchObject({ status: 503, message: "AI service is busy, try again shortly" });
  });
});

describe("acceptance", () => {
  async function twoProposals() {
    return (
      await run(BAKERY, "Launch on 15 January. Orders come by email to Anna.", [
        m(LAUNCH, "R1", "Launch on 15 January", { label: "Launch on 15 January" }),
        m(ORDERS, "R2", "Orders come by email to Anna", { label: "Orders by email to Anna" }),
      ])
    ).state;
  }
  const act = (state: ReplyState, action: ReplyAction, a = BAKERY) => applyReplyAction(state, a, action);

  it("13. accepting a proposal updates only its own decision", async () => {
    const state = act(await twoProposals(), { type: "accept", id: "P1" });
    const after = withReplies(BAKERY, state);
    const before = new Map(BAKERY.checklist.map((r) => [r.decision, r]));
    for (const row of after.checklist) {
      if (row.decision === "launch_date") expect(row.state).toBe("Settled");
      else expect(row).toEqual(before.get(row.decision));
    }
    expect(after.resolution.num).toBe(BAKERY.resolution.num + 1);
    expect(after.items.filter((i) => i.fromReply).map((i) => [i.id, i.status, i.sentenceId])).toEqual([["RP1", "Confirmed", "R1"]]);
    expect(after.questions.find((q) => q.id === LAUNCH)?.answeredIn).toBe("R1");
  });

  it("14. rejecting a proposal changes nothing, and it can never be applied later", async () => {
    const state = act(await twoProposals(), { type: "reject", id: "P1" });
    expect(withReplies(BAKERY, state)).toEqual(BAKERY);
    for (const type of ["accept", "useReply", "keepOpen"] as const) {
      expect(act(state, { type, id: "P1" })).toBe(state);
    }
  });

  it("15. accepting one proposal leaves the others pending", async () => {
    const state = act(await twoProposals(), { type: "accept", id: "P1" });
    expect(state.proposals.map((p) => p.state)).toEqual(["accepted", "pending"]);
  });

  it("16. an unanswered question stays open, with its priority and inclusion unchanged", async () => {
    const state = act(await twoProposals(), { type: "accept", id: "P1" });
    const after = withReplies(BAKERY, state);
    const pages = after.questions.find((q) => q.id === PAGES)!;
    expect(pages).toEqual(BAKERY.questions.find((q) => q.id === PAGES));
    const doc = buildBriefDoc(after, EMPTY_EDITS);
    const docBefore = buildBriefDoc(BAKERY, EMPTY_EDITS);
    expect(doc.questions.find((q) => q.id === PAGES)).toEqual(docBefore.questions.find((q) => q.id === PAGES));
    // The answered question leaves the client message; the others keep their inclusion.
    expect(doc.questions.find((q) => q.id === LAUNCH)).toMatchObject({ included: false, answeredIn: "R1" });
    for (const q of doc.questions.filter((q) => q.id !== LAUNCH)) {
      expect(q.included).toBe(docBefore.questions.find((x) => x.id === q.id)?.included);
    }
    expect(clientMessage(doc)).not.toContain("ASAP");
  });

  it("17. the original client evidence is kept after acceptance, beside the reply's", async () => {
    const state = act(await twoProposals(), { type: "accept", id: "P1" });
    const after = withReplies(BAKERY, state);
    // Every original item is still there with its own words and source; the vague "ASAP" one is marked clarified.
    for (const original of BAKERY.items) {
      expect(after.items.find((i) => i.id === original.id)).toMatchObject({
        quote: original.quote,
        sentenceId: original.sentenceId,
        offsets: original.offsets,
        label: original.label,
      });
    }
    const asap = after.items.find((i) => i.quote === "ASAP")!;
    expect(asap).toMatchObject({ status: "Superseded", supersededBy: "RP1" });
    expect(asap.reasons).toEqual(['vague: "ASAP"', "clarified by the client in R1"]);
    const reply = after.items.find((i) => i.id === "RP1")!;
    expect(reply.offsets!.start).toBeGreaterThanOrEqual(replyBase(BAKERY));
    expect(reply.clarifies).toEqual([BAKERY.items.find((i) => i.quote === "ASAP")!.id]);
    expect(state.texts).toEqual(["Launch on 15 January. Orders come by email to Anna."]);
    const md = briefMarkdown(after, buildBriefDoc(after, EMPTY_EDITS));
    expect(md).toContain("- Launch date: 15 Jan 2027 — Settled · “Launch on 15 January” (R1; replaces S1)");
  });

  it("18. contradictory evidence can't silently overwrite an earlier statement", async () => {
    const payment = questionId(YOGA, "payment");
    const { state } = await run(YOGA, "We do want online payments now.", [m(payment, "R1", "We do want online payments now")]);
    expect(act(state, { type: "accept", id: "P1" }, YOGA)).toBe(state);

    const kept = act(state, { type: "keepOriginal", id: "P1" }, YOGA);
    expect(kept.proposals[0].state).toBe("kept_original");
    expect(withReplies(YOGA, kept)).toEqual(YOGA);

    const used = act(state, { type: "useReply", id: "P1" }, YOGA);
    const after = withReplies(YOGA, used);
    const earlier = after.items.find((i) => i.sentenceId === "S3")!;
    expect(earlier).toMatchObject({ status: "Superseded", supersededBy: "RP1", quote: "no online payments please" });
    expect(earlier.reasons).toContain("corrected by the client in R1");
    const weak = after.items.find((i) => i.sentenceId === "S4")!;
    expect(weak.reasons).toContain("clarified by the client in R1");
    expect(after.items.find((i) => i.id === "RP1")).toMatchObject({ status: "Confirmed", supersedes: [earlier.id, weak.id] });
    expect(after.checklist.find((r) => r.decision === "payment")?.state).toBe("Settled");
  });

  it("a different date is a contradiction with a Confirmed launch date", () => {
    const state: ReplyState = {
      ...EMPTY_REPLIES,
      proposals: [
        {
          id: "P1", round: 1, state: "pending", questionId: "Q9", decision: "launch_date", question: "When?", label: "Launch 1 February",
          answer: "1 February", modality: "required", status: "Clear", modelStatus: "Clear", itemStatus: "Confirmed",
          reasons: ["stated as required"], sentenceId: "R1", quote: "1 February", clause: "1 February",
          offsets: { start: 500, end: 510 }, clauseOffsets: { start: 500, end: 510 }, parsedDate: "2027-02-01", aiContradiction: false,
        },
      ],
    };
    expect(findContradictions(state.proposals[0], YOGA.items).map((i) => i.parsedDate)).toEqual(["2027-01-15"]);
    expect(applyReplyAction(state, YOGA, { type: "accept", id: "P1" })).toBe(state);
  });

  it("a Partial answer stays Unclear, gains the reply evidence and a narrower follow-up question", async () => {
    const { state } = await run(BAKERY, "Maybe next month.", [m(LAUNCH, "R1", "Maybe next month")]);
    const after = withReplies(BAKERY, act(state, { type: "accept", id: "P1" }));
    expect(after.checklist.find((r) => r.decision === "launch_date")?.state).toBe("Unclear");
    const followUp = after.questions.at(-1)!;
    expect(followUp).toMatchObject({ id: "FP1", priority: "High", decision: "launch_date", defaultIncluded: true });
    expect(followUp.text).toBe("You said “Maybe next month”. Which exact date should we plan for?");
    expect(after.coverage).toEqual(BAKERY.coverage);
    const doc = buildBriefDoc(after, EMPTY_EDITS);
    expect(doc.questions.find((q) => q.id === "FP1")?.included).toBe(true);
  });

  it("an Ambiguous answer can't be accepted; it can only keep the question open", async () => {
    const { state } = await run(BAKERY, "ASAP again.", [m(LAUNCH, "R1", "ASAP again")]);
    expect(act(state, { type: "accept", id: "P1" })).toBe(state);
    const open = act(state, { type: "keepOpen", id: "P1" });
    expect(open.proposals[0].state).toBe("kept_open");
    expect(withReplies(BAKERY, open)).toEqual(BAKERY);
  });

  it("a reply can still answer a deferred item: \"Let's add the blog now\" settles it and replaces the deferral", async () => {
    expect(BAKERY.items.find((i) => i.decision === "blog")?.reasons).toEqual(['deferred: "later"']);
    const { state } = await run(BAKERY, "Let's add the blog now.", [m("D:blog", "R1", "Let's add the blog now", { label: "Blog" })]);
    const after = withReplies(BAKERY, act(state, { type: "accept", id: "P1" }));
    expect(after.checklist.find((r) => r.decision === "blog")?.state).toBe("Settled");
    expect(after.items.find((i) => i.decision === "blog" && i.sentenceId === "S3")?.status).toBe("Superseded");
    expect(buildBriefDoc(after, EMPTY_EDITS).lines.filter((l) => l.section === "later")).toEqual([]);
  });

  it("an accepted 'no' settles an optional decision as Not wanted", async () => {
    const blog = "D:blog"; // deferred in the request: no question, answered through its decision
    const { state } = await run(BAKERY, "We don't want a blog.", [m(blog, "R1", "We don't want a blog", { modality: "excluded" })]);
    const after = withReplies(BAKERY, act(state, { type: "accept", id: "P1" }));
    expect(after.checklist.find((r) => r.decision === "blog")).toMatchObject({ state: "Settled", note: "Not wanted" });
  });
});

describe("live-test fixes: uncertainty is not refusal", () => {
  const DOMAIN = questionId(BAKERY, "domain_hosting");
  const R10 = "We already bought sweetcrumbs.in, but I don't know anything about hosting.";
  const act = (state: ReplyState, action: ReplyAction) => applyReplyAction(state, BAKERY, action);

  it("R10 is Partial: the domain part is settled, hosting stays open, and nothing reads as a 'no'", async () => {
    const { result, state } = await run(BAKERY, R10, [
      m(DOMAIN, "R1", "We already bought sweetcrumbs.in, but I don't know anything about hosting", { status: "partial" }),
    ]);
    const p = state.proposals[0];
    expect(result.sentences).toHaveLength(1);
    expect(p.status).toBe("Partial");
    expect(p.reasons).not.toContain("negation in clause");
    expect(reasonLabels(p.reasons)).not.toContain("Client's wording says no");
    expect(reasonLabels(p.reasons)).toContain('Not decided yet ("I don\'t know")');
    expect(passagesOf(p).map((x) => [x.quote, x.part, x.status])).toEqual([
      ["We already bought sweetcrumbs.in", "domain", "Clear"],
      ["I don't know anything about hosting", "hosting", "Partial"],
    ]);
    expect(partSummary(p)).toBe("Domain: already bought (R1) · Hosting: client doesn’t know yet (R1)");

    const after = withReplies(BAKERY, act(state, { type: "accept", id: "P1" }));
    expect(after.items.filter((i) => i.fromReply).map((i) => [i.label, i.status, i.part])).toEqual([
      ["Domain: already bought", "Confirmed", "domain"],
      ["Hosting: client doesn’t know yet", "Unclear", "hosting"],
    ]);
    expect(after.checklist.find((r) => r.decision === "domain_hosting")?.state).toBe("Unclear");
    expect(after.questions.find((q) => q.id === DOMAIN)?.answeredIn).toBe("R1");
    const followUp = after.questions.find((q) => q.id === "FP1")!;
    expect(followUp.text).toBe("Your domain's sorted. Do you also have hosting, or should I set it up?");
  });

  it("even when the model marks the hosting clause 'excluded', 'I don't know' is never an exclusion", async () => {
    const { result } = await run(BAKERY, R10, [
      m(DOMAIN, "R1", "I don't know anything about hosting", { modality: "excluded", status: "clear" }),
    ]);
    expect(result.proposals[0]).toMatchObject({ status: "Partial", itemStatus: "Unclear" });
    expect(result.proposals[0].reasons).toEqual(['unknown: "I don\'t know"']);
  });

  it.each([
    ["Not sure about hosting.", "Not sure about hosting", "not sure"],
    ["No idea about hosting.", "No idea about hosting", "no idea"],
  ])("%j is Partial with an 'undecided' reason", async (reply, quote, words) => {
    const { result } = await run(BAKERY, reply, [m(DOMAIN, "R1", quote, { modality: "excluded" })]);
    expect(result.proposals[0]).toMatchObject({ status: "Partial", reasons: [`unknown: "${words}"`] });
  });

  it("a negation in one clause doesn't colour the other: each clause is checked on its own", async () => {
    const payment = questionId(YOGA, "payment");
    const { result } = await run(YOGA, "We don't want online payments, we'll take cash at the counter.", [
      m(payment, "R1", "We don't want online payments, we'll take cash at the counter", { modality: "excluded" }),
    ]);
    const p = result.proposals[0];
    expect(p.status).toBe("Clear");
    expect(passagesOf(p).map((x) => [x.quote, x.itemStatus])).toEqual([
      ["We don't want online payments", "OutOfScope"],
      ["we'll take cash at the counter", "Confirmed"],
    ]);
  });

  it("a quote with one clause (or a bare hedge beside it) keeps a single passage, as before", async () => {
    const { result } = await run(BAKERY, "15 January, I guess.", [m(LAUNCH, "R1", "15 January, I guess")]);
    expect(result.proposals[0].passages).toBeUndefined();
    expect(result.proposals[0].reasons).toEqual(['tentative wording: "I guess"']);
  });
});

describe("C3: a partial answer asks for the missing part", () => {
  const DOMAIN = questionId(BAKERY, "domain_hosting");
  const act = (state: ReplyState, action: ReplyAction) => applyReplyAction(state, BAKERY, action);

  it("a domain-only answer is Partial, hosting is 'not mentioned yet', and the follow-up asks about hosting", async () => {
    const { state } = await run(BAKERY, "We have already registered sweetcrumbs.in.", [
      m(DOMAIN, "R1", "We have already registered sweetcrumbs.in"),
    ]);
    const p = state.proposals[0];
    expect(p.status).toBe("Partial");
    expect(reasonLabels(p.reasons)).toContain("Hosting not mentioned yet");
    expect(partSummary(p)).toMatch(/^Domain: .+ \(R1\) · Hosting: not mentioned yet$/);
    const after = withReplies(BAKERY, act(state, { type: "accept", id: "P1" }));
    expect(after.checklist.find((r) => r.decision === "domain_hosting")?.state).not.toBe("Settled");
    expect(after.questions.find((q) => q.id === "FP1")?.text).toBe(
      "Your domain's sorted. Do you also have hosting, or should I set it up?",
    );
  });

  it("no follow-up asks 'What does that depend on?' or 'What else should we know'", async () => {
    const { state } = await run(BAKERY, "We have already registered sweetcrumbs.in.", [
      m(DOMAIN, "R1", "We have already registered sweetcrumbs.in"),
    ]);
    const after = withReplies(BAKERY, act(state, { type: "accept", id: "P1" }));
    for (const q of after.questions) expect(q.text).not.toMatch(/What does that depend on|What else should we know/);
  });
});

describe("live-test fixes: delegation is not authorisation", () => {
  const DOMAIN = questionId(BAKERY, "domain_hosting");
  const act = (state: ReplyState, action: ReplyAction) => applyReplyAction(state, BAKERY, action);

  it.each([
    ["You can suggest what would be best.", "You can suggest what would be best", "you can suggest"],
    ["You decide.", "You decide", "you decide"],
    ["Whatever you think is best.", "Whatever you think is best", "whatever you think"],
    ["Please recommend something.", "Please recommend something", "recommend something"],
    ["It's up to you.", "It's up to you", "up to you"],
    ["You could choose the host.", "You could choose the host", "you could choose"],
  ])("%j is Partial with a follow-up offering a recommendation, never Clear", async (reply, quote, words) => {
    const { result, state } = await run(BAKERY, reply, [m(DOMAIN, "R1", quote, { status: "clear", label: "Hosting setup" })]);
    const p = state.proposals[0];
    expect(result.proposals[0].modelStatus).toBe("Clear");
    expect(p.status).toBe("Partial");
    expect(p.reasons).toEqual([`delegated: "${words}"`]);
    expect(p.label).not.toBe("Hosting setup");
    const after = withReplies(BAKERY, act(state, { type: "accept", id: "P1" }));
    const added = after.items.filter((i) => i.fromReply);
    expect(added.every((i) => i.status === "Unclear")).toBe(true);
    expect(added.map((i) => i.label)).not.toContain("Hosting setup");
    expect(after.checklist.find((r) => r.decision === "domain_hosting")?.state).toBe("Unclear");
    expect(after.questions.find((q) => q.id === "FP1")?.text).toMatch(/I'd recommend ___\. Shall I go ahead and set it up\?$/);
  });

  it("R11 after the hosting question: 'Hosting: recommendation requested', no Confirmed deliverable", async () => {
    const { state } = await run(BAKERY, "For hosting, you can suggest what would be best.", [
      m(DOMAIN, "R1", "For hosting, you can suggest what would be best", { label: "Hosting setup" }),
    ]);
    const p = state.proposals[0];
    expect(p.label).toBe("Hosting: recommendation requested");
    expect(partSummary(p)).toBe("Hosting: recommendation requested (R1)");
    const after = withReplies(BAKERY, act(state, { type: "accept", id: "P1" }));
    expect(after.items.filter((i) => i.fromReply).map((i) => [i.label, i.status])).toEqual([["Hosting: recommendation requested", "Unclear"]]);
    expect(after.questions.find((q) => q.id === "FP1")?.text).toBe("For hosting, I'd recommend ___. Shall I go ahead and set it up?");
  });

  it("a delegation in the request asks for a recommendation, not 'Could you clarify'", () => {
    const a = analysisOf("We need a bakery website. You can suggest the hosting.", [
      ["Bakery website", "project", "required", "S1", "We need a bakery website"],
      ["Hosting", "domain_hosting", "required", "S2", "You can suggest the hosting"],
    ]);
    expect(a.items.find((i) => i.decision === "domain_hosting")).toMatchObject({ status: "Unclear", reasons: ['delegated: "you can suggest"'] });
    expect(a.questions.find((q) => q.decision === "domain_hosting")?.text).toBe(
      "For domain and hosting, I'd recommend ___. Shall I go ahead and set it up?",
    );
  });
});

describe("live-test fixes: one proposal per question", () => {
  const DOMAIN = questionId(BAKERY, "domain_hosting");
  const R10 = "We already bought sweetcrumbs.in, but I don't know anything about hosting.";
  const R11 = "You can suggest what would be best.";
  const act = (state: ReplyState, action: ReplyAction) => applyReplyAction(state, BAKERY, action);

  it("two passages answering the same question become ONE card: partial + clarification", async () => {
    const { result, state } = await run(BAKERY, `${R10} ${R11}`, [
      m(DOMAIN, "R1", "We already bought sweetcrumbs.in, but I don't know anything about hosting", { status: "partial" }),
      m(DOMAIN, "R2", "You can suggest what would be best", { label: "Hosting setup" }),
    ]);
    expect(result.proposals).toHaveLength(1);
    const p = state.proposals[0];
    expect(p.status).toBe("Partial");
    expect(passagesOf(p).map((x) => [x.sentenceId, x.part, x.status])).toEqual([
      ["R1", "domain", "Clear"],
      ["R1", "hosting", "Partial"],
      ["R2", "hosting", "Partial"],
    ]);
    expect(partSummary(p)).toBe("Domain: already bought (R1) · Hosting: recommendation requested (R1, R2)");
    expect(p.label).toBe("Domain and hosting");
    expect(state.last?.unused).toEqual([]);

    const after = withReplies(BAKERY, act(state, { type: "accept", id: "P1" }));
    const added = after.items.filter((i) => i.fromReply);
    expect(added.map((i) => [i.label, i.status, i.sentenceId])).toEqual([
      ["Domain: already bought", "Confirmed", "R1"],
      ["Hosting: recommendation requested", "Unclear", "R1"],
      ["Hosting: recommendation requested", "Unclear", "R2"],
    ]);
    expect(added.filter((i) => i.status === "Confirmed").map((i) => i.part)).toEqual(["domain"]);
    expect(after.checklist.find((r) => r.decision === "domain_hosting")?.state).toBe("Unclear");
    const followUps = after.questions.filter((q) => q.id.startsWith("F"));
    expect(followUps.map((q) => q.text)).toEqual(["For hosting, I'd recommend ___. Shall I go ahead and set it up?"]);
  });

  it("two clear passages on one question: one card, one combined Clear status, both quotes kept", async () => {
    const reply = "Orders should come by email. Anna will handle them.";
    const { result, state } = await run(BAKERY, reply, [
      m(ORDERS, "R1", "Orders should come by email"),
      m(ORDERS, "R2", "Anna will handle them"),
    ]);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].status).toBe("Clear");
    const after = withReplies(BAKERY, act(state, { type: "accept", id: "P1" }));
    expect(after.items.filter((i) => i.fromReply).map((i) => [i.sentenceId, i.status])).toEqual([
      ["R1", "Confirmed"],
      ["R2", "Confirmed"],
    ]);
  });

  it("the weakest status wins; Ambiguous with a settled part is Partial, Ambiguous alone stays Ambiguous", async () => {
    expect(combineStatuses(["Clear", "Partial"])).toBe("Partial");
    expect(combineStatuses(["Clear", "Ambiguous"])).toBe("Partial");
    expect(combineStatuses(["Partial", "Ambiguous"])).toBe("Ambiguous");
    expect(combineStatuses(["Clear", "Clear"])).toBe("Clear");

    const { result } = await run(BAKERY, "Launch on 15 January. Or ASAP.", [m(LAUNCH, "R1", "Launch on 15 January"), m(LAUNCH, "R2", "Or ASAP")]);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0].status).toBe("Partial");
  });

  it("a contradiction between the passages is still flagged: nothing applies until one is chosen", async () => {
    const { result, state } = await run(BAKERY, "Launch on 15 January. Actually launch on 20 January.", [
      m(LAUNCH, "R1", "Launch on 15 January"),
      m(LAUNCH, "R2", "launch on 20 January"),
    ]);
    expect(result.proposals).toHaveLength(1);
    const p = state.proposals[0];
    expect(p.innerConflict).toEqual([0, 1]);
    expect(act(state, { type: "accept", id: "P1" })).toBe(state);
    expect(withReplies(BAKERY, state)).toEqual(BAKERY);

    const chosen = act(state, { type: "choose", id: "P1", passage: 1 });
    expect(chosen.proposals[0]).toMatchObject({ state: "accepted", sentenceId: "R2", parsedDate: "2027-01-20" });
    expect(chosen.proposals[0].innerConflict).toBeUndefined();
    const after = withReplies(BAKERY, chosen);
    expect(after.items.filter((i) => i.fromReply).map((i) => [i.sentenceId, i.parsedDate])).toEqual([["R2", "2027-01-20"]]);
    expect(after.checklist.find((r) => r.decision === "launch_date")?.state).toBe("Settled");
  });

  it("no duplicate or contradictory updates: distinct questions stay separate, each question once", async () => {
    const reply = `${R10} ${R11} Launch on 15 January.`;
    const { result } = await run(BAKERY, reply, [
      m(DOMAIN, "R1", "We already bought sweetcrumbs.in"),
      m(DOMAIN, "R1", "I don't know anything about hosting"),
      m(DOMAIN, "R2", "You can suggest what would be best"),
      m(LAUNCH, "R3", "Launch on 15 January"),
    ]);
    expect(result.proposals.map((p) => p.questionId)).toEqual([DOMAIN, LAUNCH]);
    expect(new Set(result.proposals.map((p) => p.questionId)).size).toBe(result.proposals.length);
  });
});

describe("live-test fixes: timing is not a condition", () => {
  // An open payment question: online ordering, nothing about payment yet.
  const SHOP = analysisOf("We need a cake shop website. Customers should be able to order cakes online.", [
    ["Cake shop website", "project", "required", "S1", "We need a cake shop website"],
    ["Online cake ordering", "online_ordering", "required", "S2", "Customers should be able to order cakes online"],
  ]);
  const PAY = questionId(SHOP, "payment");
  const act = (state: ReplyState, action: ReplyAction) => applyReplyAction(state, SHOP, action);

  it("'Customers can pay when they collect their orders.' is Partial (method missing), never 'What does that depend on?'", async () => {
    const { result, state } = await run(SHOP, "Customers can pay when they collect their orders.", [
      m(PAY, "R1", "Customers can pay when they collect their orders"),
    ]);
    const p = result.proposals[0];
    expect(p.status).toBe("Partial");
    expect(p.reasons).toEqual(["stated as required", "payment method not stated"]);
    expect(p.reasons).not.toContain("conditional");
    const after = withReplies(SHOP, act(state, { type: "accept", id: "P1" }));
    const followUp = after.questions.find((q) => q.id === "FP1")!.text;
    expect(followUp).toBe("For payment on collection, should customers pay by cash, card/UPI, or both?");
    expect(followUp).not.toContain("depend");
  });

  it("with a method it is Clear: 'Customers pay cash when they collect.'", async () => {
    const { result } = await run(SHOP, "Customers pay cash when they collect.", [m(PAY, "R1", "Customers pay cash when they collect")]);
    expect(result.proposals[0]).toMatchObject({ status: "Clear", itemStatus: "Confirmed" });
  });

  it("'if', 'only when' and 'depends on' are still conditions", async () => {
    for (const [reply, quote] of [
      ["Card payments if the fees are low.", "Card payments if the fees are low"],
      ["Card payments only when the order is large.", "Card payments only when the order is large"],
      ["Card payments, depends on the fees.", "Card payments, depends on the fees"],
    ]) {
      const { result } = await run(SHOP, reply, [m(PAY, "R1", quote)]);
      expect(result.proposals[0].status, reply).toBe("Partial");
      expect(result.proposals[0].reasons, reply).toContain("conditional");
    }
  });

  it("a payment method on delivery asks about delivery", () => {
    expect(paymentMethodQuestion("They can pay on delivery")).toBe("For payment on delivery, should customers pay by cash, card/UPI, or both?");
    expect(paymentMethodQuestion("They pay later")).toBe("Should customers pay by cash, card/UPI, or both?");
  });
});

describe("live-test fixes: filler in a reply", () => {
  it("'Hi!' and 'Thanks!' are not listed as 'Not matched to an open question'", async () => {
    const { state } = await run(BAKERY, "Hi! Launch on 15 January. Something unrelated here. Thanks so much!", [
      m(LAUNCH, "R2", "Launch on 15 January"),
    ]);
    expect(state.last?.unused).toEqual(["R3"]);
  });
});

describe("questions ticked by default", () => {
  it("never more than 5, even after follow-ups; a follow-up takes the slot its answered question frees", async () => {
    const ticked = (a: AnalyzeResponse) => buildBriefDoc(a, EMPTY_EDITS).questions.filter((q) => q.included);
    expect(BAKERY.questions.length).toBeGreaterThan(5);
    expect(ticked(BAKERY)).toHaveLength(5);

    // A partial answer to a question outside the top 5: its follow-up would be a 6th tick.
    const low = BAKERY.questions[BAKERY.questions.length - 1];
    const lowAnswer = await run(BAKERY, "Maybe later.", [m(low.id, "R1", "Maybe later")]);
    const afterLow = withReplies(BAKERY, applyReplyAction(lowAnswer.state, BAKERY, { type: "accept", id: "P1" }));
    expect(afterLow.questions.some((q) => q.id === "FP1")).toBe(true);
    expect(ticked(afterLow).length).toBeLessThanOrEqual(5);

    // A partial answer to a top-5 question: its follow-up is ticked in the freed slot.
    const top = await run(BAKERY, "Sometime next month.", [m(LAUNCH, "R1", "Sometime next month")]);
    const afterTop = withReplies(BAKERY, applyReplyAction(top.state, BAKERY, { type: "accept", id: "P1" }));
    expect(ticked(afterTop).map((q) => q.id)).toContain("FP1");
    expect(ticked(afterTop)).toHaveLength(5);
  });
});

describe("B6: a restated exclusion in a reply", () => {
  it("confirms the existing Out-of-scope item and never adds a second one", async () => {
    const a = analysisOf("We need a cake shop site. Customers order online. We don't want online payments.", [
      ["Cake shop site", "project", "required", "S1", "We need a cake shop site"],
      ["Online ordering", "online_ordering", "required", "S2", "Customers order online"],
      ["Online payments", "payment", "excluded", "S3", "We don't want online payments"],
    ]);
    const pay = questionId(a, "payment");
    const { state } = await run(a, "Still no online payments.", [m(pay, "R1", "no online payments", { modality: "excluded" })]);
    expect(state.proposals[0]).toMatchObject({ state: "confirms" });
    const after = withReplies(a, state);
    expect(after.items.filter((i) => i.status === "OutOfScope")).toHaveLength(1);
  });
});

describe("C5: questions are recomputed from the brief after accepted answers", () => {
  const MAYBE = analysisOf("We need a website for our bakery. Maybe customers could order cakes.", [
    ["Website for bakery", "project", "required", "S1", "We need a website for our bakery"],
    ["Cake orders", "online_ordering", "tentative", "S2", "Maybe customers could order cakes"],
  ]);
  const ORDERING = questionId(MAYBE, "online_ordering");
  const HANDLING = questionId(MAYBE, "order_handling");

  it("confirming online ordering re-words the open order-handling question, keeping its id", async () => {
    expect(MAYBE.questions.find((q) => q.id === HANDLING)?.text).toBe(
      "Should the site take orders, or just send customers to call/WhatsApp you?",
    );
    const { state } = await run(MAYBE, "Yes, customers should order cakes online.", [
      m(ORDERING, "R1", "Yes, customers should order cakes online"),
    ]);
    const after = withReplies(MAYBE, applyReplyAction(state, MAYBE, { type: "accept", id: "P1" }));
    expect(after.questions.find((q) => q.id === ORDERING)?.answeredIn).toBe("R1");
    expect(after.questions.find((q) => q.id === HANDLING)).toMatchObject({
      text: "When someone places an order, how should you be notified: email, WhatsApp, or an admin page?",
    });
    expect(after.questions.find((q) => q.id === HANDLING)?.answeredIn).toBeUndefined();
    // Same ids, plus the fulfilment follow-up the confirmed ordering now needs.
    expect(after.questions.map((q) => q.id)).toEqual([...MAYBE.questions.map((q) => q.id), "FP1"]);
  });

  it("an accepted clear answer is never re-asked as 'Just to confirm'", async () => {
    const { state } = await run(BAKERY, "15 January works for us.", [m(LAUNCH, "R1", "15 January works for us")]);
    const after = withReplies(BAKERY, applyReplyAction(state, BAKERY, { type: "accept", id: "P1" }));
    expect(after.questions.filter((q) => q.decision === "launch_date" && !q.answeredIn)).toEqual([]);
    expect(after.questions.map((q) => q.text).join("\n")).not.toMatch(/Just to confirm/);
  });
});

describe("A4: a real condition keeps its condition and fallback visible", () => {
  const MAYBE = analysisOf("We need a website for our bakery. Maybe customers could order cakes.", [
    ["Website for bakery", "project", "required", "S1", "We need a website for our bakery"],
    ["Cake orders", "online_ordering", "tentative", "S2", "Maybe customers could order cakes"],
  ]);
  const ORDERING = questionId(MAYBE, "online_ordering");
  const REPLY =
    "We'd like online ordering, but only if customers can pay through UPI. If UPI isn't possible, we'll continue with phone orders for now.";
  const matches = [
    m(ORDERING, "R1", "We'd like online ordering, but only if customers can pay through UPI", { label: "Online ordering with UPI payment" }),
    m(ORDERING, "R2", "If UPI isn't possible, we'll continue with phone orders for now", { label: "Online ordering with UPI payment" }),
  ];

  it("is ONE Partial proposal showing 'Condition: Y · Fallback: Z', never Clear", async () => {
    const { state } = await run(MAYBE, REPLY, matches);
    expect(state.proposals).toHaveLength(1);
    const p = state.proposals[0];
    expect(p.status).toBe("Partial");
    expect(partSummary(p)).toBe("Condition: customers can pay through UPI · Fallback: phone orders");
    expect(reasonLabels(p.reasons)).toEqual(
      expect.arrayContaining(["Condition: customers can pay through UPI", "Fallback: phone orders"]),
    );
  });

  it("even when the model says 'clear', and accepting adds one open item with a build-or-fallback follow-up", async () => {
    const { state } = await run(MAYBE, REPLY, matches.map((x) => ({ ...x, status: "clear" as const })));
    expect(state.proposals[0].status).toBe("Partial");
    const after = withReplies(MAYBE, applyReplyAction(state, MAYBE, { type: "accept", id: "P1" }));
    const added = after.items.filter((i) => i.fromReply);
    expect(added.map((i) => [i.label, i.status, i.sentenceId])).toEqual([["Online ordering with UPI payment", "Unclear", "R1"]]);
    expect(after.questions.find((q) => q.id === "FP1")?.text).toBe(
      "Shall I build online ordering with UPI payment? If not, I'll keep phone orders.",
    );
  });
});

describe("D2: reply kinds", () => {
  it("later (F1): ONE 'not in version 1' proposal; accepting keeps the exclusion and only adds a note", async () => {
    const STUDIO = analysisOf("We need a website for our architecture studio. We don't need a blog.", [
      ["Studio website", "project", "required", "S1", "We need a website for our architecture studio"],
      ["Blog", "blog", "excluded", "S2", "We don't need a blog"],
    ]);
    const reply =
      "A blog might be useful after all. We could publish articles about our projects every month. " +
      "But let's not include it in the first version. Maybe add it later once the website is running.";
    const { state } = await run(STUDIO, reply, [
      m("D:blog", "R1", "A blog might be useful after all", { modality: "tentative", kind: "answers" }),
      m("D:blog", "R2", "We could publish articles about our projects every month", { modality: "tentative" }),
      m("D:blog", "R3", "let's not include it in the first version", { kind: "later" }),
      m("D:blog", "R4", "Maybe add it later once the website is running", { modality: "tentative" }),
    ]);
    expect(state.proposals).toHaveLength(1);
    const p = state.proposals[0];
    expect(p).toMatchObject({ kind: "later", state: "pending", label: "Blog: not in version 1; possible after launch" });
    expect(p.status).not.toBe("Clear");

    const after = withReplies(STUDIO, applyReplyAction(state, STUDIO, { type: "accept", id: "P1" }));
    const blog = after.items.filter((i) => i.decision === "blog");
    expect(blog.map((i) => [i.label, i.status])).toEqual([["Blog", "OutOfScope"]]);
    expect(reasonLabels(blog[0].reasons)).toContain("Possible later (R1–R4)");
    expect(after.checklist.find((r) => r.decision === "blog")).toMatchObject({ state: "Settled", note: "Not wanted" });
    expect(after.questions.filter((q) => q.decision === "blog" && !q.answeredIn)).toEqual([]);
    const doc = buildBriefDoc(after, EMPTY_EDITS);
    expect(doc.lines.find((l) => l.section === "outOfScope")?.detail).toBe('"We don\'t need a blog" · Possible later (R1–R4)');
    expect(doc.lines.filter((l) => l.section === "deliverables").map((l) => l.text)).not.toContain("Blog");
  });

  it("code sees deferral wording even when the model calls it an answer", async () => {
    const { state } = await run(BAKERY, "Let's add the blog after launch.", [
      m("D:blog", "R1", "Let's add the blog after launch"),
    ]);
    expect(state.proposals[0]).toMatchObject({ kind: "later", status: "Partial" });
  });

  it("refines (F2): a new item beside the settled one, never 'already settled'", async () => {
    const PORTFOLIO = analysisOf("We need a portfolio website with a Projects page.", [
      ["Portfolio website", "project", "required", "S1", "We need a portfolio website"],
      ["Projects page", "pages", "required", "S1", "with a Projects page"],
    ]);
    const { state } = await run(PORTFOLIO, "Also, the Projects page should have filters by category.", [
      m("D:pages", "R1", "the Projects page should have filters by category", { kind: "refines", label: "Category filters on Projects page" }),
    ]);
    const p = state.proposals[0];
    expect(p).toMatchObject({ kind: "refines", state: "pending", label: "Category filters on Projects page" });
    const after = withReplies(PORTFOLIO, applyReplyAction(state, PORTFOLIO, { type: "accept", id: "P1" }));
    expect(after.items.filter((i) => i.decision === "pages").map((i) => [i.label, i.status])).toEqual([
      ["Projects page", "Confirmed"],
      ["Category filters on Projects page", "Confirmed"],
    ]);
  });

  it("none: context is never a proposal and never listed as unmatched", async () => {
    const { state } = await run(BAKERY, "It's lovely. 15 January works for us.", [
      m(VISUAL, "R1", "It's lovely", { kind: "none" }),
      m(LAUNCH, "R2", "15 January works for us"),
    ]);
    expect(state.proposals.map((p) => p.questionId)).toEqual([LAUNCH]);
    expect(state.last?.unused).toEqual([]);
  });

  it("the model's 'changes' or 'confirms' alone decides nothing: code checks", async () => {
    const { state } = await run(BAKERY, "15 January works for us.", [m(LAUNCH, "R1", "15 January works for us", { kind: "changes" })]);
    expect(state.proposals[0].kind).toBeUndefined();
    expect(state.proposals[0].state).toBe("pending");
  });
});

describe("D4: an added option in a reply is not a correction", () => {
  it("'Actually, we'll deliver too.' on settled pickup ordering: no conflict card, an added option to accept", async () => {
    const { state } = await run(BAKERY, "Actually, we'll deliver too.", [
      m("D:online_ordering", "R1", "Actually, we'll deliver too"),
    ]);
    const p = state.proposals[0];
    expect(findContradictions(p, BAKERY.items)).toEqual([]);
    expect(p).toMatchObject({ state: "pending", kind: "refines" });
  });

  it("'Actually, delivery instead of pickup.' is still a change", async () => {
    const { state } = await run(BAKERY, "Actually, delivery instead of pickup.", [
      m("D:online_ordering", "R1", "Actually, delivery instead of pickup"),
    ]);
    expect(state.proposals[0]?.kind).toBe("changes");
  });
});

describe("D5: a reservation matched to online ordering is a new feature, not a conflict", () => {
  it("F5-style: reservations against an Out-of-scope online ordering become NEW, never a conflict card", async () => {
    const RESTAURANT = analysisOf(
      "We need a restaurant website. We don't want online ordering. Customers should call us to place orders.",
      [
        ["Restaurant website", "project", "required", "S1", "We need a restaurant website"],
        ["Online ordering", "online_ordering", "excluded", "S2", "We don't want online ordering"],
        ["Phone orders", "order_handling", "required", "S3", "Customers should call us to place orders"],
      ],
    );
    const { state } = await run(RESTAURANT, "But it would be nice if they could reserve tables online.", [
      m("D:online_ordering", "R1", "it would be nice if they could reserve tables online", { label: "Online table reservations" }),
    ]);
    const p = state.proposals[0];
    expect(p).toMatchObject({ questionId: NEW_TARGET, decision: "other", state: "pending" });
    expect(findContradictions(p, RESTAURANT.items)).toEqual([]);
    expect(reasonLabels(p.reasons)).toContain("A separate feature (table reservations), not online ordering");
  });
});

describe("D6: accepted reply items cite only the reply, with a muted 'replaces S…'", () => {
  it("'Use the reply' on online payments: R1 is the only source; S4 shows only as replaced, on screen and in the copy", async () => {
    const { state } = await run(BAKERY, "Actually we do want online payments.", [
      m("D:payment", "R1", "Actually we do want online payments", { label: "Online payments", contradicts: true }),
    ]);
    const after = withReplies(BAKERY, applyReplyAction(state, BAKERY, { type: "useReply", id: "P1" }));
    const doc = buildBriefDoc(after, EMPTY_EDITS);
    const line = doc.lines.find((l) => l.section === "deliverables" && l.text === "Online payments")!;
    expect(line).toMatchObject({ sources: ["R1"], replaces: ["S4"], clarified: true });
    expect(doc.lines.filter((l) => l.clarified).flatMap((l) => l.sources).every((s) => s.startsWith("R"))).toBe(true);
    // Payment is a decision: its row cites R1 for online payments, and S4 only for cash at the counter (still the client's).
    expect(briefMarkdown(after, doc)).toContain("- Payment: Cash payment at the counter, Online payments — Settled · “we'll take cash at the counter” (S4, R1)");
    expect(briefMarkdown(after, doc)).not.toContain("We don't want online payments” (S4)");
  });
});

describe("fulfilment: online ordering confirmed with no pickup or delivery", () => {
  const FULFILMENT_Q = "Should customers pick up their orders, get them delivered, or both?";

  it("in the request: the fulfilment question is asked", () => {
    const SHOP = analysisOf("We need a website for our bakery. Customers can order cakes online.", [
      ["Bakery website", "project", "required", "S1", "We need a website for our bakery"],
      ["Online cake orders", "online_ordering", "required", "S2", "Customers can order cakes online"],
    ]);
    expect(SHOP.questions.find((q) => q.kind === "fulfilment")?.text).toBe(FULFILMENT_Q);
  });

  it("after a reply confirms ordering: the fulfilment question appears too", async () => {
    const MAYBE = analysisOf("We need a website for our bakery. Maybe customers could order cakes.", [
      ["Website for bakery", "project", "required", "S1", "We need a website for our bakery"],
      ["Cake orders", "online_ordering", "tentative", "S2", "Maybe customers could order cakes"],
    ]);
    expect(MAYBE.questions.map((q) => q.text)).not.toContain(FULFILMENT_Q);
    const { state } = await run(MAYBE, "Yes, customers should order cakes online.", [
      m(questionId(MAYBE, "online_ordering"), "R1", "customers should order cakes online"),
    ]);
    const after = withReplies(MAYBE, applyReplyAction(state, MAYBE, { type: "accept", id: "P1" }));
    const q = after.questions.find((x) => x.text === FULFILMENT_Q);
    expect(q).toMatchObject({ decision: "online_ordering", defaultIncluded: true });
    expect(q?.answeredIn).toBeUndefined();
  });

  it("not when pickup or delivery is stated", () => {
    expect(BAKERY.questions.map((q) => q.text)).not.toContain(FULFILMENT_Q);
  });
});
