import { Type, type Schema } from "@google/genai";
import { z } from "zod";
import { callWithRetry, type ModelCall } from "./gemini";
import { MAX_REQUEST_CHARS } from "./limits";
import type { ScreenshotProblem, ScreenshotResponse, ScreenshotType } from "./screenshot-limits";

/**
 * Screenshot import (server only): the model copies the chat text out of the
 * image, nothing else. The text then goes into the request box for the user
 * to check; it is analysed only when they press Analyze, exactly like pasted
 * text, and quotes are verified against that approved text.
 */

export const SCREENSHOT_INSTRUCTION = `You copy text out of a screenshot of a chat or message (WhatsApp, SMS, email, Instagram, notes).
Return ONLY the message text that is visible, in reading order, one message per entry.
- Copy each message exactly as written: same words, spelling, language, emoji and punctuation. Do not translate, correct, summarise, interpret or add anything.
- sender: the sender's name or label if it is visible next to the message (for example "Priya" or "You"); otherwise an empty string.
- Leave out timestamps, read receipts, "typing…", app buttons, menus and the keyboard.
- status "chat" when the image shows messages; "not_chat" when it is a picture with no conversation or message (a photo, a design, a document page with no message); "unreadable" when there is text but it can't be read reliably. For "not_chat" and "unreadable", return no messages.`;

export const geminiScreenshotSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    status: { type: Type.STRING, format: "enum", enum: ["chat", "not_chat", "unreadable"] },
    messages: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          sender: { type: Type.STRING },
          text: { type: Type.STRING },
        },
        required: ["sender", "text"],
      },
    },
  },
  required: ["status", "messages"],
};

const outputSchema = z.object({
  status: z.enum(["chat", "not_chat", "unreadable"]),
  messages: z.array(z.object({ sender: z.string(), text: z.string() })),
});

export const SCREENSHOT_PROMPT = "Copy the chat text from this screenshot.";
/** One call plus one retry (503/429/timeout), like the analysis. */
export const SCREENSHOT_BUDGET_MS = 55_000;

export class ScreenshotError extends Error {
  constructor(readonly problem: ScreenshotProblem) {
    super(`Screenshot: ${problem}`);
    this.name = "ScreenshotError";
  }
}

/** The image's real type from its first bytes: the browser's label is not trusted. */
export function sniffImage(bytes: Uint8Array): ScreenshotType | null {
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  return null;
}

/** "Priya: Hi" lines, cut at a line so the request box limit holds. */
export function toRequestText(messages: readonly { sender: string; text: string }[]): ScreenshotResponse {
  const lines = messages
    .map((m) => ({ sender: m.sender.replace(/\s+/g, " ").trim(), text: m.text.replace(/\s*\n\s*/g, " ").trim() }))
    .filter((m) => m.text)
    .map((m) => (m.sender ? `${m.sender}: ${m.text}` : m.text));
  let text = "";
  for (const line of lines) {
    const next = text ? `${text}\n${line}` : line;
    if (next.length > MAX_REQUEST_CHARS) return { text, truncated: true };
    text = next;
  }
  return { text, truncated: false };
}

/**
 * Reads the chat text. `call` sends SCREENSHOT_PROMPT with the image already
 * attached (see createGeminiImageCall). Invalid output is retried once, then
 * treated as unreadable.
 */
export async function readScreenshot(call: ModelCall): Promise<ScreenshotResponse> {
  const startedAt = performance.now();
  let parsed: z.infer<typeof outputSchema> | null = null;
  for (let tries = 0; tries < 2 && !parsed; tries++) {
    const left = SCREENSHOT_BUDGET_MS - (performance.now() - startedAt);
    const raw = await callWithRetry(call, SCREENSHOT_PROMPT, left);
    try {
      const result = outputSchema.safeParse(JSON.parse(raw));
      if (result.success) parsed = result.data;
    } catch {
      // Not JSON: try once more.
    }
  }
  if (!parsed || parsed.status === "unreadable") throw new ScreenshotError("unreadable");
  if (parsed.status === "not_chat") throw new ScreenshotError("not_chat");
  const result = toRequestText(parsed.messages);
  if (!result.text) throw new ScreenshotError("unreadable");
  return result;
}
