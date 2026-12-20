import { describe, expect, it } from "vitest";
import { HINT_KEYS, presentSteps, recordTourChoice, shouldOfferTour, takeHint, TOUR_KEY, tourSelector, tourSteps } from "./tour";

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
  it("six steps anchored to data-tour attributes, in order, with the agreed wording", () => {
    const steps = tourSteps({ isExample: false, confirmedSentenceId: "S2" });
    expect(steps.map((s) => s.anchor)).toEqual(["source", "confirmed-source", "legend", "scores", "questions", "reply"]);
    expect(steps.map((s) => s.description)).toEqual([
      "The client’s message, split into sentences S1, S2… Every item below points back to one of them.",
      "Each item quotes the client’s exact words. Click S2 to see where it came from.",
      "Confirmed = said clearly. Unclear = vague or hedged. Missing = needed but never mentioned. Out of scope = ruled out.",
      "How much of the project the client has actually decided.",
      "Questions drafted for every gap. Tick the ones you want, then copy the message.",
      "When the client answers, paste it here. BriefReady proposes updates; nothing changes until you accept.",
    ]);
    expect(tourSelector("legend")).toBe('[data-tour="legend"]');
  });

  it("names the real sentence of the first Confirmed item, and invites the sample reply on the example", () => {
    const steps = tourSteps({ isExample: true, confirmedSentenceId: "S4" });
    expect(steps[1].description).toContain("Click S4 to see where it came from.");
    expect(steps[5].description).toMatch(/nothing changes until you accept\. Try the sample reply now\.$/);
  });

  it("a step whose anchor is missing is skipped silently (e.g. no Confirmed items)", () => {
    const onPage = new Set(['[data-tour="source"]', '[data-tour="legend"]', '[data-tour="scores"]', '[data-tour="questions"]', '[data-tour="reply"]']);
    const steps = presentSteps(tourSteps({ isExample: false }), (sel) => onPage.has(sel));
    expect(steps.map((s) => s.anchor)).toEqual(["source", "legend", "scores", "questions", "reply"]);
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

  it("are not shown when storage can't remember them", () => {
    expect(takeHint(null, "accept")).toBe(false);
  });
});
