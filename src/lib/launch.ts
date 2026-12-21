/**
 * Launch dates as intervals, so "by the end of January" and "January 28th"
 * are compatible instead of a contradiction. Pure: dates are YYYY-MM-DD, the
 * reference is the analysis date.
 */

import { targetAndLatest, type LaunchKind, type LaunchRange } from "./launch-range";

export { compareLaunch, isWholeMonth, targetAndLatest, type LaunchKind, type LaunchRange } from "./launch-range";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** A month ("January", "Sept.") or "next month", after an optional part ("early", "end of", "first week of"). A literal, so the module has no side effects. */
const MONTH_PHRASE =
  /\b(?:(early|beginning\s+of|start\s+of|mid|middle\s+of|late|end\s+of|first\s+week\s+of|first\s+half\s+of|second\s+half\s+of)[\s-]+)?(?:the\s+)?(?:(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.?(?:\s+(\d{4}))?|(next\s+month))\b/i;

const HARD = /\babsolute(?:ly)?\s+latest\b|\bat\s+the\s+(?:very\s+)?latest\b|\bhard\s+deadline\b/i;
const PREFERENCE = /\bideal(?:ly)?\b|\bprefer(?:ably|red)?\b|\bwould\s+love\b/i;
const DEADLINE = /\bby\b|\bno\s+later\s+than\b|\bbefore\b|\bend\s+of\b/i;

const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const lastDay = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
const isoOf = (d: Date) => iso(d.getFullYear(), d.getMonth(), d.getDate());

/** The days of the month a part names: early 1–10, mid 11–20, late or end 21–last, first week 1–7, halves. */
function daysOf(part: string | undefined, y: number, m: number): [number, number] {
  const last = lastDay(y, m);
  const p = (part ?? "").toLowerCase().replace(/\s+/g, " ");
  if (p === "early" || p === "beginning of" || p === "start of") return [1, 10];
  if (p === "mid" || p === "middle of") return [11, 20];
  if (p === "late" || p === "end of") return [21, last];
  if (p === "first week of") return [1, 7];
  if (p === "first half of") return [1, 15];
  if (p === "second half of") return [16, last];
  return [1, last];
}

/** A month without a year is the next one to come: in a December analysis, "January" is next year. */
function monthYear(token: string | undefined, year: string | undefined, nextMonth: boolean, ref: Date): [number, number] {
  if (nextMonth) {
    const d = new Date(ref.getFullYear(), ref.getMonth() + 1, 1);
    return [d.getFullYear(), d.getMonth()];
  }
  const m = MONTHS.findIndex((name) => name.startsWith(token!.toLowerCase().replace(/\.$/, "").slice(0, 3)));
  if (year) return [Number(year), m];
  return [m < ref.getMonth() ? ref.getFullYear() + 1 : ref.getFullYear(), m];
}

/** An exact date in the words, as YYYY-MM-DD (status.ts passes its chrono parser; this module never imports chrono). */
export type ExactDate = (text: string) => string | null;

/**
 * The launch interval one statement gives, or null for vague wording ("soon",
 * "ASAP"). Deadlines and hard limits run from the analysis date.
 */
export function parseLaunch(text: string, ref: Date, exactDate: ExactDate): LaunchRange | null {
  // A target and a hard limit in one statement: one interval with its target.
  if (HARD.test(text) && PREFERENCE.test(text)) {
    const pieces = text.split(/\bbut\b|;|,/i).filter((p) => p.trim());
    if (pieces.length > 1) {
      const both = targetAndLatest(pieces.map((p) => parseLaunch(p, ref, exactDate)).filter((r) => r !== null));
      if (both) return { earliest: isoOf(ref), latest: both.latest, kind: "hard_limit", target: both.target };
    }
  }
  const kindOf = (fallback: LaunchKind): LaunchKind =>
    HARD.test(text) ? "hard_limit" : PREFERENCE.test(text) ? "preference" : DEADLINE.test(text) ? "deadline" : fallback;
  const fromToday = (latest: string, kind: LaunchKind): LaunchRange =>
    kind === "deadline" || kind === "hard_limit" ? { earliest: isoOf(ref), latest, kind } : { earliest: latest, latest, kind };

  const phrase = text.match(MONTH_PHRASE);
  // "end of January" is a part of a month, even though chrono reads it as the 31st.
  if (phrase && (phrase[1] || !exactDate(text))) {
    const [y, m] = monthYear(phrase[2], phrase[3], Boolean(phrase[4]), ref);
    const [from, to] = daysOf(phrase[1], y, m);
    const kind = kindOf("window");
    if (kind === "deadline" || kind === "hard_limit") return { earliest: isoOf(ref), latest: iso(y, m, to), kind };
    return { earliest: iso(y, m, from), latest: iso(y, m, to), kind: kind === "preference" ? "window" : kind };
  }
  const exact = exactDate(text);
  if (exact) return fromToday(exact, kindOf("point"));
  return null;
}

/** "about", "around", "roughly", "~", "or so", "-ish", and Hindi "lagbhag", "karib". */
const APPROX_WORD = /\b(?:about|around|roughly|approximately|approx\.?|circa|lagbhag|karib|kareeb)\b|~|\bor\s+so\b|\bgive\s+or\s+take\b|-?ish\b/i;

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, "a couple of": 2, couple: 2,
  // Hindi (romanised): "do hafte mein".
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, panch: 5, paanch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10,
};
/** Counts said without a number ("a month", "a couple of weeks"): colloquial, never exact. */
const LOOSE_COUNTS = new Set(["a", "an", "a couple of", "couple"]);

const COUNT = String.raw`(\d{1,3}|a\s+couple\s+of|couple|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty)`;
const APPROX = String.raw`(?:(?:about|around|roughly|approximately|approx\.?|circa)\s+|~\s*)`;
/** "in about 10 days", "within 2 weeks", "after a month", "in 10 days' time", "about 10 days", "around 2 weeks from now". */
const EN_RELATIVE = new RegExp(
  String.raw`(?:\b(in|within|after)\s+${APPROX}?|(?:\b|(?=~))${APPROX})${COUNT}\s*(days?|weeks?|months?)\b(?:['’]?\s*time)?(?:\s+from\s+now)?(?:\s*(?:or\s+so|-?ish))?`,
  "i",
);
/** "10 din mein", "do hafte tak", "lagbhag ek mahine mein". */
const HI_RELATIVE =
  /\b(?:(?:lagbhag|karib|kareeb)\s+)?(\d{1,3}|ek|do|teen|chaa?r|paa?nch|chhe|saat|aath|nau|das)\s+(din|dino|dinon|hafte|hafta|hafton|mahine|mahina|mahino|mahinon)\s+(?:mein|me|main|mai|tak|ke\s+andar)\b/i;
const NEXT_WEEK = /\bnext\s+week\b|\bagle\s+hafte\b/i;

export interface RelativeLaunch {
  /** The day it lands on, counted from the reference date (YYYY-MM-DD). */
  date: string;
  /** The words, as the client wrote them ("in about 10 days"). */
  phrase: string;
  /** "about", "around", "a month", "next week": a day to agree on, not a date to build to. */
  approximate: boolean;
  /** "within 2 weeks": a deadline from today; otherwise the day itself. */
  range: LaunchRange;
}

function addUnit(ref: Date, n: number, unit: string): Date {
  const u = unit.toLowerCase();
  if (u.startsWith("month") || u.startsWith("mahin")) return new Date(ref.getFullYear(), ref.getMonth() + n, ref.getDate());
  const days = u.startsWith("week") || u.startsWith("haft") ? n * 7 : n;
  return new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + days);
}

/**
 * A launch said as a time from now ("in about 10 days", "within 2 weeks",
 * "in a month", "next week", "10 din mein"), counted from the reference date.
 * Null without a number of days, weeks or months ("soon", "ASAP", "in a few weeks").
 */
export function parseRelativeLaunch(text: string, ref: Date): RelativeLaunch | null {
  const en = text.match(EN_RELATIVE);
  const hi = en ? null : text.match(HI_RELATIVE);
  const next = en || hi ? null : text.match(NEXT_WEEK);
  if (!en && !hi && !next) return null;
  const phrase = (en ?? hi ?? next)![0].trim();
  let count: string;
  let unit: string;
  if (en) [count, unit] = [en[2], en[3]];
  else if (hi) [count, unit] = [hi[1], hi[2]];
  else [count, unit] = ["1", "week"];
  const key = count.toLowerCase().replace(/\s+/g, " ");
  const n = /^\d+$/.test(key) ? Number(key) : NUMBER_WORDS[key];
  if (!n) return null;
  const date = isoOf(addUnit(ref, n, unit));
  const within = Boolean(en && en[1]?.toLowerCase() === "within") || Boolean(hi && /\b(?:tak|ke\s+andar)\b/i.test(hi[0]));
  const approximate = APPROX_WORD.test(phrase) || Boolean(next) || (!within && LOOSE_COUNTS.has(key));
  const range: LaunchRange = within ? { earliest: isoOf(ref), latest: date, kind: "deadline" } : { earliest: date, latest: date, kind: "point" };
  return { date, phrase, approximate, range };
}
