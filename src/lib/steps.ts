/**
 * The "What happens next" step bar: which step is active, and where each step
 * goes. Pure; the DOM is passed in so it can be tested.
 */

export type Step = 1 | 2 | 3 | 4;

/** The three tabs, matching the step bar: Review (steps 1–2), Client reply (3), Brief (4). */
export type View = "review" | "reply" | "brief";

export const STEPS: { step: Step; label: string; hint: string }[] = [
  { step: 1, label: "Review what the client said", hint: "Check each item against the client’s words: click S1, S2… to see them." },
  { step: 2, label: "Send questions", hint: "Tick the questions you want, then copy the message." },
  { step: 3, label: "Paste their reply", hint: "On the Client reply tab, paste the client’s answer, then accept or reject each proposed update." },
  { step: 4, label: "Copy the final brief", hint: "Open the Brief tab to copy the final brief, or keep editing." },
];

export interface Progress {
  /** The user changed something on the Review tab (a question ticked, edited, added…). */
  edited: boolean;
  /** The client message was copied (or shown for manual copying). */
  messageCopied: boolean;
  /** Replies matched so far. */
  replies: number;
  /** Proposals still waiting for Accept / Reject / a choice. */
  pending: number;
  /** The Brief tab has been opened since the analysis. */
  briefOpened: boolean;
}

/**
 * analysis done → 1; working on the questions → 2; message copied → 3;
 * reply matched → 3 until every proposal is handled → 4; Brief tab opened → 4.
 */
export function activeStep(p: Progress): Step {
  if (p.briefOpened) return 4;
  if (p.replies > 0) return p.pending > 0 ? 3 : 4;
  if (p.messageCopied) return 3;
  if (p.edited) return 2;
  return 1;
}

export type StepState = "done" | "active" | "next";

/**
 * How one step shows in the bar. Earlier steps are done (✓), except step 3
 * while proposals still wait for a decision: it is never ticked then, and reads
 * "Review their reply (N waiting)".
 */
export function stepDisplay(step: Step, active: Step, pending: number): { state: StepState; label: string } {
  const label = step === 3 && pending > 0 ? `Review their reply (${pending} waiting)` : STEPS[step - 1].label;
  const state: StepState = step === active ? "active" : step < active && !(step === 3 && pending > 0) ? "done" : "next";
  return { state, label };
}

/** The tab each step opens. */
export const STEP_VIEW: Record<Step, View> = { 1: "review", 2: "review", 3: "reply", 4: "brief" };

/** The section a step scrolls to once its tab is open. The Brief tab opens at its top. */
export const STEP_TARGET: Record<Exclude<Step, 4>, string> = {
  1: "client-said",
  2: "client-questions",
  3: "client-reply",
};

export interface StepDeps {
  getElement: (id: string) => { scrollIntoView: (options: ScrollIntoViewOptions) => void } | null;
  openView: (view: View) => void;
  /** Runs the scroll once the opened tab has rendered (the next frame in the browser). */
  afterRender: (fn: () => void) => void;
  reducedMotion: boolean;
}

/** Click on a step: open its tab, then scroll to its section (smoothly unless reduced motion). */
export function goToStep(step: Step, deps: StepDeps): void {
  deps.openView(STEP_VIEW[step]);
  if (step === 4) return;
  const id = STEP_TARGET[step];
  deps.afterRender(() => deps.getElement(id)?.scrollIntoView({ behavior: deps.reducedMotion ? "auto" : "smooth", block: "start" }));
}
