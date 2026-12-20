import { describe, expect, it, vi } from "vitest";
import { activeStep, goToStep, STEP_TARGET, type Progress } from "./steps";

const fresh: Progress = { edited: false, messageCopied: false, replies: 0, pending: 0, briefOpened: false };

describe("activeStep", () => {
  it.each<[string, Partial<Progress>, number]>([
    ["analysis done", {}, 1],
    ["working on the questions", { edited: true }, 2],
    ["client message copied (step 2 done)", { edited: true, messageCopied: true }, 3],
    ["copied without editing", { messageCopied: true }, 3],
    ["reply matched, updates waiting", { messageCopied: true, replies: 1, pending: 2 }, 3],
    ["reply matched, every update handled", { messageCopied: true, replies: 1, pending: 0 }, 4],
    ["second reply with new updates", { replies: 2, pending: 1 }, 3],
    ["Brief tab opened", { briefOpened: true }, 4],
    ["Brief tab opened while updates wait", { briefOpened: true, replies: 1, pending: 1 }, 4],
  ])("%s → step %i", (_name, state, step) => {
    expect(activeStep({ ...fresh, ...state })).toBe(step);
  });
});

describe("goToStep", () => {
  const setup = (reducedMotion = false) => {
    const scrolled: { id: string; options: ScrollIntoViewOptions }[] = [];
    const openBrief = vi.fn();
    const deps = {
      getElement: (id: string) => ({ scrollIntoView: (options: ScrollIntoViewOptions) => scrolled.push({ id, options }) }),
      openBrief,
      reducedMotion,
    };
    return { scrolled, openBrief, deps };
  };

  it.each([1, 2, 3] as const)("step %i scrolls to its section", (step) => {
    const { scrolled, openBrief, deps } = setup();
    goToStep(step, deps);
    expect(scrolled).toEqual([{ id: STEP_TARGET[step], options: { behavior: "smooth", block: "start" } }]);
    expect(openBrief).not.toHaveBeenCalled();
  });

  it("the sections are what the steps say: the sorted list, the questions, the reply box", () => {
    expect(STEP_TARGET).toEqual({ 1: "client-said", 2: "client-questions", 3: "client-reply" });
  });

  it("step 4 opens the Brief tab", () => {
    const { scrolled, openBrief, deps } = setup();
    goToStep(4, deps);
    expect(openBrief).toHaveBeenCalledTimes(1);
    expect(scrolled).toEqual([]);
  });

  it("jumps without animation when reduced motion is preferred, and does nothing if the section is missing", () => {
    const { scrolled, deps } = setup(true);
    goToStep(2, deps);
    expect(scrolled[0].options.behavior).toBe("auto");
    expect(() => goToStep(1, { ...deps, getElement: () => null })).not.toThrow();
  });
});
