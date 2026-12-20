/**
 * The "What happens next" step bar: which step is active, and where each step
 * goes. Pure; the DOM is passed in so it can be tested.
 */

export type Step = 1 | 2 | 3 | 4;

export const STEPS: { step: Step; label: string; hint: string }[] = [
  { step: 1, label: "Review what the client said", hint: "Check each item against the client’s words: click S1, S2… to see them." },
  { step: 2, label: "Send questions", hint: "Tick the questions you want, then copy the message." },
  { step: 3, label: "Paste their reply", hint: "Paste the client’s answer below, then accept or reject each proposed update." },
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

/** The id of the section each step scrolls to. Step 4 switches to the Brief tab instead. */
export const STEP_TARGET: Record<Exclude<Step, 4>, string> = {
  1: "client-said",
  2: "client-questions",
  3: "client-reply",
};

export interface StepDeps {
  getElement: (id: string) => { scrollIntoView: (options: ScrollIntoViewOptions) => void } | null;
  openBrief: () => void;
  reducedMotion: boolean;
}

/** Click on a step: scroll to its section (smoothly unless reduced motion), or open the Brief tab. */
export function goToStep(step: Step, deps: StepDeps): void {
  if (step === 4) {
    deps.openBrief();
    return;
  }
  deps.getElement(STEP_TARGET[step])?.scrollIntoView({ behavior: deps.reducedMotion ? "auto" : "smooth", block: "start" });
}
