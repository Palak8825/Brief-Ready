import { describe, expect, it } from "vitest";
import {
  createAutoTourGate,
  HINT_KEYS,
  HINT_TEXT,
  overlaysOff,
  presentSteps,
  recordTourEnd,
  recordTourOutcome,
  takeHint,
  TOUR_BAR_GAP,
  TOUR_KEY,
  tourScrollTop,
  tourSelector,
  tourSteps,
} from "./tour";

function memory(): Pick<Storage, "getItem" | "setItem"> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

const blocked = {
  getItem: (): string | null => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

describe("guided tour: starts by itself once per browser", () => {
  it("first brief open → starts once; a second open (a new page load, same browser) → no tour", () => {
    const s = memory();
    const firstLoad = createAutoTourGate();
    expect(firstLoad.shouldStart(s)).toBe(true);
    firstLoad.started(s);
    expect(s.data.get(TOUR_KEY)).toBe("seen");
    expect(firstLoad.shouldStart(s)).toBe(false);
    expect(createAutoTourGate().shouldStart(s)).toBe(false);
  });

  it("skipped or completed is remembered: never again", () => {
    for (const outcome of ["skipped", "completed"] as const) {
      const s = memory();
      recordTourOutcome(s, outcome);
      expect(s.data.get(TOUR_KEY)).toBe(outcome);
      expect(createAutoTourGate().shouldStart(s)).toBe(false);
    }
  });

  it("a choice from the old one-time offer ('started', 'declined') also counts as seen", () => {
    for (const old of ["started", "declined"]) {
      const s = memory();
      s.data.set(TOUR_KEY, old);
      expect(createAutoTourGate().shouldStart(s)).toBe(false);
    }
  });

  it("storage blocked or missing: at most once per page load, never a throw", () => {
    for (const storage of [blocked, null]) {
      const load = createAutoTourGate();
      expect(load.shouldStart(storage)).toBe(true);
      expect(() => load.started(storage)).not.toThrow();
      expect(load.shouldStart(storage)).toBe(false);
      expect(createAutoTourGate().shouldStart(storage)).toBe(true);
    }
    expect(() => recordTourOutcome(blocked, "skipped")).not.toThrow();
  });

  it("?notour suppresses it", () => {
    const s = memory();
    const load = createAutoTourGate();
    expect(load.shouldStart(s, { notour: true })).toBe(false);
    expect(s.data.size).toBe(0);
    expect(load.shouldStart(s)).toBe(true);
  });

  it("replay from the header doesn't depend on the stored outcome: all steps are there after a skip", () => {
    const s = memory();
    recordTourOutcome(s, "skipped");
    expect(presentSteps(tourSteps({ isExample: false }), () => true)).toHaveLength(6);
  });
});

describe("skipping the tour at any step ends every automatic overlay, across reloads", () => {
  it("a skip of the automatic tour: no auto tour and no hint on any tab, after a reload too", () => {
    const storage = memory();
    const gate = createAutoTourGate();
    expect(gate.shouldStart(storage)).toBe(true);
    gate.started(storage);
    recordTourEnd(storage, { auto: true, completed: false });
    expect(storage.data.get(TOUR_KEY)).toBe("skipped");
    // A reload: a fresh gate, the same storage.
    const reloaded = createAutoTourGate();
    expect(reloaded.shouldStart(storage)).toBe(false);
    expect(overlaysOff(storage)).toBe(true);
    for (const hint of Object.keys(HINT_KEYS) as (keyof typeof HINT_KEYS)[]) expect(takeHint(storage, hint)).toBe(false);
  });

  it("a skip during a 'How it works' replay counts too, even after the automatic tour was completed", () => {
    const storage = memory();
    recordTourEnd(storage, { auto: true, completed: true });
    expect(storage.data.get(TOUR_KEY)).toBe("completed");
    expect(overlaysOff(storage)).toBe(false);
    recordTourEnd(storage, { auto: false, completed: false });
    expect(overlaysOff(storage)).toBe(true);
    expect(takeHint(storage, "accept")).toBe(false);
    // Finishing a later replay doesn't turn the overlays back on.
    recordTourEnd(storage, { auto: false, completed: true });
    expect(overlaysOff(storage)).toBe(true);
  });

  it("finishing the tour keeps the one-time hints; skipping never stops 'How it works' (it doesn't read storage)", () => {
    const storage = memory();
    recordTourEnd(storage, { auto: true, completed: true });
    expect(takeHint(storage, "accept")).toBe(true);
    expect(takeHint(storage, "accept")).toBe(false);
  });
});

describe("tour steps", () => {
  it("six steps top down: scores, source, legend (beside the message), first Confirmed row, questions, then 'Next: the Client reply tab'", () => {
    const steps = tourSteps({ isExample: false, confirmedSentenceId: "S2" });
    expect(steps.map((s) => s.anchor)).toEqual(["scores", "source", "legend", "confirmed-row", "questions", "tab-reply"]);
    expect(steps[5].title).toBe("Next: the Client reply tab");
    expect(steps.map((s) => s.description)).toEqual([
      "Addressed = decisions the client mentioned. Settled = decisions clear enough to build. The pills count each status.",
      "The client’s words are highlighted by status. Click any item to see its exact words light up; click highlighted words to jump to their item.",
      "Green underline = Confirmed, said clearly. Amber wavy = Unclear, vague or hedged. Rose dashed = Out of scope, ruled out. Missing = needed but never mentioned, listed under the message.",
      "Each row quotes the client’s exact words and names its sentence. Click S2 and those words light up in the message.",
      "A question for each gap, beside the items. Tick the ones you want, then press Copy client message.",
      "When the client answers, open this tab and paste the reply. BriefReady proposes updates; nothing changes until you accept.",
    ]);
    expect(tourSelector("legend")).toBe('[data-tour="legend"]');
  });

  it("names the real sentence of the first Confirmed item, and invites the sample reply on the example", () => {
    const steps = tourSteps({ isExample: true, confirmedSentenceId: "S4" });
    expect(steps[3].description).toContain("Click S4 and those words light up in the message.");
    expect(steps[5].description).toMatch(/nothing changes until you accept\. Try the sample reply there\.$/);
  });

  it("a step whose anchor is missing is skipped silently (e.g. no Confirmed items)", () => {
    const onPage = new Set(['[data-tour="source"]', '[data-tour="legend"]', '[data-tour="scores"]', '[data-tour="questions"]', '[data-tour="tab-reply"]']);
    const steps = presentSteps(tourSteps({ isExample: false }), (sel) => onPage.has(sel));
    expect(steps.map((s) => s.anchor)).toEqual(["scores", "source", "legend", "questions", "tab-reply"]);
  });
});

describe("one-time hints", () => {
  it("each is shown once, then remembered", () => {
    const s = memory();
    expect(takeHint(s, "accept")).toBe(true);
    expect(takeHint(s, "accept")).toBe(false);
    expect([...s.data.keys()]).toEqual([HINT_KEYS.accept]);
  });

  it("each has a real title, never driver.js's placeholder 'Popover Title'", () => {
    // The Brief tab's popover hint is gone: the guided tour covers the Brief tab.
    expect(Object.values(HINT_TEXT).map((h) => h.title)).toEqual(["Review each update"]);
    for (const step of [...Object.values(HINT_TEXT), ...tourSteps({ isExample: true })]) {
      expect(step.title.trim()).not.toBe("");
      expect(step.title).not.toBe("Popover Title");
    }
  });

  it("are not shown when storage can't remember them", () => {
    expect(takeHint(null, "accept")).toBe(false);
  });
});

describe("tour scroll before highlighting", () => {
  // Desktop: the sticky step bar is 116px tall, so tops land at 124px.
  const bar = 116;
  const below = bar + TOUR_BAR_GAP;

  it("leaves a fully visible element clear of the bar where it is", () => {
    expect(tourScrollTop({ top: 300, height: 200, viewportHeight: 900, scrollY: 500, barHeight: bar })).toBeNull();
  });

  it("puts the top of an element taller than the viewport just below the step bar", () => {
    // The questions column at 1440×900: 1600px tall, its top 300px down the viewport.
    const y = tourScrollTop({ top: 300, height: 1600, viewportHeight: 900, scrollY: 1000, barHeight: bar });
    expect(y).toBe(1000 + 300 - below);
  });

  it("also when the tall element starts above the viewport (driver.js would leave it under the bar)", () => {
    const y = tourScrollTop({ top: -500, height: 1600, viewportHeight: 900, scrollY: 1000, barHeight: bar });
    expect(y).toBe(1000 - 500 - below);
  });

  it("moves an element whose top sits under the bar down to just below it", () => {
    const y = tourScrollTop({ top: 40, height: 200, viewportHeight: 900, scrollY: 800, barHeight: bar });
    expect(y).toBe(800 + 40 - below);
  });

  it("treats an element that fits the viewport but not the space below the bar as too tall", () => {
    const y = tourScrollTop({ top: 1200, height: 850, viewportHeight: 900, scrollY: 0, barHeight: bar });
    expect(y).toBe(1200 - below);
  });

  it("centres an element below the viewport, never higher than just below the bar", () => {
    expect(tourScrollTop({ top: 1500, height: 200, viewportHeight: 900, scrollY: 0, barHeight: bar })).toBe(1500 - 350);
    // 700px tall: centring would put its top at 100, under the bar, so it goes to 124.
    expect(tourScrollTop({ top: 1500, height: 700, viewportHeight: 900, scrollY: 0, barHeight: bar })).toBe(1500 - below);
  });

  it("on phones (bar not sticky) the offset is just the gap", () => {
    const y = tourScrollTop({ top: -100, height: 1200, viewportHeight: 844, scrollY: 600, barHeight: 0 });
    expect(y).toBe(600 - 100 - TOUR_BAR_GAP);
  });

  it("never scrolls above the page top, and skips a no-op scroll", () => {
    expect(tourScrollTop({ top: 50, height: 2000, viewportHeight: 900, scrollY: 0, barHeight: bar })).toBeNull();
    expect(tourScrollTop({ top: 20, height: 2000, viewportHeight: 900, scrollY: 30, barHeight: bar })).toBe(0);
  });
});
