import { tourSteps, type TourStep } from "./tour";

/**
 * One guided tour across the three tabs: Review → Client reply → Brief.
 * Pure: the plan (which steps, in which tab, what each one's button does) and
 * the state machine that moves through it. BriefApp performs the effects
 * (switch tab, fill the sample, match it) and shows each step with driver.js.
 */

export type TourTab = "review" | "reply" | "brief";

/** What a step's main button does. */
export type StepAction =
  /** Plain "Next". */
  | { kind: "next" }
  /** Switches to another tab, then the tour continues there. */
  | { kind: "tab"; to: TourTab; label: string }
  /** Waits for the visitor to do it (click the highlighted button); the button does it for them. */
  | { kind: "await"; event: AwaitEvent; label: string }
  /** The last step: a link to start their own request, or Close. */
  | { kind: "finish"; label: string; href: string; closeLabel: string };

/** What a waiting step waits for: the visitor doing it, or its button doing it for them. */
export type AwaitEvent = "sampleFilled" | "matched" | "acceptedClear" | "conflictChosen";

/** The effect each waiting step’s button asks BriefApp for. */
const DO_IT: Record<AwaitEvent, TourEffect["type"]> = {
  sampleFilled: "fillSample",
  matched: "match",
  acceptedClear: "acceptClear",
  conflictChosen: "useReply",
};

export const ACCEPT_CLEAR_LABEL = "Accept them for me";
export const USE_REPLY_LABEL = "Use the reply for me";

export interface GuidedStep extends TourStep {
  tab: TourTab;
  action: StepAction;
}

export interface TourContext {
  /** The example brief: "Try a sample reply" is there to click. */
  sampleAvailable: boolean;
  /** At least one client reply was already matched. */
  hasReply: boolean;
  isExample: boolean;
  confirmedSentenceId?: string;
}

export const NEXT_TO_REPLY = "Next: the client replies. Let’s see how BriefReady handles that →";
export const NEXT_TO_BRIEF = "Next: the final brief →";
export const FINISH_LABEL = "Done. Try your own request →";
export const FINISH_HREF = "/?new";

const next = { kind: "next" } as const;

/** Review: the existing steps; the last one moves to the Client reply tab. */
function reviewPart(ctx: TourContext): GuidedStep[] {
  const steps = tourSteps({ isExample: ctx.isExample, confirmedSentenceId: ctx.confirmedSentenceId });
  return steps.map((s, i) =>
    i === steps.length - 1
      ? {
          anchor: "tab-reply",
          title: "Next: the client replies",
          description: "When the client answers your questions, BriefReady matches the reply against the brief.",
          floating: true,
          tab: "review",
          action: { kind: "tab", to: "reply", label: NEXT_TO_REPLY },
        }
      : { ...s, tab: "review", action: next },
  );
}

/**
 * Client reply. On the example with no reply yet: fill the sample, match it,
 * then the first proposed update and a conflict card (skipped if there is
 * none). Otherwise: the paste box, and any updates already there.
 */
function replyPart(ctx: TourContext): GuidedStep[] {
  const tryIt = ctx.sampleAvailable && !ctx.hasReply;
  const intro: GuidedStep[] = tryIt
    ? [
        {
          anchor: "sample-reply",
          title: "Try a sample reply",
          description: "Click to fill in a sample client reply.",
          tab: "reply",
          action: { kind: "await", event: "sampleFilled", label: "Fill it for me" },
        },
        {
          anchor: "match-reply",
          title: "Match client reply",
          description: "Match it against the brief.",
          tab: "reply",
          action: { kind: "await", event: "matched", label: "Match it for me" },
        },
      ]
    : ctx.hasReply
      ? []
      : [
          {
            anchor: "reply-box",
            title: "Paste the reply",
            description:
              "When the client answers, paste their reply here and press Match client reply. BriefReady proposes updates; nothing changes until you accept.",
            tab: "reply",
            action: next,
          },
        ];
  return [
    ...intro,
    {
      anchor: "proposal-card",
      title: "Proposed updates",
      description: "Each update shows the client’s words, before and after. Accept or reject.",
      tab: "reply",
      action: next,
    },
    {
      anchor: "accept-all-clear",
      title: "Accept all clear",
      description: "Accept the clear answers in one click.",
      tab: "reply",
      action: { kind: "await", event: "acceptedClear", label: ACCEPT_CLEAR_LABEL },
    },
    {
      anchor: "conflict-card",
      title: "A changed mind",
      description: "The client changed their mind. Choose which version the brief uses: “Use the reply” or “Keep the original”.",
      tab: "reply",
      action: { kind: "await", event: "conflictChosen", label: USE_REPLY_LABEL },
    },
    {
      anchor: "tab-brief",
      title: "Next: the final brief",
      description: "Everything settled so far, ready to send.",
      floating: true,
      // Below the Brief tab, right-aligned: never over the top nav, so the tab stays visible.
      placement: { side: "bottom", align: "end" },
      tab: "reply",
      action: { kind: "tab", to: "brief", label: NEXT_TO_BRIEF },
    },
  ];
}

/** Brief: the document, top to bottom, then Copy/download; the last step offers their own request, or Close. */
function briefPart(): GuidedStep[] {
  return [
    {
      anchor: "brief-summary",
      title: "Summary",
      description: "A short summary built only from what’s settled. Edit it if you like.",
      tab: "brief",
      action: next,
    },
    {
      anchor: "brief-decisions",
      title: "Key decisions",
      description: "Each decision with its status and source. Unclear and Missing ones are still open.",
      tab: "brief",
      action: next,
    },
    {
      anchor: "brief-deliverables",
      title: "Deliverables",
      description: "What you’ll build, with the client’s words. Tick when delivered.",
      tab: "brief",
      action: next,
    },
    {
      anchor: "brief-questions",
      title: "Questions for the client",
      description: "The questions still open. Edit them, then Copy client message.",
      tab: "brief",
      action: next,
    },
    {
      anchor: "brief-send",
      title: "Copy brief / PDF / .md",
      description: "Copy or download the whole brief. Your edits are marked as yours.",
      floating: true,
      tab: "brief",
      action: { kind: "finish", label: FINISH_LABEL, href: FINISH_HREF, closeLabel: "Close" },
    },
  ];
}

/** The whole tour, every tab in order. */
export function guidedSteps(ctx: TourContext): GuidedStep[] {
  return [...reviewPart(ctx), ...replyPart(ctx), ...briefPart()];
}

/** "How it works": the full tour from the current tab onwards. */
export function startIndexFor(steps: readonly GuidedStep[], tab: TourTab): number {
  return Math.max(0, steps.findIndex((s) => s.tab === tab));
}

export interface TourState {
  steps: GuidedStep[];
  index: number;
  /** Started by itself: its outcome is remembered. */
  auto: boolean;
}

export type TourEvent =
  | { type: "primary" }
  /** ×, "Skip tour", Esc or a click outside: ends the whole tour. "Close" on the last step too. */
  | { type: "close" }
  | { type: "sampleFilled" }
  | { type: "matched" }
  /** "Accept all clear" was pressed (by the visitor, or by the tour). */
  | { type: "acceptedClear" }
  /** A conflict was decided: "Use the reply", "Keep the original", or a choice between the reply’s own answers. */
  | { type: "conflictChosen" }
  /** The step's element isn't on the page: move past it. */
  | { type: "missing" };

export type TourEffect =
  | { type: "switchTab"; to: TourTab }
  | { type: "fillSample" }
  | { type: "match" }
  | { type: "acceptClear" }
  /** "Use the reply" on the first waiting conflict. */
  | { type: "useReply" }
  | { type: "navigate"; href: string }
  | { type: "ended"; completed: boolean };

export interface TourTransition {
  state: TourState | null;
  effects: TourEffect[];
}

function moveTo(state: TourState, index: number, effects: TourEffect[] = []): TourTransition {
  if (index >= state.steps.length) return { state: null, effects: [...effects, { type: "ended", completed: true }] };
  const at = state.steps[index];
  const from = state.steps[state.index];
  // Entering another tab's steps (e.g. a tab step skipped): switch first.
  const switchTab = at.tab !== from.tab && !effects.some((e) => e.type === "switchTab") ? [{ type: "switchTab" as const, to: at.tab }] : [];
  return { state: { ...state, index }, effects: [...effects, ...switchTab] };
}

/** One event in, the next state and what BriefApp must do. */
export function advanceTour(state: TourState, event: TourEvent): TourTransition {
  const step = state.steps[state.index];
  const action = step.action;
  switch (event.type) {
    case "close":
      // Closing the last step is finishing it; anywhere else it skips the rest of the tour.
      return { state: null, effects: [{ type: "ended", completed: action.kind === "finish" }] };
    case "missing":
      // A tab or finish step always shows (floating); anything else is passed over.
      return action.kind === "tab" ? advanceTour(state, { type: "primary" }) : moveTo(state, state.index + 1);
    case "sampleFilled":
    case "acceptedClear":
    case "conflictChosen":
      // Done before its step (an early click): ignored here; its step is passed over as missing.
      return action.kind === "await" && action.event === event.type ? moveTo(state, state.index + 1) : { state, effects: [] };
    case "matched": {
      if (action.kind !== "await" || (action.event !== "sampleFilled" && action.event !== "matched")) return { state, effects: [] };
      // Matched straight away (before the fill step moved on): past both waiting steps.
      const skip = action.event === "sampleFilled" && state.steps[state.index + 1]?.action.kind === "await" ? 2 : 1;
      return moveTo(state, state.index + skip);
    }
    case "primary":
      switch (action.kind) {
        case "next":
          return moveTo(state, state.index + 1);
        case "tab":
          return moveTo(state, state.index + 1, [{ type: "switchTab", to: action.to }]);
        case "await":
          // "Fill it for me", "Match it for me"…: the step moves on when the event arrives.
          return { state, effects: [{ type: DO_IT[action.event] } as TourEffect] };
        case "finish":
          return { state: null, effects: [{ type: "ended", completed: true }, { type: "navigate", href: action.href }] };
      }
  }
}

/** The guided tour asks the reply box to fill in the sample reply, or to match it (a new `n` each time). */
export interface ReplyTourCommand {
  kind: "fill" | "match";
  n: number;
}
