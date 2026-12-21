import { EXAMPLE_ID } from "./briefs";
import type { DraftStorage } from "./draft";

/**
 * The example brief's intro banner and the landing page's "Try an example".
 * Pure helpers, so the browser parts stay thin and testable.
 */

export const EXAMPLE_BANNER_TEXT =
  "Example: a bakery owner's WhatsApp message. Their exact words are in 01 / Client's message; every item below cites them.";

const bannerKey = (briefId: string) => `briefready:example-banner-dismissed:${briefId}`;

/** Shown on the example brief only, until dismissed there. Storage errors never break the page. */
export function showExampleBanner(storage: DraftStorage | null, briefId: string | null): boolean {
  if (briefId !== EXAMPLE_ID) return false;
  try {
    return storage?.getItem(bannerKey(briefId)) !== "1";
  } catch {
    return true;
  }
}

/** Remembers the dismissal for this brief. Blocked storage just means it shows again next time. */
export function dismissExampleBanner(storage: DraftStorage | null, briefId: string): void {
  try {
    storage?.setItem(bannerKey(briefId), "1");
  } catch {
    // Private mode or storage off: dismissed for this page view only.
  }
}

/** How long "Opening the example…" shows with the example text visible in the box. */
export const EXAMPLE_OPEN_DELAY_MS = 600;
export const OPENING_EXAMPLE_TEXT = "Opening the example…";

/**
 * "Try an example": the example text goes into the box first (visible), a
 * short "Opening the example…", then the precomputed brief opens. No network
 * call: `analyze` answers the example from the committed fixture.
 */
export function startExample(
  example: string,
  deps: {
    setText: (text: string) => void;
    setOpening: (opening: boolean) => void;
    analyze: (text: string) => Promise<void>;
    wait?: (ms: number) => Promise<void>;
  },
): Promise<void> {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  deps.setText(example);
  deps.setOpening(true);
  return wait(EXAMPLE_OPEN_DELAY_MS)
    .then(() => deps.analyze(example))
    .finally(() => deps.setOpening(false));
}
