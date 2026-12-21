/**
 * The first-visit tour and one-time hints: what they say, where they point,
 * and what is remembered in localStorage. Pure; the driver.js adapter is in
 * components/tour.ts.
 */

type TourStorage = Pick<Storage, "getItem" | "setItem">;

/** "started" or "declined": either way the offer is not shown again. */
export const TOUR_KEY = "briefready:tour";

export const HINT_KEYS = {
  accept: "briefready:hint:accept",
  brief: "briefready:hint:brief",
} as const;
export type Hint = keyof typeof HINT_KEYS;

/** Every hint has a real title: driver.js would otherwise show its placeholder "Popover Title". */
export const HINT_TEXT: Record<Hint, { anchor: string; title: string; text: string }> = {
  accept: { anchor: "accept", title: "Review each update", text: "Accept or reject each update. Your brief changes only when you say so." },
  brief: { anchor: "brief", title: "Your final brief", text: "Your final brief. Copy it or keep editing. Your edits are marked as yours." },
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

/** The toast appears until the visitor starts the tour or says no thanks. */
export function shouldOfferTour(storage: TourStorage | null): boolean {
  return read(storage, TOUR_KEY) === null;
}

export function recordTourChoice(storage: TourStorage | null, choice: "started" | "declined"): void {
  write(storage, TOUR_KEY, choice);
}

/** True the first time only; the hint is then remembered as seen. */
export function takeHint(storage: TourStorage | null, hint: Hint): boolean {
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
}

export const tourSelector = (anchor: string) => `[data-tour="${anchor}"]`;

/**
 * The six Review steps, top down. The card step highlights the whole first
 * Confirmed card (the popover sits beside it, never over the quote) and names
 * its real sentence; the reply step invites the sample on the example.
 */
export function tourSteps({ isExample, confirmedSentenceId }: { isExample: boolean; confirmedSentenceId?: string }): TourStep[] {
  const chip = confirmedSentenceId ?? "S2";
  return [
    {
      anchor: "scores",
      title: "Addressed and Settled",
      description: "Addressed = decisions the client mentioned. Settled = decisions clear enough to build.",
    },
    {
      anchor: "source",
      title: "The client’s message",
      description: "The client’s message, split into sentences S1, S2… Every item points back to one of them.",
    },
    {
      anchor: "confirmed-card",
      title: "Exact words",
      description: `Each item quotes the client’s exact words. Click ${chip} to see where it came from.`,
    },
    {
      anchor: "legend",
      title: "What the statuses mean",
      description:
        "Confirmed = said clearly. Unclear = vague or hedged. Missing = needed but never mentioned. Out of scope = ruled out.",
    },
    {
      anchor: "questions",
      title: "Client questions",
      description: "Questions drafted for every gap. Tick the ones you want, then press Copy client message.",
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

/** The Client reply tab's three steps. The last two float when no reply has been matched yet. */
export function replyTourSteps({ isExample }: { isExample: boolean }): TourStep[] {
  return [
    {
      anchor: "reply-box",
      title: "Paste the reply",
      description: `Paste what the client wrote back, then press Match client reply.${isExample ? " Or try the sample reply." : ""}`,
    },
    {
      anchor: "decide",
      title: "Accept or reject",
      description: "Each proposed update quotes the reply. Accept puts it in the brief; Reject leaves the brief as it is.",
      floating: true,
    },
    {
      anchor: "reply-updates",
      title: "Conflict and Confirms cards",
      description:
        "A conflict card means the reply contradicts something said earlier: choose which one the brief keeps. A Confirms card only agrees with the brief; there is nothing to accept.",
      floating: true,
    },
  ];
}

/** The Brief tab's three steps: what's settled, what's open, how to send it. */
export function briefTourSteps(): TourStep[] {
  return [
    {
      anchor: "brief-deliverables",
      title: "Confirmed deliverables",
      description: "What the client clearly asked for, with sources; tick when delivered.",
    },
    {
      anchor: "brief-tbc",
      title: "To be confirmed",
      description: "Still open; these become your questions.",
    },
    {
      anchor: "brief-send",
      title: "Client message and brief",
      description: "Copy or download and send.",
    },
  ];
}

/** "How it works" runs the tour for the current tab. */
export function tourStepsFor(
  view: "review" | "reply" | "brief",
  review: { isExample: boolean; confirmedSentenceId?: string },
): TourStep[] {
  if (view === "brief") return briefTourSteps();
  if (view === "reply") return replyTourSteps(review);
  return tourSteps(review);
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
