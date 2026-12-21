import { describe, expect, it } from "vitest";
import { activeStep, goToStep, STEP_TARGET, type Progress, type View } from "./steps";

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
    const opened: string[] = [];
    const deps = {
      getElement: (id: string) => ({ scrollIntoView: (options: ScrollIntoViewOptions) => void scrolled.push({ id, options }) }),
      openView: (view: View) => void opened.push(view),
      afterRender: (fn: () => void) => fn(),
      reducedMotion,
    };
    return { scrolled, opened, deps };
  };

  it.each([
    [1, "review"],
    [2, "review"],
    [3, "reply"],
  ] as const)("step %i opens the %s tab, then scrolls to its section", (step, view) => {
    const { scrolled, opened, deps } = setup();
    goToStep(step, deps);
    expect(opened).toEqual([view]);
    expect(scrolled).toEqual([{ id: STEP_TARGET[step], options: { behavior: "smooth", block: "start" } }]);
  });

  it("the sections are what the steps say: the sorted list, the questions, the reply box", () => {
    expect(STEP_TARGET).toEqual({ 1: "client-said", 2: "client-questions", 3: "client-reply" });
  });

  it("step 4 opens the Brief tab at its top", () => {
    const { scrolled, opened, deps } = setup();
    goToStep(4, deps);
    expect(opened).toEqual(["brief"]);
    expect(scrolled).toEqual([]);
  });

  it("scrolls only after the tab has rendered", () => {
    const { scrolled, deps } = setup();
    const later: (() => void)[] = [];
    goToStep(3, { ...deps, afterRender: (fn) => void later.push(fn) });
    expect(scrolled).toEqual([]);
    later.forEach((fn) => fn());
    expect(scrolled.map((s) => s.id)).toEqual(["client-reply"]);
  });

  it("jumps without animation when reduced motion is preferred, and does nothing if the section is missing", () => {
    const { scrolled, deps } = setup(true);
    goToStep(2, deps);
    expect(scrolled[0].options.behavior).toBe("auto");
    expect(() => goToStep(1, { ...deps, getElement: () => null })).not.toThrow();
  });
});
