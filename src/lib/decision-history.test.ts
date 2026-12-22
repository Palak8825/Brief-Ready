import { describe, expect, it } from "vitest";
import { buildBriefDoc, EMPTY_EDITS } from "./brief-doc";
import { buildDecisionHistory, outcomeOf, type DecisionHistory, type HistoryEntry } from "./decision-history";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "./example";
import { precomputedAnalysis, precomputedMatch } from "./example-precomputed";
import { addMatchResult, applyReplyAction, EMPTY_REPLIES, matchContext, withReplies, type ReplyAction, type ReplyState } from "./reply";
import type { AnalyzeResponse } from "./types";

// The example brief with its sample reply, in the states a freelancer can leave it in. No network.

const CREATED = "2026-12-20T09:00:00.000Z";
const COPIED = "2026-12-20T09:05:00.000Z";
const REPLIED = "2026-12-21T10:00:00.000Z";

function example(): AnalyzeResponse {
  return precomputedAnalysis(EXAMPLE_REQUEST)!;
}

/** The sample reply matched on the example, exactly as the browser does it (the precomputed match). */
function withSampleReply(analysis = example()): ReplyState {
  const doc = buildBriefDoc(analysis, EMPTY_EDITS);
  const shown = new Map(doc.questions.map((q) => [q.id, q.text]));
  const match = precomputedMatch(SAMPLE_REPLY, matchContext(analysis, (id) => shown.get(id)), 1)!;
  return addMatchResult(EMPTY_REPLIES, analysis, SAMPLE_REPLY, match);
}

function act(state: ReplyState, ...actions: ReplyAction[]): ReplyState {
  return actions.reduce((s, a) => applyReplyAction(s, example(), a), state);
}

/** The proposal answering this decision in reply 1. */
function idOf(state: ReplyState, decision: string, quote: RegExp = /./): string {
  const p = state.proposals.find((x) => x.decision === decision && quote.test(x.quote));
  if (!p) throw new Error(`no proposal for ${decision}`);
  return p.id;
}

/** "Accepted: Launch date, Order handling" … per reply, in order. */
function outline(h: DecisionHistory): string[] {
  return h.entries.flatMap((e: HistoryEntry) =>
    e.kind === "reply"
      ? [`${e.title}${e.at ? ` @${e.at}` : ""}`, ...e.groups.map((g) => `  ${g.title}: ${g.items.map((i) => (i.side ? `${i.decision} (${i.side})` : i.decision)).join(", ")}`)]
      : [`${e.title} @${e.at}`],
  );
}

const brief = { createdAt: CREATED, messageCopiedAt: COPIED, lastReplyAt: REPLIED };

describe("buildDecisionHistory", () => {
  it("no replies: the analysis and the copy, with their dates; nothing else", () => {
    const h = buildDecisionHistory(brief, EMPTY_REPLIES);
    expect(outline(h)).toEqual([`Request analysed @${CREATED}`, `Questions copied for the client @${COPIED}`]);
    expect(h).toMatchObject({ decisions: 0, replies: 0 });
  });

  it("a brief whose questions were never copied: no copy entry, and no date is invented", () => {
    const h = buildDecisionHistory({ createdAt: CREATED, lastReplyAt: REPLIED }, withSampleReply());
    expect(h.entries.map((e) => e.kind)).toEqual(["analysed", "reply"]);
    expect(JSON.stringify(h)).not.toContain(COPIED);
  });

  it("the sample reply, all pending: every update still pending, except the cash answer that confirms the brief", () => {
    const h = buildDecisionHistory(brief, withSampleReply());
    expect(outline(h)).toEqual([
      `Request analysed @${CREATED}`,
      `Questions copied for the client @${COPIED}`,
      `Reply 1 matched @${REPLIED}`,
      "  Confirms the brief: Payment",
      "  Still pending: Launch date, Order handling, Pages, Visual style, Payment",
    ]);
    expect(h.decisions).toBe(6);
  });

  it("each item names the decision and quotes the client's reply words with their R id", () => {
    const h = buildDecisionHistory(brief, withSampleReply());
    const reply = h.entries.find((e) => e.kind === "reply")!;
    const items = reply.kind === "reply" ? reply.groups.flatMap((g) => g.items) : [];
    expect(items.find((i) => i.decision === "Launch date")?.quotes).toEqual([{ sentenceId: "R1", quote: "live by 15 January" }]);
    for (const i of items) {
      for (const q of i.quotes) expect(SAMPLE_REPLY, i.decision).toContain(q.quote);
      expect(i.quotes.every((q) => /^R\d+$/.test(q.sentenceId))).toBe(true);
    }
  });

  it("several passages in one reply sentence → one quote: the client's exact words that span them", () => {
    const s = withSampleReply();
    const pages = s.proposals.find((p) => p.decision === "pages")!;
    expect(pages.passages?.length).toBeGreaterThan(1);
    const reply = buildDecisionHistory(brief, s).entries.find((e) => e.kind === "reply")!;
    const item = reply.kind === "reply" ? reply.groups.flatMap((g) => g.items).find((i) => i.proposalId === pages.id) : undefined;
    expect(item?.quotes).toEqual([{ sentenceId: "R3", quote: "home, menu, contact" }]);
  });

  it("Accept all clear: the three clear answers accepted; the vague style and the payment conflict still pending", () => {
    const h = buildDecisionHistory(brief, act(withSampleReply(), { type: "acceptClear" }));
    expect(outline(h).slice(2)).toEqual([
      `Reply 1 matched @${REPLIED}`,
      "  Accepted: Launch date, Order handling, Pages",
      "  Confirms the brief: Payment",
      "  Still pending: Visual style, Payment",
    ]);
  });

  it("a conflict resolved each way says which side was kept", () => {
    const s = withSampleReply();
    const payment = idOf(s, "payment", /online payments/);
    const used = buildDecisionHistory(brief, act(s, { type: "useReply", id: payment }));
    const kept = buildDecisionHistory(brief, act(s, { type: "keepOriginal", id: payment }));
    expect(outline(used)).toContain("  Conflicts resolved: Payment (used the reply)");
    expect(outline(kept)).toContain("  Conflicts resolved: Payment (kept the original)");
    expect(outcomeOf(act(s, { type: "useReply", id: payment }).proposals.find((p) => p.id === payment)!)).toEqual({ outcome: "conflict_resolved", side: "used the reply" });
  });

  it("Accept anyway on the vague answer → settled by you", () => {
    const s = withSampleReply();
    const style = idOf(s, "visual_style");
    expect(outline(buildDecisionHistory(brief, act(s, { type: "acceptAnyway", id: style })))).toContain("  Settled by you: Visual style");
  });

  it("rejected and kept open are their own groups", () => {
    const s = withSampleReply();
    const h = buildDecisionHistory(brief, act(s, { type: "reject", id: idOf(s, "pages") }, { type: "keepOpen", id: idOf(s, "order_handling") }));
    expect(outline(h)).toEqual(expect.arrayContaining(["  Rejected: Pages", "  Kept open: Order handling"]));
  });

  it("undo: an undone accept, conflict choice or Accept anyway reads as pending again, never as decided", () => {
    const s = withSampleReply();
    const launch = idOf(s, "launch_date");
    const payment = idOf(s, "payment", /online payments/);
    const style = idOf(s, "visual_style");
    const decided = act(s, { type: "accept", id: launch }, { type: "useReply", id: payment }, { type: "acceptAnyway", id: style });
    expect(outline(buildDecisionHistory(brief, decided))).toEqual(
      expect.arrayContaining(["  Accepted: Launch date", "  Settled by you: Visual style", "  Conflicts resolved: Payment (used the reply)"]),
    );
    const undone = act(decided, { type: "undo", id: launch }, { type: "undo", id: payment }, { type: "undo", id: style });
    expect(outline(buildDecisionHistory(brief, undone))).toEqual(outline(buildDecisionHistory(brief, s)));
  });

  it("two replies: in order; only the last one has a date (lastReplyAt), the first gives order only", () => {
    const analysis = example();
    const first = act(withSampleReply(analysis), { type: "acceptClear" });
    const next = withReplies(analysis, first);
    const second = addMatchResult(first, next, "Make it 20 January.", {
      sentences: [{ id: "R8", text: "Make it 20 January.", start: 0, end: 19 }],
      proposals: [],
      unverified: [],
      unanswered: [],
    });
    const h = buildDecisionHistory(brief, second);
    expect(outline(h)).toEqual([
      `Request analysed @${CREATED}`,
      `Questions copied for the client @${COPIED}`,
      "Reply 1 matched",
      "  Accepted: Launch date, Order handling, Pages",
      "  Confirms the brief: Payment",
      "  Still pending: Visual style, Payment",
      `Reply 2 matched @${REPLIED}`,
    ]);
    expect(h).toMatchObject({ replies: 2, decisions: 6 });
    const reply2 = h.entries.at(-1)!;
    expect(reply2.kind === "reply" && reply2.groups).toEqual([]);
  });

  it("questions copied after the last reply are listed after it, not before", () => {
    const later = "2026-12-22T08:00:00.000Z";
    const h = buildDecisionHistory({ createdAt: CREATED, messageCopiedAt: later, lastReplyAt: REPLIED }, withSampleReply());
    expect(h.entries.map((e) => e.kind)).toEqual(["analysed", "reply", "copied"]);
  });

  it("no timestamps on replies at all (older saves): order only", () => {
    const h = buildDecisionHistory({ createdAt: CREATED }, withSampleReply());
    expect(h.entries.find((e) => e.kind === "reply")).not.toHaveProperty("at");
  });
});
