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
