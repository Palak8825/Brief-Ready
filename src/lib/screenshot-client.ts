import { apiErrorMessage } from "./rate-limit-message";
import { checkScreenshotFile, SCREENSHOT_ERRORS, SCREENSHOT_NOTE, type ScreenshotResponse } from "./screenshot-limits";

/** Client-safe: uploads one screenshot and returns the text for the request box. Never analyses. */

export type ImportOutcome = { ok: true; text: string; note: string } | { ok: false; error: string };

/**
 * Checks type and size first (no upload for a file the server would refuse),
 * then posts it to /api/read-screenshot. Only that route is called: the text
 * goes into the box for the user to check, and Analyze stays their choice.
 */
export async function importScreenshot(file: File, fetcher: typeof fetch = fetch): Promise<ImportOutcome> {
  const problem = checkScreenshotFile(file);
  if (problem) return { ok: false, error: SCREENSHOT_ERRORS[problem] };
  const body = new FormData();
  body.append("image", file);
  let res: Response;
  try {
    res = await fetcher("/api/read-screenshot", { method: "POST", body });
  } catch {
    return { ok: false, error: "Couldn't reach the server. Check your connection and try again." };
  }
  const data: unknown = await res.json().catch(() => null);
  // The server's message, or "Too many requests from this network…" for the rate limit.
  if (!res.ok) return { ok: false, error: apiErrorMessage(data, res.status) };
  const { text, truncated } = data as ScreenshotResponse;
  const note = truncated ? `${SCREENSHOT_NOTE} The chat was longer than the box allows, so it stops at the last message that fits.` : SCREENSHOT_NOTE;
  return { ok: true, text, note };
}
