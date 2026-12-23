import { describe, expect, it, vi } from "vitest";
import { analyzeText, matchText } from "./api-client";
import { buildBriefDoc, EMPTY_EDITS } from "./brief-doc";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "./example";
import {
  advanceTour,
  FINISH_HREF,
  FINISH_LABEL,
  guidedSteps,
  NEXT_TO_BRIEF,
  NEXT_TO_REPLY,
  startIndexFor,
  type TourContext,
  type TourEffect,
  type TourEvent,
  type TourState,
} from "./guided-tour";
import { addMatchResult, EMPTY_REPLIES, matchContext } from "./reply";
import { createAutoTourGate, recordTourOutcome, TOUR_KEY } from "./tour";

const example: TourContext = { sampleAvailable: true, hasReply: false, isExample: true, confirmedSentenceId: "S2" };
const ownBrief: TourContext = { sampleAvailable: false, hasReply: false, isExample: false };

function start(ctx: TourContext, auto = true): TourState {
  return { steps: guidedSteps(ctx), index: 0, auto };
}

/** Feeds events in; returns where the tour is and every effect along the way. */
function play(state: TourState, events: TourEvent["type"][]) {
  let current: TourState | null = state;
  const effects: TourEffect[] = [];
  for (const type of events) {
    if (!current) throw new Error(`the tour already ended before "${type}"`);
    const t = advanceTour(current, { type } as TourEvent);
    current = t.state;
    effects.push(...t.effects);
  }
  return { state: current, effects, anchor: current ? current.steps[current.index].anchor : null };
}

const nexts = (n: number) => Array.from({ length: n }, () => "primary" as const);

describe("one guided tour across the tabs", () => {
  it("the example: Review → Client reply (sample, match, an update, the conflict) → Brief", () => {
    const steps = guidedSteps(example);
    expect(steps.map((s) => `${s.tab}:${s.anchor}`)).toEqual([
      "review:scores",
      "review:source",
      "review:confirmed-card",
      "review:legend",
      "review:questions",
      "review:tab-reply",
      "reply:sample-reply",
      "reply:match-reply",
      "reply:proposal-card",
      "reply:accept-all-clear",
      "reply:conflict-card",
      "reply:tab-brief",
      "brief:brief-summary",
      "brief:brief-decisions",
      "brief:brief-deliverables",
      "brief:brief-questions",
      "brief:brief-send",
    ]);
    expect(steps.map((s) => s.description).slice(6, 11)).toEqual([
      "Click to fill in a sample client reply.",
      "Match it against the brief.",
      "Each update shows the client’s words, before and after. Accept or reject.",
      "Accept the clear answers in one click.",
      "The client changed their mind. Choose which version the brief uses: “Use the reply” or “Keep the original”.",
    ]);
  });

  it("the tab changes happen on the last step of each tab, with the agreed labels", () => {
    const steps = guidedSteps(example);
    expect(steps[5].action).toEqual({ kind: "tab", to: "reply", label: NEXT_TO_REPLY });
    expect(NEXT_TO_REPLY).toBe("Next: the client replies. Let’s see how BriefReady handles that →");
    expect(steps[11].action).toEqual({ kind: "tab", to: "brief", label: NEXT_TO_BRIEF });
    expect(NEXT_TO_BRIEF).toBe("Next: the final brief →");
    // Its popover sits below the Brief tab, right-aligned, so the top nav stays visible.
    expect(steps[11]).toMatchObject({ anchor: "tab-brief", title: "Next: the final brief", placement: { side: "bottom", align: "end" } });
    expect(steps.filter((s) => s.placement)).toHaveLength(1);
    expect(steps[16].action).toEqual({ kind: "finish", label: FINISH_LABEL, href: "/?new", closeLabel: "Close" });
    expect(FINISH_LABEL).toBe("Done. Try your own request →");
    // Only those steps switch: every other step's button is a plain Next (or waits).
    const reviewToReply = play(start(example), nexts(6));
    expect(reviewToReply.effects).toEqual([{ type: "switchTab", to: "reply" }]);
    expect(reviewToReply.anchor).toBe("sample-reply");
    const noSwitch = play(start(example), nexts(5));
    expect(noSwitch.effects).toEqual([]);
  });

  it("on the example it waits for the sample reply, then for the match", () => {
    const atSample = play(start(example), nexts(6)).state!;
    // "Fill it for me" asks the box to fill it; the step stays until the reply is in.
    const fill = advanceTour(atSample, { type: "primary" });
    expect(fill.effects).toEqual([{ type: "fillSample" }]);
    expect(fill.state).toBe(atSample);
    const atMatch = play(atSample, ["sampleFilled"]);
    expect(atMatch.anchor).toBe("match-reply");
    expect(advanceTour(atMatch.state!, { type: "sampleFilled" }).state).toBe(atMatch.state);
    // "Match it for me" asks the box to match; the step moves on when the result is in.
    const match = advanceTour(atMatch.state!, { type: "primary" });
    expect(match.effects).toEqual([{ type: "match" }]);
    expect(match.state).toBe(atMatch.state);
    expect(play(atMatch.state!, ["matched"]).anchor).toBe("proposal-card");
  });

  it("the visitor's own clicks move it on the same way (sample, Match, Accept all clear, a conflict choice)", () => {
    const after = play(start(example), [...nexts(6), "sampleFilled", "matched", "primary", "acceptedClear", "conflictChosen"]);
    expect(after.anchor).toBe("tab-brief");
    expect(after.effects).toEqual([{ type: "switchTab", to: "reply" }]);
  });

  it("a match straight after filling (before the step moved on) goes past both waiting steps", () => {
    expect(play(start(example), [...nexts(6), "matched"]).anchor).toBe("proposal-card");
  });

  it("no conflict on the page: its step is passed over", () => {
    const atConflict = play(start(example), [...nexts(6), "sampleFilled", "matched", "primary", "acceptedClear"]);
    expect(atConflict.anchor).toBe("conflict-card");
    expect(play(atConflict.state!, ["missing"]).anchor).toBe("tab-brief");
  });

  it("then the Brief tab, and the last step: 'Done. Try your own request →' opens /?new", () => {
    const atBrief = play(start(example), [...nexts(6), "sampleFilled", "matched", "primary", "acceptedClear", "conflictChosen", "primary"]);
    expect(atBrief.anchor).toBe("brief-summary");
    expect(atBrief.effects.at(-1)).toEqual({ type: "switchTab", to: "brief" });
    const brief = guidedSteps(example).filter((s) => s.tab === "brief");
    expect(brief.map((s) => [s.title, s.description])).toEqual([
      ["Summary", "A short summary built only from what’s settled. Edit it if you like."],
      ["Key decisions", "Each decision with its status and source. Unclear and Missing ones are still open."],
      ["Deliverables", "What you’ll build, with the client’s words. Tick when delivered."],
      ["Questions for the client", "The questions still open. Edit them, then Copy client message."],
      ["Copy brief / PDF / .md", "Copy or download the whole brief. Your edits are marked as yours."],
    ]);
    // Next on the first four; the last keeps "Done. Try your own request →" and Close.
    expect(brief.slice(0, 4).every((s) => s.action.kind === "next")).toBe(true);
    const done = play(atBrief.state!, ["primary", "primary", "primary", "primary", "primary"]);
    expect(done.state).toBeNull();
    expect(done.effects).toEqual([{ type: "ended", completed: true }, { type: "navigate", href: FINISH_HREF }]);
  });

  it("Close on the last step finishes the tour too (and stays on the page)", () => {
    const last = { ...start(example), index: guidedSteps(example).length - 1 };
    expect(advanceTour(last, { type: "close" })).toEqual({ state: null, effects: [{ type: "ended", completed: true }] });
  });
});

describe("a brief that isn't the example, with no reply yet", () => {
  it("skips the sample and match steps and explains the paste box", () => {
    const steps = guidedSteps(ownBrief);
    const reply = steps.filter((s) => s.tab === "reply");
    expect(reply.map((s) => s.anchor)).toEqual(["reply-box", "proposal-card", "accept-all-clear", "conflict-card", "tab-brief"]);
    expect(reply[0].description).toContain("paste their reply here");
    // Nothing to fill or match for them: only the decision steps wait (and are passed over until there are updates).
    expect(steps.filter((s) => s.action.kind === "await").map((s) => s.anchor)).toEqual(["accept-all-clear", "conflict-card"]);
  });

  it("no updates yet: from the paste box straight to 'Next: the final brief →'", () => {
    const atBox = play(start(ownBrief), nexts(6));
    expect(atBox.anchor).toBe("reply-box");
    expect(play(atBox.state!, ["primary", "missing", "missing", "missing"]).anchor).toBe("tab-brief");
  });

  it("a reply already matched: straight to its updates", () => {
    const reply = guidedSteps({ ...ownBrief, hasReply: true }).filter((s) => s.tab === "reply");
    expect(reply.map((s) => s.anchor)).toEqual(["proposal-card", "accept-all-clear", "conflict-card", "tab-brief"]);
    const exampleDone = guidedSteps({ ...example, hasReply: true }).filter((s) => s.tab === "reply");
    expect(exampleDone.map((s) => s.anchor)).toEqual(["proposal-card", "accept-all-clear", "conflict-card", "tab-brief"]);
  });
});

describe("skipping", () => {
  it("skip (×, Skip tour, Esc) on any step ends the whole tour, not finished", () => {
    for (let i = 0; i < guidedSteps(example).length - 1; i++) {
      const t = advanceTour({ ...start(example), index: i }, { type: "close" });
      expect(t).toEqual({ state: null, effects: [{ type: "ended", completed: false }] });
    }
  });

  it("is remembered: the next brief opened doesn't start it", () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    const gate = createAutoTourGate();
    expect(gate.shouldStart(storage)).toBe(true);
    gate.started(storage);
    const { effects } = advanceTour(start(example), { type: "close" });
    const ended = effects.find((e) => e.type === "ended");
    if (ended?.type === "ended") recordTourOutcome(storage, ended.completed ? "completed" : "skipped");
    expect(data.get(TOUR_KEY)).toBe("skipped");
    expect(createAutoTourGate().shouldStart(storage)).toBe(false);
  });

  it("a missing Next-tab anchor still moves to that tab (the step floats, or is passed as its button)", () => {
    const at = { ...start(example), index: 5 };
    expect(advanceTour(at, { type: "missing" }).effects).toEqual([{ type: "switchTab", to: "reply" }]);
  });
});

describe("'How it works' starts the full tour from the current tab", () => {
  it("at the first step of that tab", () => {
    const steps = guidedSteps(example);
    expect(steps[startIndexFor(steps, "review")].anchor).toBe("scores");
    expect(steps[startIndexFor(steps, "reply")].anchor).toBe("sample-reply");
    expect(steps[startIndexFor(steps, "brief")].anchor).toBe("brief-summary");
  });
});

describe("the tour on the example makes zero network calls", () => {
  it("'Match it for me' matches the sample reply from the committed result, and the tour moves on", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const analysis = await analyzeText(EXAMPLE_REQUEST, fetcher);
    let state: TourState | null = play(start(example), [...nexts(6), "primary"]).state;
    state = play(state!, ["sampleFilled"]).state;
    const { effects } = advanceTour(state!, { type: "primary" });
    expect(effects).toEqual([{ type: "match" }]);
    // What BriefApp does for "match": the reply box matches the sample it holds.
    const doc = buildBriefDoc(analysis, EMPTY_EDITS);
    const shown = new Map(doc.questions.map((q) => [q.id, q.text]));
    const matched = await matchText(SAMPLE_REPLY, matchContext(analysis, (id) => shown.get(id)), 1, fetcher);
    const replies = addMatchResult(EMPTY_REPLIES, analysis, SAMPLE_REPLY, matched);
    expect(fetcher).not.toHaveBeenCalled();
    expect(replies.texts).toHaveLength(1);
    expect(play(state!, ["matched"]).anchor).toBe("proposal-card");
  });
});
