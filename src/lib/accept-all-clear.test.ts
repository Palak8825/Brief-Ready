import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BriefScreen, type BriefScreenProps } from "@/components/BriefScreen";
import { briefMarkdown } from "./brief-document";
import { ReplyScreen } from "@/components/ReplyScreen";
import { StepBar } from "@/components/StepBar";
import { analyzeText, matchText } from "./api-client";
import { buildBriefDoc, EMPTY_EDITS, type BriefDoc } from "./brief-doc";
import { EXAMPLE_ID, EXAMPLE_TITLE, headerTitle } from "./briefs";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "./example";
import { ACCEPT_CLEAR_LABEL, advanceTour, guidedSteps, NEXT_TO_BRIEF, USE_REPLY_LABEL, type TourEffect, type TourState } from "./guided-tour";
import {
  addMatchResult,
  applyReplyAction,
  clearToAccept,
  EMPTY_REPLIES,
  findContradictions,
  matchContext,
  tourConflictAction,
  withReplies,
  type Proposal,
  type ReplyState,
} from "./reply";
import { activeStep, stepDisplay } from "./steps";
import type { AnalyzeResponse } from "./types";

/** "Accept all clear (N)", the tour steps that wait on it and on the conflict, the step bar's step 3, the example's Brief heading. */

const briefProps = (result: AnalyzeResponse, doc: BriefDoc, title: string, replies: ReplyState = EMPTY_REPLIES): BriefScreenProps => ({
  result,
  doc,
  edits: EMPTY_EDITS,
  dispatch: () => {},
  title,
  date: new Date(2026, 11, 21),
  replies,
});

const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** The example and its sample reply, matched from the committed fixture. Any network call fails the test. */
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

const byDecision = (state: ReplyState, decision: string, kind?: Proposal["kind"]) =>
  state.proposals.find((p) => p.decision === decision && (kind === undefined || p.kind === kind))!;

function replyHtml(analysis: AnalyzeResponse, replies: ReplyState) {
  return renderToStaticMarkup(
    createElement(ReplyScreen, {
      result: withReplies(analysis, replies),
      reply: { replies, replyOpen: false, onReplyOpenChange: () => {}, onMatchReply: async () => {}, onReplyAction: () => {}, sampleReply: SAMPLE_REPLY },
    }),
  );
}

describe("the example's sample reply, before any decision", () => {
  it("has three clean Clear answers, an Ambiguous one, a Clear one that conflicts, and a confirmation", async () => {
    const { analysis, replies } = await example();
    const items = withReplies(analysis, replies).items;
    const pending = replies.proposals.filter((p) => p.state === "pending");
    expect(pending.map((p) => [p.decision, p.status, findContradictions(p, items).length])).toEqual([
      ["launch_date", "Clear", 0],
      ["order_handling", "Clear", 0],
      ["pages", "Clear", 0],
      ["visual_style", "Ambiguous", 0],
      ["payment", "Clear", 1],
    ]);
    expect(replies.proposals.filter((p) => p.state === "confirms")).toHaveLength(1);
  });
});

describe("Accept all clear", () => {
  it("accepts only Clear answers with no conflict: never the conflict, the Ambiguous answer or the confirmation", async () => {
    const { analysis, replies } = await example();
    expect(clearToAccept(replies, analysis).map((p) => p.decision)).toEqual(["launch_date", "order_handling", "pages"]);
    const after = applyReplyAction(replies, analysis, { type: "acceptClear" });
    const stateOf = (decision: string) => byDecision(after, decision).state;
    expect(["launch_date", "order_handling", "pages"].map(stateOf)).toEqual(["accepted", "accepted", "accepted"]);
    expect(stateOf("visual_style")).toBe("pending");
    expect(byDecision(after, "payment", "changes").state).toBe("pending");
    expect(after.proposals.filter((p) => p.state === "confirms")).toHaveLength(1);
    // Plain accepts: nothing "settled by you", nothing superseded.
    expect(after.proposals.some((p) => p.settledByYou || p.supersedes)).toBe(false);
    // Nothing left to accept in bulk: a second press changes nothing.
    expect(applyReplyAction(after, analysis, { type: "acceptClear" })).toBe(after);
  });

  it("skips Partial answers, AI-flagged contradictions and a reply that contradicts itself", async () => {
    const { analysis, replies } = await example();
    const tweak = (decision: string, patch: Partial<Proposal>): ReplyState => ({
      ...replies,
      proposals: replies.proposals.map((p) => (p.decision === decision && p.state === "pending" ? { ...p, ...patch } : p)),
    });
    for (const patch of [{ status: "Partial" as const }, { aiContradiction: true }, { innerConflict: [0, 1] }]) {
      const state = tweak("launch_date", patch);
      const after = applyReplyAction(state, analysis, { type: "acceptClear" });
      expect(byDecision(after, "launch_date").state, JSON.stringify(patch)).toBe("pending");
      expect(byDecision(after, "pages").state).toBe("accepted");
    }
  });

  it("two Clear answers that disagree with each other: only the first is accepted, the second becomes a conflict", async () => {
    const { analysis, replies } = await example();
    const launch = byDecision(replies, "launch_date");
    const other: Proposal = { ...launch, id: "PX", passages: undefined, launch: undefined, quote: "live by 20 February", parsedDate: "2027-02-20", answer: "20 February" };
    const state = { ...replies, proposals: [...replies.proposals, other] };
    // Before either is accepted both look clear on their own.
    expect(clearToAccept(state, analysis).map((p) => p.id)).toEqual(expect.arrayContaining([launch.id, "PX"]));
    const after = applyReplyAction(state, analysis, { type: "acceptClear" });
    expect(byDecision(after, "launch_date").state).toBe("accepted");
    const second = after.proposals.find((p) => p.id === "PX")!;
    // The first accept made it a conflict: it waits for "Use the reply" or "Keep the original".
    expect(second.state).toBe("pending");
    expect(findContradictions(second, withReplies(analysis, after).items).length).toBeGreaterThan(0);
  });

  it("undo works on each accepted item on its own", async () => {
    const { analysis, replies } = await example();
    const after = applyReplyAction(replies, analysis, { type: "acceptClear" });
    const pages = byDecision(after, "pages");
    const undone = applyReplyAction(after, analysis, { type: "undo", id: pages.id });
    expect(byDecision(undone, "pages").state).toBe("pending");
    expect(byDecision(undone, "launch_date").state).toBe("accepted");
    expect(byDecision(undone, "order_handling").state).toBe("accepted");
    // Undone, it is offered again.
    expect(clearToAccept(undone, analysis).map((p) => p.decision)).toEqual(["pages"]);
  });

  it("the button sits in the proposed-updates header with its count, and goes once nothing clear is left", async () => {
    const { analysis, replies } = await example();
    const html = replyHtml(analysis, replies);
    expect(html).toMatch(/<button[^>]*data-tour="accept-all-clear"[^>]*>Accept all clear \((<!-- -->)?3(<!-- -->)?\)<\/button>/);
    expect(html.indexOf("Proposed updates from reply 1")).toBeLessThan(html.indexOf('data-tour="accept-all-clear"'));
    expect(html.indexOf('data-tour="accept-all-clear"')).toBeLessThan(html.indexOf('data-tour="proposal-card"'));
    const after = applyReplyAction(replies, analysis, { type: "acceptClear" });
    const later = replyHtml(analysis, after);
    expect(later).not.toContain('data-tour="accept-all-clear"');
    // The conflict and the Ambiguous answer still wait, as cards; the three accepted ones are Reviewed, each with Undo.
    expect(later).toContain('data-tour="conflict-card"');
    expect(textOf(later)).toContain("Reviewed (3)");
    expect(later.match(/aria-label="Undo: /g)).toHaveLength(3);
  });
});

/** Runs the tour the way BriefApp does: its effects act on the reply state, and the reply actions report back. */
function driveTour(analysis: AnalyzeResponse, start: ReplyState, state: TourState) {
  let replies = start;
  let tour: TourState | null = state;
  const effects: TourEffect[] = [];
  const act = (action: Parameters<typeof applyReplyAction>[2]) => {
    const next = applyReplyAction(replies, analysis, action);
    if (next === replies) return;
    replies = next;
    if (action.type === "acceptClear") send({ type: "acceptedClear" });
    if (action.type === "useReply" || action.type === "keepOriginal" || action.type === "choose") send({ type: "conflictChosen" });
  };
  const send = (event: Parameters<typeof advanceTour>[1]) => {
    if (!tour) return;
    const t = advanceTour(tour, event);
    tour = t.state;
    for (const e of t.effects) {
      effects.push(e);
      if (e.type === "acceptClear") act({ type: "acceptClear" });
      if (e.type === "useReply") {
        const a = tourConflictAction(replies, withReplies(analysis, replies));
        if (a) act(a);
      }
    }
  };
  return {
    send,
    act,
    get replies() {
      return replies;
    },
    get tour() {
      return tour;
    },
    get anchor() {
      return tour ? tour.steps[tour.index].anchor : null;
    },
    effects,
  };
}

const exampleCtx = { sampleAvailable: true, hasReply: true, isExample: true, confirmedSentenceId: "S2" };
const atProposals = (): TourState => {
  const steps = guidedSteps(exampleCtx);
  return { steps, index: steps.findIndex((s) => s.anchor === "proposal-card"), auto: true };
};

describe("the tour waits on Accept all clear, then on the conflict", () => {
  it("'Accept all clear' step: its button is 'Accept them for me'; Next-like events don't move it, only the accept does", async () => {
    const { analysis, replies } = await example();
    const t = driveTour(analysis, replies, atProposals());
    t.send({ type: "primary" });
    expect(t.anchor).toBe("accept-all-clear");
    const step = t.tour!.steps[t.tour!.index];
    expect(step.description).toBe("Accept the clear answers in one click.");
    expect(step.action).toEqual({ kind: "await", event: "acceptedClear", label: ACCEPT_CLEAR_LABEL });
    expect(ACCEPT_CLEAR_LABEL).toBe("Accept them for me");
    // A second reply matched, or a conflict decided elsewhere, doesn't count.
    for (const type of ["matched", "sampleFilled", "conflictChosen"] as const) {
      t.send({ type });
      expect(t.anchor).toBe("accept-all-clear");
    }
    // An unrelated decision (accepting one card) doesn't either.
    t.act({ type: "accept", id: byDecision(t.replies, "pages").id });
    expect(t.anchor).toBe("accept-all-clear");
    // The visitor's click on "Accept all clear (2)".
    t.act({ type: "acceptClear" });
    expect(t.anchor).toBe("conflict-card");
  });

  it("the conflict step waits for 'Use the reply' or 'Keep the original', with 'Use the reply for me'", async () => {
    const { analysis, replies } = await example();
    const t = driveTour(analysis, replies, atProposals());
    t.send({ type: "primary" });
    t.send({ type: "primary" }); // "Accept them for me"
    expect(t.anchor).toBe("conflict-card");
    const step = t.tour!.steps[t.tour!.index];
    expect(step.action).toEqual({ kind: "await", event: "conflictChosen", label: USE_REPLY_LABEL });
    expect(USE_REPLY_LABEL).toBe("Use the reply for me");
    expect(step.description).toContain("“Use the reply” or “Keep the original”");
    t.send({ type: "acceptedClear" });
    expect(t.anchor).toBe("conflict-card");

    // The visitor's own "Keep the original" moves it on just the same.
    const kept = driveTour(analysis, t.replies, t.tour!);
    kept.act({ type: "keepOriginal", id: byDecision(kept.replies, "payment", "changes").id });
    expect(kept.anchor).toBe("tab-brief");
    expect(byDecision(kept.replies, "payment", "changes").state).toBe("kept_original");

    // "Use the reply for me".
    t.send({ type: "primary" });
    expect(t.anchor).toBe("tab-brief");
    expect(byDecision(t.replies, "payment", "changes").state).toBe("accepted");
    const next = t.tour!.steps[t.tour!.index].action;
    expect(next).toEqual({ kind: "tab", to: "brief", label: NEXT_TO_BRIEF });
    expect(t.effects.map((e) => e.type)).toEqual(["acceptClear", "useReply"]);
  });

  it("decided before its step (an early click): the step is passed over, not waited on forever", async () => {
    const { analysis, replies } = await example();
    const t = driveTour(analysis, replies, atProposals());
    t.act({ type: "acceptClear" }); // on the "Proposed updates" step
    expect(t.anchor).toBe("proposal-card");
    t.send({ type: "primary" });
    expect(t.anchor).toBe("accept-all-clear");
    // BriefApp finds no button on the page.
    t.send({ type: "missing" });
    expect(t.anchor).toBe("conflict-card");
  });
});

describe("the example's Brief after the tour", () => {
  it("has the four updates from the reply: launch 15 Jan 2027, pages home/menu/contact, orders on WhatsApp, online payments; zero network calls", async () => {
    const { analysis, replies, fetcher } = await example();
    const t = driveTour(analysis, replies, atProposals());
    t.send({ type: "primary" }); // Proposed updates → Accept all clear
    t.send({ type: "primary" }); // Accept them for me
    t.send({ type: "primary" }); // Use the reply for me
    t.send({ type: "primary" }); // Next: the final brief →
    expect(t.anchor).toBe("brief-summary");
    expect(t.effects.at(-1)).toEqual({ type: "switchTab", to: "brief" });
    t.send({ type: "primary" }); // Brief step 2: Key decisions
    expect(t.anchor).toBe("brief-decisions");

    const effective = withReplies(analysis, t.replies);
    const doc = buildBriefDoc(effective, EMPTY_EDITS);
    const heading = headerTitle(EXAMPLE_ID, EXAMPLE_TITLE, doc);
    const md = briefMarkdown(effective, doc, { title: heading, replies: t.replies });
    const decisions = md.slice(md.indexOf("## Key decisions"), md.indexOf("## Deliverables"));
    expect(decisions).toContain("- Launch date: 15 Jan 2027 — Settled · “live by 15 January” (R1; replaces S1)");
    expect(decisions).toContain("- Pages: home, menu, contact — Settled · “home, menu, contact” (R3)");
    expect(decisions).toContain("- Order handling: Orders can come on WhatsApp — Settled · “Orders can come on WhatsApp” (R2)");
    expect(decisions).toMatch(/- Payment: .*Online payments — Settled/);
    // "No online payments" is no longer in the brief as out of scope.
    const outOfScope = md.slice(md.indexOf("### Out of scope"), md.indexOf("### Later"));
    expect(outOfScope).not.toMatch(/online payments/i);
    // The Ambiguous visual style is still open.
    expect(decisions).toContain("- Visual style: modern — Unclear");

    const html = renderToStaticMarkup(createElement(BriefScreen, briefProps(effective, doc, heading, t.replies)));
    // What step 2 highlights: launch date 15 Jan 2027, Settled, from R1.
    const step2 = html.slice(html.indexOf('data-tour="brief-decisions"'), html.indexOf('data-tour="brief-deliverables"'));
    expect(textOf(step2)).toContain("Launch date 15 Jan 2027 Edit Settled “live by 15 January” (R1; replaces S1)");
    expect(html).toMatch(/<h1[^>]*>Example: Website for our bakery<\/h1>|Example: Website for our bakery<\/span>/);
    expect(textOf(html)).toMatch(/15 Jan(uary)? 2027/);
    expect(md.startsWith("# Example: Website for our bakery\n")).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("Brief heading on the example", () => {
  it("uses the header's title: the stored brief title, for the example and any other brief", async () => {
    const { analysis } = await example();
    const doc = buildBriefDoc(analysis, EMPTY_EDITS);
    const heading = headerTitle(EXAMPLE_ID, EXAMPLE_TITLE, doc);
    expect(heading).toBe("Example: Website for our bakery");
    const h1 = (html: string) => textOf(html.match(/<h1[\s\S]*?<\/h1>/)?.[0] ?? "");
    expect(h1(renderToStaticMarkup(createElement(BriefScreen, briefProps(analysis, doc, heading))))).toBe(heading);
    const renamed = headerTitle("b1", "Rosie’s Bakes", doc);
    expect(h1(renderToStaticMarkup(createElement(BriefScreen, briefProps(analysis, doc, renamed))))).toBe("Rosie’s Bakes");
  });
});

describe("step bar: step 3", () => {
  it.each<[string, Parameters<typeof activeStep>[0], string, string]>([
    ["no reply yet, message copied", { edited: true, messageCopied: true, replies: 0, pending: 0, briefOpened: false }, "active", "Paste their reply"],
    ["updates waiting", { edited: true, messageCopied: true, replies: 1, pending: 2, briefOpened: false }, "active", "Review their reply (2 waiting)"],
    ["Brief opened while updates wait: no ✓", { edited: true, messageCopied: true, replies: 1, pending: 1, briefOpened: true }, "next", "Review their reply (1 waiting)"],
    ["every update decided: ✓", { edited: true, messageCopied: true, replies: 1, pending: 0, briefOpened: false }, "done", "Paste their reply"],
    ["every update decided, Brief opened: ✓", { edited: true, messageCopied: true, replies: 1, pending: 0, briefOpened: true }, "done", "Paste their reply"],
  ])("%s", (_name, progress, state, label) => {
    const active = activeStep(progress);
    expect(stepDisplay(3, active, progress.pending)).toEqual({ state, label });
    const html = renderToStaticMarkup(createElement(StepBar, { active, onStep: () => {}, pending: progress.pending }));
    const button = html.match(/<button[^>]*data-step="3"[\s\S]*?<\/button>/)![0];
    expect(button).toContain(`data-state="${state}"`);
    expect(textOf(button)).toBe(state === "done" ? `✓ ${label}` : `3 ${label}`);
    expect(button.includes(", done")).toBe(state === "done");
  });

  it("only step 3 waits: steps 1 and 2 stay ticked", () => {
    expect([1, 2, 3].map((s) => stepDisplay(s as 1 | 2 | 3, 4, 3).state)).toEqual(["done", "done", "next"]);
  });
});
