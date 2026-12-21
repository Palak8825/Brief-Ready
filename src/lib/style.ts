/**
 * The visual-style question as a short multiple choice, and reading the
 * client's answer to it. Wording only: no AI generation. Pure.
 */

import { DELEGATION, UNKNOWN } from "./clause";

export const STYLE_OPTIONS = ["Clean and minimal", "Warm and friendly", "Bold and colourful"] as const;
export type StyleOption = (typeof STYLE_OPTIONS)[number];

/** Asked when the client never mentioned the look of the site. */
export const VISUAL_STYLE_QUESTION =
  "Which feel suits you best? 1) Clean and minimal 2) Warm and friendly 3) Bold and colourful 4) Not sure: I'll suggest 2–3 options for you to pick from. Any website you like also helps.";

/** The follow-up when the client leaves the style to you ("you decide", "4", "not sure"). */
export const STYLE_OPTIONS_FOLLOW_UP = "I'll send 2–3 style options to choose from.";

/** Each option's own words; "colorful" too. Answering with them is a choice, not a vague word. */
const OPTION_WORDS: readonly RegExp[] = [/\bclean\b|\bminimal(?:ist)?\b/i, /\bwarm\b|\bfriendly\b/i, /\bbold\b|\bcolou?rful\b/i];
const ORDINALS: Record<string, number> = { first: 1, one: 1, second: 2, two: 2, third: 3, three: 3, fourth: 4, four: 4 };

/** "2", "2)", "option 2", "number 3", "#1", "the second one", "option two", "4 please". */
function chosenNumber(text: string): number | null {
  const t = text.trim().replace(/[.!]+$/, "").trim();
  const digit = t.match(/^(?:(?:option|number|no\.?|#)\s*)?([1-4])\s*\)?(?:\s*,?\s*please)?$/i);
  if (digit) return Number(digit[1]);
  const word = t.match(/^(?:(?:i'?d\s+(?:go\s+with|pick|choose|like)|let'?s\s+go\s+with)\s+)?(?:the\s+)?(?:option\s+)?(first|second|third|fourth|one|two|three|four)(?:\s+(?:one|option))?(?:\s*,?\s*please)?$/i);
  return word ? ORDINALS[word[1].toLowerCase()] : null;
}

export type StyleChoice =
  | { kind: "option"; option: StyleOption; byNumber: boolean }
  /** "you decide", "4", "not sure": the client wants options first. */
  | { kind: "delegated"; words: string };

/**
 * What an answer to the style question picks: one option (by number or by its
 * words), or the choice left to you. Null when it names several options or
 * none, so the usual wording checks apply.
 */
export function styleChoice(text: string): StyleChoice | null {
  const n = chosenNumber(text);
  if (n === 4) return { kind: "delegated", words: text.trim().replace(/[.!]+$/, "") };
  if (n) return { kind: "option", option: STYLE_OPTIONS[n - 1], byNumber: true };
  const delegated = text.match(DELEGATION) ?? text.match(UNKNOWN) ?? text.match(/\bnot\s+sure\b/i);
  if (delegated) return { kind: "delegated", words: delegated[0] };
  const named = OPTION_WORDS.flatMap((re, i) => (re.test(text) ? [i] : []));
  return named.length === 1 ? { kind: "option", option: STYLE_OPTIONS[named[0]], byNumber: false } : null;
}

/** True for a word that belongs to one of the options ("clean", "warm", "colourful"). */
export const isOptionWord = (word: string) => OPTION_WORDS.some((re) => re.test(word));
