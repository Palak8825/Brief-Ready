/**
 * The first-visit tour and one-time hints: what they say, where they point,
 * and what is remembered in localStorage. Pure; the driver.js adapter is in
 * components/tour.ts.
 */

type TourStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * Set when the Review tour auto-starts ("seen"), then "completed" or "skipped".
 * Any value, including "started"/"declined" from the old one-time offer, means
 * it never auto-starts again.
 */
export const TOUR_KEY = "briefready:tour";
export type TourOutcome = "seen" | "completed" | "skipped";

export const HINT_KEYS = {
  accept: "briefready:hint:accept",
} as const;
export type Hint = keyof typeof HINT_KEYS;

/** Every hint has a real title: driver.js would otherwise show its placeholder "Popover Title". */
export const HINT_TEXT: Record<Hint, { anchor: string; title: string; text: string }> = {
  accept: { anchor: "accept", title: "Review each update", text: "Accept or reject each update. Your brief changes only when you say so." },
};

/** Storage that throws (private mode, blocked) counts as "already answered": never nag. */
function read(storage: TourStorage | null, key: string): string | null | undefined {
  try {
    return storage ? storage.getItem(key) : undefined;
  } catch {
    return undefined;
  }
}

function write(storage: TourStorage | null, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Not remembered; nothing else to do.
  }
}

/**
 * The Review tour starts by itself once per browser: the first time any
 * brief's Review tab is shown. With storage blocked it can't be remembered, so
 * it starts at most once per page load. `?notour` (screenshots) suppresses it.
 * One gate per page load: BriefApp keeps a module-level one.
 */
export function createAutoTourGate() {
  let startedThisLoad = false;
  return {
    shouldStart(storage: TourStorage | null, { notour = false }: { notour?: boolean } = {}): boolean {
      if (notour || startedThisLoad) return false;
      const seen = read(storage, TOUR_KEY);
      // null: never seen. undefined: storage missing or blocked, so only the per-load limit applies.
      return seen === null || seen === undefined;
    },
    /** Call when it auto-starts: remembered before it ends, so closing the tab mid-tour counts too. */
    started(storage: TourStorage | null): void {
      startedThisLoad = true;
      recordTourOutcome(storage, "seen");
    },
  };
}
export type AutoTourGate = ReturnType<typeof createAutoTourGate>;

export function recordTourOutcome(storage: TourStorage | null, outcome: TourOutcome): void {
  write(storage, TOUR_KEY, outcome);
}

/**
 * The tour ended. A skip (×, "Skip tour", Esc, a click outside) at any step,
 * automatic or from "How it works", turns off every automatic overlay for good:
 * the auto tour and the one-time hints, on every tab, across reloads. Finishing
 * the automatic tour records "completed"; finishing a replay changes nothing.
 */
export function recordTourEnd(storage: TourStorage | null, { auto, completed }: { auto: boolean; completed: boolean }): void {
  if (!completed) recordTourOutcome(storage, "skipped");
  else if (auto) recordTourOutcome(storage, "completed");
}

/** True once the visitor skipped the tour: no automatic overlay shows again. */
export function overlaysOff(storage: TourStorage | null): boolean {
  return read(storage, TOUR_KEY) === "skipped";
}

/** `?notour` in the address: the tour never starts by itself (handy for screenshots). */
export const NOTOUR_PARAM = "notour";

/** True the first time only; the hint is then remembered as seen. */
export function takeHint(storage: TourStorage | null, hint: Hint): boolean {
  if (overlaysOff(storage)) return false;
  if (read(storage, HINT_KEYS[hint]) !== null) return false;
  write(storage, HINT_KEYS[hint], "seen");
  return true;
}

export interface TourStep {
  /** The value of the element's data-tour attribute. */
  anchor: string;
  title: string;
  description: string;
  /** Shown centred, without a highlight, when its element isn't on the page (e.g. before any reply). */
  floating?: boolean;
  /** Where the popover sits beside its element (desktop); phones always use below, centred. */
  placement?: { side: "top" | "bottom" | "left" | "right"; align: "start" | "center" | "end" };
}

export const tourSelector = (anchor: string) => `[data-tour="${anchor}"]`;

/**
 * The six Review steps, top down, for its layout: scores, then the highlighted
 * client message, the one-line legend beside its heading, the first Confirmed
 * row (naming its real sentence), the questions, then the Client reply tab
 * (inviting the sample reply on the example).
 */
export function tourSteps({ isExample, confirmedSentenceId }: { isExample: boolean; confirmedSentenceId?: string }): TourStep[] {
  const chip = confirmedSentenceId ?? "S2";
  return [
    {
      anchor: "scores",
      title: "Addressed and Settled",
      description: "Addressed = decisions the client mentioned. Settled = decisions clear enough to build. The pills count each status.",
    },
    {
      anchor: "source",
      title: "The client’s message",
      description: "The client’s words are highlighted by status. Click any item to see its exact words light up; click highlighted words to jump to their item.",
    },
    {
      anchor: "legend",
      title: "What the highlights mean",
      description:
        "Green underline = Confirmed, said clearly. Amber wavy = Unclear, vague or hedged. Rose dashed = Out of scope, ruled out. Missing = needed but never mentioned, listed under the message.",
    },
    {
      anchor: "confirmed-row",
      title: "Exact words",
      description: `Each row quotes the client’s exact words and names its sentence. Click ${chip} and those words light up in the message.`,
    },
    {
      anchor: "questions",
      title: "Client questions",
      description: "A question for each gap, beside the items. Tick the ones you want, then press Copy client message.",
    },
    {
      anchor: "tab-reply",
      title: "Next: the Client reply tab",
      description: `When the client answers, open this tab and paste the reply. BriefReady proposes updates; nothing changes until you accept.${
        isExample ? " Try the sample reply there." : ""
      }`,
    },
  ];
}

/**
 * Steps whose anchor isn't on the page (e.g. no Confirmed items) are skipped
 * silently, unless they float; a floating step loses its anchor instead.
 */
export function presentSteps(steps: readonly TourStep[], has: (selector: string) => boolean): TourStep[] {
  return steps.flatMap((s) => (has(tourSelector(s.anchor)) ? [s] : s.floating ? [{ ...s, anchor: "" }] : []));
}

/** Space between the sticky step bar and a highlighted element's top edge. */
export const TOUR_BAR_GAP = 8;

export interface TourScrollInput {
  /** Element's top and height, in viewport pixels (getBoundingClientRect). */
  top: number;
  height: number;
  viewportHeight: number;
  scrollY: number;
  /** Height of the step bar while it is sticky at the top; 0 when it scrolls with the page (phones). */
  barHeight: number;
}

/**
 * Where to scroll before highlighting a tour step, or null to stay put.
 * - Fully visible and clear of the step bar: no scroll.
 * - Taller than the space below the bar, or (partly) under the bar: its top
 *   lands just below the bar (bar height + 8px).
 * - Otherwise off-screen: centred, but never higher than just below the bar.
 */
export function tourScrollTop({ top, height, viewportHeight, scrollY, barHeight }: TourScrollInput): number | null {
  const offset = barHeight + TOUR_BAR_GAP;
  const room = viewportHeight - offset;
  const clear = top >= offset && top + height <= viewportHeight;
  if (clear) return null;
  const targetTop = height > room || top < offset ? offset : Math.max(offset, (viewportHeight - height) / 2);
  const next = Math.max(0, Math.round(scrollY + top - targetTop));
  return next === Math.round(scrollY) ? null : next;
}
