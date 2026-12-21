import { describe, expect, it } from "vitest";
import { findNotUsed } from "./brief";
import { EXAMPLE_REQUEST, SAMPLE_REPLY } from "./example";
import { splitSentences } from "./sentences";
import { confirmQuestion, detectChat, isBareAnswer, parsePrefix, precedingQuestion, splitRequest } from "./speakers";

/** Every sentence's offsets point at its own text in the request. */
function expectOffsets(text: string) {
  for (const s of splitRequest(text).sentences) expect(text.slice(s.start, s.end)).toBe(s.text);
}

describe("parsePrefix", () => {
  it("reads \"Name:\", a WhatsApp timestamp before it, and where the message starts", () => {
    expect(parsePrefix("Priya: Hi there")).toEqual({ name: "Priya", contentAt: 7 });
    expect(parsePrefix("Mr. Shah: Hello")).toMatchObject({ name: "Mr. Shah" });
    expect(parsePrefix("[21/12/26, 10:31 AM] Priya: Hi")).toEqual({ name: "Priya", contentAt: 28 });
    expect(parsePrefix("[10:31 am, 21/12/2026] Neha Kapoor: Hi")).toMatchObject({ name: "Neha Kapoor" });
    expect(parsePrefix("21/12/26, 10:31 am - Priya: Hi")).toMatchObject({ name: "Priya" });
    expect(parsePrefix("21/12/2026, 22:31 - +91 98765 43210: Hi")).toMatchObject({ name: "+91 98765 43210" });
  });

  it("a colon that isn't a name prefix is ignored", () => {
    expect(parsePrefix("See https://example.com for ideas").name).toBeNull();
    expect(parsePrefix("We open at 10:30 daily").name).toBeNull();
    expect(parsePrefix("The pages we want are: home, menu").name).toBeNull();
  });
});

describe("detectChat (chat mode)", () => {
  it("\"Pages: home, menu\" alone is not a chat; nor are labels that appear once each", () => {
    expect(detectChat("Pages: home, menu")).toBeNull();
    expect(detectChat("Pages: home, menu\nPayment: UPI\nLaunch: March")).toBeNull();
  });

  it("two names, each at least twice: a chat, with no freelancer until one is picked", () => {
    const text = "Neha: We need a store.\nRahul: Pickup or delivery?\nNeha: Both.\nRahul: Noted.";
    expect(detectChat(text)).toEqual({ names: ["Neha", "Rahul"], you: null, auto: false });
  });

  it("one of the two names only once, and no You/Me: not a chat", () => {
    expect(detectChat("Neha: We need a store.\nRahul: Pickup or delivery?\nNeha: Both.")).toBeNull();
  });

  it("\"You\" or \"Me\" anywhere makes it a chat, with that speaker as the freelancer", () => {
    expect(detectChat("Neha: We need a store.\nYou: Pickup or delivery?")).toEqual({ names: ["Neha", "You"], you: "You", auto: true });
    expect(detectChat("me: Pickup or delivery?\nNeha: Both")).toMatchObject({ you: "me", auto: true });
  });

  it("the picked name (any case) becomes the freelancer; a name not in the chat is ignored", () => {
    const text = "Neha: We need a store.\nRahul: Pickup or delivery?\nNeha: Both.\nRahul: Noted.";
    expect(detectChat(text, "rahul")).toEqual({ names: ["Neha", "Rahul"], you: "Rahul", auto: false });
    expect(detectChat(text, "Priya")?.you).toBeNull();
    // With "You" in the chat the choice isn't needed, and isn't used.
    expect(detectChat("Neha: a\nYou: b", "Neha")?.you).toBe("You");
  });

  it("a timestamped WhatsApp export is a chat", () => {
    const text = [
      "[21/12/26, 10:31:05 AM] Priya: Hi! We need a website for our bakery.",
      "[21/12/26, 10:32:40 AM] Amit: Sure. Do you need online ordering?",
      "[21/12/26, 10:35:12 AM] Priya: Yes, for pickup.",
      "[21/12/26, 10:36:00 AM] Amit: Great.",
    ].join("\n");
    expect(detectChat(text)).toEqual({ names: ["Priya", "Amit"], you: null, auto: false });
    const android = "21/12/26, 10:31 am - Priya: Hi\n21/12/26, 10:32 am - You: Hello\n";
    expect(detectChat(android)).toMatchObject({ you: "You", auto: true });
  });
});

describe("splitRequest", () => {
  it("anything that isn't a chat is split exactly as before, with no speaker fields", () => {
    for (const text of [EXAMPLE_REQUEST, SAMPLE_REPLY, "Pages: home, menu. We need it ASAP!", "Hi!\nWe need a site.\n\nThanks"]) {
      expect(splitRequest(text)).toEqual({ sentences: splitSentences(text), chat: null });
    }
  });

  it("strips the name from every sentence of a message, keeps offsets exact, and numbers messages", () => {
    const text = "Priya: Hi. We need a site!\nYou: Pickup or delivery?\nPriya: Both.";
    const { sentences } = splitRequest(text);
    expect(sentences.map((s) => [s.id, s.text, s.speaker, s.message])).toEqual([
      ["S1", "Hi.", "client", 0],
      ["S2", "We need a site!", "client", 0],
      ["S3", "Pickup or delivery?", "freelancer", 1],
      ["S4", "Both.", "client", 2],
    ]);
    expectOffsets(text);
  });

  it("timestamped lines: the timestamp and name are left out, offsets still exact", () => {
    const text = "[21/12/26, 10:31 AM] Priya: Hi. We need a site.\n[21/12/26, 10:32 AM] You: Which pages?";
    expect(splitRequest(text).sentences.map((s) => [s.text, s.speaker])).toEqual([
      ["Hi.", "client"],
      ["We need a site.", "client"],
      ["Which pages?", "freelancer"],
    ]);
    expectOffsets(text);
  });

  it("an unprefixed line continues the message above it; after a blank line it is unknown (read as the client's)", () => {
    const text = "You: Which pages?\nPriya: Home and menu.\nAlso a gallery.\n\nSent from my phone\nYou: Noted?";
    const s = splitRequest(text).sentences;
    expect(s.map((x) => [x.text, x.speaker, x.message])).toEqual([
      ["Which pages?", "freelancer", 0],
      ["Home and menu.", "client", 1],
      ["Also a gallery.", "client", 1],
      ["Sent from my phone", "unknown", 2],
      ["Noted?", "freelancer", 3],
    ]);
    expectOffsets(text);
  });

  it("the picked speaker's lines are the freelancer's", () => {
    const text = "Neha: We need a store.\nRahul: Pickup or delivery?\nNeha: Both.\nRahul: Noted.";
    expect(splitRequest(text).sentences.every((s) => s.speaker === "client")).toBe(true);
    expect(splitRequest(text, "Rahul").sentences.map((s) => s.speaker)).toEqual(["client", "freelancer", "client", "freelancer"]);
  });

  it("WhatsApp quote-marker lines (\"> …\") are not read", () => {
    const text = "You: Do you need delivery?\nPriya:\n> Do you need delivery?\nNo, pickup only.\nYou: Ok?";
    const s = splitRequest(text).sentences;
    expect(s.map((x) => [x.text, x.speaker])).toEqual([
      ["Do you need delivery?", "freelancer"],
      ["No, pickup only.", "client"],
      ["Ok?", "freelancer"],
    ]);
    expectOffsets(text);
  });

  it("a name no longer hides a pleasantry: \"Priya: Thanks!\" is filler again", () => {
    const { sentences } = splitRequest("Priya: Thanks!\nYou: Anything else?\nPriya: Hope you're well.\nYou: Ok?");
    expect(findNotUsed(sentences, new Set()).map((n) => n.text)).toEqual([]);
  });
});

describe("short answers", () => {
  it("isBareAnswer: only an answer word or phrase, case and punctuation ignored", () => {
    for (const t of ["Both", "Both.", "YES!", "no", "Okay 🙂", "sure!!", "Neither.", "none", "either", "The first one", "the second one", "That one."]) {
      expect(isBareAnswer(t), t).toBe(true);
    }
    for (const t of ["Only COD", "WhatsApp", "Yes, for pickup", "Both UPI and cards", "No blog", ""]) {
      expect(isBareAnswer(t), t).toBe(false);
    }
  });

  it("precedingQuestion: the freelancer's last question in the message just before; nothing outside a chat", () => {
    const { sentences } = splitRequest("Priya: Hi.\nYou: Sure! Pickup or delivery?\nPriya: Both\nPriya: Yes");
    const [, , q, both, yes] = sentences;
    expect(precedingQuestion(both, sentences)).toBe(q);
    // The message before "Yes" is the client's own.
    expect(precedingQuestion(yes, sentences)).toBeNull();
    expect(precedingQuestion(splitSentences("Both")[0], splitSentences("Both"))).toBeNull();
  });

  it("confirmQuestion lower-cases only a capitalised first word", () => {
    expect(confirmQuestion("Online payments and COD?")).toBe("Just to confirm: online payments and COD?");
    expect(confirmQuestion("COD or UPI?")).toBe("Just to confirm: COD or UPI?");
  });
});
