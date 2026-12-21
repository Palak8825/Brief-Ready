/** Screenshot import limits and messages. Shared by the route and the UI: safe to import on the client. */

export const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;
export const SCREENSHOT_TYPES = ["image/png", "image/jpeg"] as const;
export type ScreenshotType = (typeof SCREENSHOT_TYPES)[number];

export const SCREENSHOT_NOTE = "Text read from your screenshot. Check it before analysing.";
export const SCREENSHOT_PRIVACY = "The image is sent to Google Gemini (free tier) to read the text, and is not stored.";

export type ScreenshotProblem = "too_large" | "wrong_type" | "count" | "unreadable" | "not_chat";

export const SCREENSHOT_ERRORS: Record<ScreenshotProblem, string> = {
  too_large: "That image is over 4 MB. Crop it or take a smaller screenshot.",
  wrong_type: "Use a PNG or JPG screenshot.",
  count: "Choose one screenshot.",
  unreadable: "Couldn't read any text in that image. Try a sharper screenshot, or paste the text instead.",
  not_chat: "That doesn't look like a chat or message. Import a screenshot of the client's message, or paste the text.",
};

export interface ScreenshotResponse {
  text: string;
  /** The chat was longer than the request box allows; the text was cut at a line. */
  truncated: boolean;
}

/** The checks the browser can make before uploading; the server repeats them. Null when fine. */
export function checkScreenshotFile(file: { size: number; type: string }): ScreenshotProblem | null {
  if (!(SCREENSHOT_TYPES as readonly string[]).includes(file.type)) return "wrong_type";
  if (file.size > MAX_SCREENSHOT_BYTES) return "too_large";
  return null;
}
