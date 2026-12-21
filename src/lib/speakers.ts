import { splitSentences, type Sentence, type Speaker } from "./sentences";

/**
 * Speaker-aware input. Pure and client-safe.
 *
 * A two-sided chat (pasted WhatsApp text, or a screenshot import) has lines
 * like "Priya: …" or "[21/12/26, 10:31 AM] Priya: …". In chat mode each
 * sentence knows who wrote it, the "Name:" prefix is not part of the sentence
 * text (offsets still point into the original request), and the freelancer's
 * own lines are context only: never evidence, never a requirement.
 *
 * Anything that is not a chat is split exactly as before (splitSentences).
 */

export interface ChatInfo {
  /** Every speaker name, as first written, in order of appearance. */
  names: string[];
  /** The freelancer's name in the chat ("You", or the one picked), or null when not known. */
  you: string | null;
  /** True when "You" or "Me" named the freelancer: no "Which one is you?" choice is needed. */
  auto: boolean;
}

/** Names that always mean the freelancer. */
const SELF_NAMES = new Set(["you", "me"]);

/**
 * A WhatsApp timestamp before the name: "[21/12/26, 10:31 AM] " (iOS, also
 * "[10:31 am, 21/12/2026] ") or "21/12/26, 10:31 am - " (Android export).
 */
const TIMESTAMP =
  /^(?:\[[^\]\n]*?\d{1,2}[:.]\d{2}[^\]\n]*\]\s*|\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4},?\s+\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*[ap]\.?\s?m\.?)?\s+[-–]\s+)/iu;

/** A name: one to three words, or a phone number. Without a timestamp the name must look like one. */
const NAME = /^((?:\+?\d[\d \u00a0-]{6,}\d)|(?:\p{L}[\p{L}\p{M}'’.-]*(?: \p{L}[\p{L}\p{M}'’.-]*){0,2}))[ \t]*:(?=\s|$)/u;
/** After a timestamp anything up to the colon is the name (WhatsApp names can hold digits or emoji). */
const NAME_AFTER_TIMESTAMP = /^([^:\n]{1,40}?)[ \t]*:(?=\s|$)/u;

/** "> quoted text": a WhatsApp quote marker line in pasted text, never the message itself. */
const QUOTE_MARKER = /^\s*>/;

interface Prefix {
  name: string | null;
  /** Where the message text starts, within the line. */
  contentAt: number;
}

/** The speaker prefix of one line: optional timestamp, then "Name:". */
export function parsePrefix(line: string): Prefix {
  const stamp = TIMESTAMP.exec(line);
  const afterStamp = stamp ? stamp[0].length : 0;
  const rest = line.slice(afterStamp);
  const name = (stamp ? NAME_AFTER_TIMESTAMP : NAME).exec(rest);
  if (!name) return { name: null, contentAt: afterStamp };
  let contentAt = afterStamp + name[0].length;
  while (contentAt < line.length && /[ \t]/.test(line[contentAt])) contentAt++;
  return { name: name[1].trim(), contentAt };
}

interface Line {
  start: number;
  text: string;
}

function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (const raw of text.split("\n")) {
    lines.push({ start, text: raw });
    start += raw.length + 1;
  }
  return lines;
}

const key = (name: string) => name.toLocaleLowerCase();

/**
 * Chat mode: at least two different names each start two or more lines, or
 * "You" / "Me" starts one. "Pages: home, menu" on its own is not a chat.
 */
export function detectChat(text: string, you: string | null = null): ChatInfo | null {
  const counts = new Map<string, number>();
  const names: string[] = [];
  for (const line of linesOf(text)) {
    if (QUOTE_MARKER.test(line.text)) continue;
    const { name } = parsePrefix(line.text);
    if (!name) continue;
    const k = key(name);
    if (!counts.has(k)) names.push(name);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const self = names.find((n) => SELF_NAMES.has(key(n)));
  const repeated = [...counts.values()].filter((n) => n >= 2).length;
  if (!self && repeated < 2) return null;
  if (self) return { names, you: self, auto: true };
  const picked = you ? names.find((n) => key(n) === key(you.trim())) ?? null : null;
  return { names, you: picked, auto: false };
}

/**
 * The request's sentences. A chat gets speakers and message numbers, with
 * prefixes and quote-marker lines left out of the sentences; anything else is
 * split exactly as before. `you`: the name the freelancer picked ("Which one
 * is you?"); ignored when "You" or "Me" is in the chat.
 */
export function splitRequest(text: string, you: string | null = null): { sentences: Sentence[]; chat: ChatInfo | null } {
  const chat = detectChat(text, you);
  if (!chat) return { sentences: splitSentences(text), chat: null };

  const sentences: Sentence[] = [];
  let message = -1;
  let speaker: Speaker = "unknown";
  /** The previous line was blank: an unprefixed line after it starts a new message. */
  let afterBlank = true;
  for (const line of linesOf(text)) {
    if (line.text.trim() === "") {
      afterBlank = true;
      continue;
    }
    // A quote marker belongs to the message around it, but is never read.
    if (QUOTE_MARKER.test(line.text)) continue;
    const { name, contentAt } = parsePrefix(line.text);
    if (name) {
      message++;
      speaker = chat.you && key(name) === key(chat.you) ? "freelancer" : "client";
    } else if (afterBlank || message < 0) {
      // A line with no name that doesn't continue a message: unknown, read as the client's.
      message++;
      speaker = "unknown";
    }
    afterBlank = false;
    const offset = line.start + contentAt;
    for (const s of splitSentences(line.text.slice(contentAt))) {
      sentences.push({
        id: `S${sentences.length + 1}`,
        text: s.text,
        start: offset + s.start,
        end: offset + s.end,
        speaker,
        message,
      });
    }
  }
  return { sentences, chat };
}

/** Answer words that mean nothing without the question before them. */
const ANSWER =
  /^(?:yes(?: please)?|yeah|yep|no(?: thanks)?|nope|ok|okay|sure|both|neither|none|either|(?:the )?(?:first|second|third|last|other) one|that one|this one)$/;

/** Only an answer word or phrase ("Both.", "Yes!", "the first one"): case and punctuation ignored. */
export function isBareAnswer(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return ANSWER.test(words);
}

/** Ends in a question mark, ignoring closing quotes, brackets and emoji. */
const isQuestion = (text: string) => /\?[\s"')\]”’»\p{Extended_Pictographic}\u200d\ufe0f]*$/u.test(text);

/**
 * The freelancer question a client sentence answers: the last question in
 * the message right before this sentence's message, when the freelancer wrote
 * that message. Null outside a chat.
 */
export function precedingQuestion(sentence: Sentence, sentences: readonly Sentence[]): Sentence | null {
  if (sentence.message === undefined || sentence.speaker === "freelancer") return null;
  const previous = sentences.filter((s) => s.message === sentence.message! - 1);
  if (previous.length === 0 || previous.some((s) => s.speaker !== "freelancer")) return null;
  return previous.filter((s) => isQuestion(s.text)).at(-1) ?? null;
}

/** The next sentence of the same chat message, if any. */
export function nextInMessage(sentence: Sentence, sentences: readonly Sentence[]): Sentence | null {
  if (sentence.message === undefined) return null;
  const at = sentences.findIndex((s) => s.id === sentence.id);
  const next = at >= 0 ? sentences[at + 1] : undefined;
  return next && next.message === sentence.message ? next : null;
}

/** "Online payments and COD?" → "Just to confirm: online payments and COD?" */
export function confirmQuestion(question: string): string {
  const q = question.trim();
  const lowered = /^\p{Lu}\p{Ll}/u.test(q) ? q[0].toLocaleLowerCase() + q.slice(1) : q;
  return `Just to confirm: ${lowered}`;
}
