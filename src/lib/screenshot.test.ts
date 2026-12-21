import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModelCallError, retryTiming } from "./gemini";
import { MAX_REQUEST_CHARS } from "./limits";
import { readScreenshot, SCREENSHOT_INSTRUCTION, ScreenshotError, sniffImage, toRequestText } from "./screenshot";
import { importScreenshot } from "./screenshot-client";
import { MAX_SCREENSHOT_BYTES, SCREENSHOT_ERRORS, SCREENSHOT_NOTE } from "./screenshot-limits";

const out = (status: string, messages: { sender: string; text: string }[] = []) => JSON.stringify({ status, messages });

beforeEach(() => {
  vi.spyOn(retryTiming, "sleep").mockResolvedValue();
});
afterEach(() => vi.restoreAllMocks());

describe("screenshot import: reading the chat (mocked model)", () => {
  it("one message per line, prefixed by the sender when visible, in order, words untouched", async () => {
    const call = vi.fn(async () =>
      out("chat", [
        { sender: "Priya", text: "Hi! We need a website for our bakery ASAP." },
        { sender: "", text: "Blog nahi chahiye 🙂" },
        { sender: "Priya", text: "Customers should\norder cakes online" },
      ]),
    );
    expect(await readScreenshot(call)).toEqual({
      text: "Priya: Hi! We need a website for our bakery ASAP.\nBlog nahi chahiye 🙂\nPriya: Customers should order cakes online",
      truncated: false,
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("asks only for the text: no interpretation, translation or summary", () => {
    expect(SCREENSHOT_INSTRUCTION).toMatch(/ONLY the message text/);
    expect(SCREENSHOT_INSTRUCTION).toMatch(/Do not translate, correct, summarise, interpret or add anything/);
  });

  it("not a chat / unreadable / no text → clear errors", async () => {
    await expect(readScreenshot(async () => out("not_chat"))).rejects.toEqual(new ScreenshotError("not_chat"));
    await expect(readScreenshot(async () => out("unreadable"))).rejects.toEqual(new ScreenshotError("unreadable"));
    await expect(readScreenshot(async () => out("chat", [{ sender: "A", text: "  " }]))).rejects.toEqual(new ScreenshotError("unreadable"));
  });

  it("invalid output is retried once, then counts as unreadable", async () => {
    const call = vi.fn(async () => "{nope");
    await expect(readScreenshot(call)).rejects.toEqual(new ScreenshotError("unreadable"));
    expect(call).toHaveBeenCalledTimes(2);
    const second = vi.fn().mockResolvedValueOnce("{nope").mockResolvedValueOnce(out("chat", [{ sender: "", text: "Hello" }]));
    expect((await readScreenshot(second)).text).toBe("Hello");
  });

  it("a busy model (503) or timeout gets one retry, as elsewhere; a second failure is thrown", async () => {
    const busy = vi.fn().mockRejectedValueOnce(new ModelCallError("upstream", 503)).mockResolvedValueOnce(out("chat", [{ sender: "", text: "Hi" }]));
    expect((await readScreenshot(busy)).text).toBe("Hi");
    const down = vi.fn().mockRejectedValue(new ModelCallError("timeout"));
    await expect(readScreenshot(down)).rejects.toBeInstanceOf(ModelCallError);
    expect(down).toHaveBeenCalledTimes(2);
  });

  it("a chat longer than the request box is cut at the last whole message, and says so", () => {
    const long = Array.from({ length: 100 }, (_, i) => ({ sender: "C", text: `Message ${i} `.padEnd(60, "x") }));
    const { text, truncated } = toRequestText(long);
    expect(truncated).toBe(true);
    expect(text.length).toBeLessThanOrEqual(MAX_REQUEST_CHARS);
    expect(text.endsWith("x")).toBe(true);
  });

  it("the file type comes from its bytes, not its label", () => {
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("image/png");
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImage(new TextEncoder().encode("GIF89a"))).toBeNull();
  });
});

describe("screenshot import in the browser: fills the box, never analyses", () => {
  const png = (size = 10) => new File([new Uint8Array(size)], "chat.png", { type: "image/png" });

  it("returns the text and the check-it note; only /api/read-screenshot is called (nothing auto-runs)", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ text: "Priya: Hi", truncated: false }));
    expect(await importScreenshot(png(), fetcher)).toEqual({ ok: true, text: "Priya: Hi", note: SCREENSHOT_NOTE });
    expect(SCREENSHOT_NOTE).toBe("Text read from your screenshot. Check it before analysing.");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe("/api/read-screenshot");
    expect(fetcher.mock.calls.flat().some((a) => String(a).includes("/api/analyze"))).toBe(false);
  });

  it("too large or not PNG/JPG: refused before any upload", async () => {
    const fetcher = vi.fn();
    expect(await importScreenshot(png(MAX_SCREENSHOT_BYTES + 1), fetcher)).toEqual({ ok: false, error: SCREENSHOT_ERRORS.too_large });
    expect(await importScreenshot(new File(["x"], "a.gif", { type: "image/gif" }), fetcher)).toEqual({ ok: false, error: SCREENSHOT_ERRORS.wrong_type });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("the server's message is shown as it is (not a chat, quota…); a network failure gets its own message", async () => {
    const notChat = vi.fn(async () => Response.json({ error: SCREENSHOT_ERRORS.not_chat }, { status: 422 }));
    expect(await importScreenshot(png(), notChat)).toEqual({ ok: false, error: SCREENSHOT_ERRORS.not_chat });
    const offline = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await importScreenshot(png(), offline)).toMatchObject({ ok: false, error: expect.stringMatching(/connection/) });
  });
});

describe("screenshot import: who said what, and only each bubble's own words", () => {
  type Side = "left" | "right" | "unknown";
  const msg = (text: string, side: Side, sender = "", quoted = "") => ({ sender, side, quoted, text });

  it("with no visible name: right is \"You\", left is \"Client\"; a visible name is kept; no side, no label", () => {
    const { text } = toRequestText([
      msg("We need a bakery site.", "left"),
      msg("Pickup or delivery?", "right"),
      msg("Both, please.", "left", "Priya"),
      msg("Noted.", "right", "Amit"),
      msg("Plain note", "unknown"),
    ]);
    expect(text).toBe("Client: We need a bakery site.\nYou: Pickup or delivery?\nPriya: Both, please.\nAmit: Noted.\nPlain note");
  });

  it("the quoted-reply preview is dropped, even when the model also copied it into the text", () => {
    const { text } = toRequestText([
      msg("Yes, pickup only.", "left", "", "You · Do you need delivery?"),
      msg("You · Do you need delivery?\nNo delivery.", "left", "", "You · Do you need delivery?"),
    ]);
    expect(text).toBe("Client: Yes, pickup only.\nClient: No delivery.");
  });

  it("\"Edited\" labels, read ticks and date chips are dropped; real words stay", () => {
    const { text } = toRequestText([
      msg("Today", "unknown"),
      msg("Yesterday", "unknown"),
      msg("21 December 2026", "unknown"),
      msg("Launch by March. Edited", "left"),
      msg("Got it (edited) ✓✓", "right"),
      msg("The logo needs to be edited today", "left"),
    ]);
    expect(text).toBe("Client: Launch by March.\nYou: Got it\nClient: The logo needs to be edited today");
  });

  it("the model's side and quoted fields reach the request text; older output without them still reads", async () => {
    const call = vi.fn(async () =>
      JSON.stringify({
        status: "chat",
        messages: [
          { sender: "", side: "left", quoted: "", text: "Hi, we need a site." },
          { sender: "", side: "right", quoted: "", text: "Which pages?" },
          { sender: "Priya", text: "Home and menu" },
          { sender: "", side: "sideways", quoted: 3, text: "Odd fields read as unknown" },
        ],
      }),
    );
    expect(await readScreenshot(call)).toEqual({
      text: "Client: Hi, we need a site.\nYou: Which pages?\nPriya: Home and menu\nOdd fields read as unknown",
      truncated: false,
    });
  });

  it("the instruction asks for sides and keeps reply previews, Edited labels and date chips out of the text", () => {
    expect(SCREENSHOT_INSTRUCTION).toMatch(/side: "right"/);
    expect(SCREENSHOT_INSTRUCTION).toMatch(/quoted: .*NEVER into text/);
    expect(SCREENSHOT_INSTRUCTION).toMatch(/"Edited" labels, date chips/);
  });
});
