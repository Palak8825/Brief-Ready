import { describe, expect, it } from "vitest";
import { HINT_KEYS, HINT_TEXT, presentSteps, tourStepsFor, recordTourChoice, shouldOfferTour, takeHint, TOUR_KEY, tourScrollTop, tourSelector, tourSteps, TOUR_BAR_GAP } from "./tour";

function memory(): Pick<Storage, "getItem" | "setItem"> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe("tour offer", () => {
  it("is offered once: after Start it is not offered again", () => {
    const s = memory();
    expect(shouldOfferTour(s)).toBe(true);
    recordTourChoice(s, "started");
    expect(shouldOfferTour(s)).toBe(false);
    expect(s.data.get(TOUR_KEY)).toBe("started");
  });

  it("'No thanks' is remembered", () => {
    const s = memory();
    recordTourChoice(s, "declined");
    expect(shouldOfferTour(s)).toBe(false);
    expect(s.data.get(TOUR_KEY)).toBe("declined");
  });

  it("never nags when storage is missing or blocked", () => {
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(shouldOfferTour(null)).toBe(false);
    expect(shouldOfferTour(blocked)).toBe(false);
    expect(() => recordTourChoice(blocked, "declined")).not.toThrow();
  });

  it("replay from the header doesn't depend on the stored choice: all steps are there after 'No thanks'", () => {
    const s = memory();
    recordTourChoice(s, "declined");
    const steps = presentSteps(tourSteps({ isExample: false }), () => true);
    expect(steps).toHaveLength(6);
  });
});

describe("tour steps", () => {
  it("six steps top down: scores, source, first Confirmed card, legend, questions, then 'Next: the Client reply tab'", () => {
    const steps = tourSteps({ isExample: false, confirmedSentenceId: "S2" });
    expect(steps.map((s) => s.anchor)).toEqual(["scores", "source", "confirmed-card", "legend", "questions", "tab-reply"]);
    expect(steps[5].title).toBe("Next: the Client reply tab");
    expect(steps.map((s) => s.description)).toEqual([
      "Addressed = decisions the client mentioned. Settled = decisions clear enough to build.",
      "The client’s message, split into sentences S1, S2… Every item points back to one of them.",
      "Each item quotes the client’s exact words. Click S2 to see where it came from.",
      "Confirmed = said clearly. Unclear = vague or hedged. Missing = needed but never mentioned. Out of scope = ruled out.",
      "Questions drafted for every gap. Tick the ones you want, then press Copy client message.",
      "When the client answers, open this tab and paste the reply. BriefReady proposes updates; nothing changes until you accept.",
    ]);
    expect(tourSelector("legend")).toBe('[data-tour="legend"]');
  });

  it("names the real sentence of the first Confirmed item, and invites the sample reply on the example", () => {
    const steps = tourSteps({ isExample: true, confirmedSentenceId: "S4" });
    expect(steps[2].description).toContain("Click S4 to see where it came from.");
    expect(steps[5].description).toMatch(/nothing changes until you accept\. Try the sample reply there\.$/);
  });

  it("a step whose anchor is missing is skipped silently (e.g. no Confirmed items)", () => {
    const onPage = new Set(['[data-tour="source"]', '[data-tour="legend"]', '[data-tour="scores"]', '[data-tour="questions"]', '[data-tour="tab-reply"]']);
    const steps = presentSteps(tourSteps({ isExample: false }), (sel) => onPage.has(sel));
    expect(steps.map((s) => s.anchor)).toEqual(["scores", "source", "legend", "questions", "tab-reply"]);
  });
});

describe("tab-aware tour", () => {
  it("on the Brief tab: three Brief steps with the agreed wording", () => {
    const steps = tourStepsFor("brief", { isExample: true });
    expect(steps.map((s) => s.anchor)).toEqual(["brief-deliverables", "brief-tbc", "brief-send"]);
    expect(steps.map((s) => [s.title, s.description])).toEqual([
      ["Confirmed deliverables", "What the client clearly asked for, with sources; tick when delivered."],
      ["To be confirmed", "Still open; these become your questions."],
      ["Client message and brief", "Copy or download and send."],
    ]);
  });

  it("on the Client reply tab: paste box/sample → a proposal's Accept/Reject → what conflict and Confirms cards mean", () => {
    const steps = tourStepsFor("reply", { isExample: true });
    expect(steps.map((s) => [s.anchor, s.title])).toEqual([
      ["reply-box", "Paste the reply"],
      ["decide", "Accept or reject"],
      ["reply-updates", "Conflict and Confirms cards"],
    ]);
    expect(steps[0].description).toBe("Paste what the client wrote back, then press Match client reply. Or try the sample reply.");
    expect(steps[2].description).toContain("A conflict card means the reply contradicts something said earlier");
    expect(steps[2].description).toContain("A Confirms card only agrees with the brief; there is nothing to accept.");
    // Before any reply only the paste box is on the page: the other two still show, centred.
    const present = presentSteps(steps, (sel) => sel === '[data-tour="reply-box"]');
    expect(present.map((s) => s.anchor)).toEqual(["reply-box", "", ""]);
    expect(present.map((s) => s.title)).toEqual(["Paste the reply", "Accept or reject", "Conflict and Confirms cards"]);
  });

  it("on the Review tab: the Review tour", () => {
    expect(tourStepsFor("review", { isExample: false })).toEqual(tourSteps({ isExample: false }));
  });
});

describe("one-time hints", () => {
  it("each is shown once, then remembered", () => {
    const s = memory();
    expect(takeHint(s, "accept")).toBe(true);
    expect(takeHint(s, "accept")).toBe(false);
    expect(takeHint(s, "brief")).toBe(true);
    expect(takeHint(s, "brief")).toBe(false);
    expect([...s.data.keys()].sort()).toEqual([HINT_KEYS.accept, HINT_KEYS.brief].sort());
  });

  it("each has a real title, never driver.js's placeholder 'Popover Title'", () => {
    expect(Object.values(HINT_TEXT).map((h) => h.title)).toEqual(["Review each update", "Your final brief"]);
    for (const step of [...Object.values(HINT_TEXT), ...tourSteps({ isExample: true }), ...tourStepsFor("brief", { isExample: false })]) {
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
