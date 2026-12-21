/**
 * Launch dates as intervals, so "by the end of January" and "January 28th"
 * are compatible instead of a contradiction. Pure: dates are YYYY-MM-DD, the
 * reference is the analysis date.
 */

import { parseConcreteDate } from "./status-date";

/**
 * deadline: "by / no later than / end of X" · window: "in / sometime in X",
 * "mid June" · point: an exact date · preference: "ideally / we'd prefer" ·
 * hard_limit: "absolute latest / at the latest / hard deadline".
 */
export type LaunchKind = "deadline" | "window" | "point" | "preference" | "hard_limit";

export interface LaunchRange {
  earliest: string;
  latest: string;
  kind: LaunchKind;
  /** "Jan 28 is ideal, but Feb 5 is the absolute latest": the target inside the limit. */
  target?: string;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH = `(${MONTHS.join("|")}|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\\.?`;
/** "early", "mid", "end of", "first week of", "second half of", … before a month or "next month". */
const PART = "(early|beginning\\s+of|start\\s+of|mid|middle\\s+of|late|end\\s+of|first\\s+week\\s+of|first\\s+half\\s+of|second\\s+half\\s+of)";
const MONTH_PHRASE = new RegExp(`\\b(?:${PART}[\\s-]+)?(?:the\\s+)?(?:${MONTH}(?:\\s+(\\d{4}))?|(next\\s+month))\\b`, "i");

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

/**
 * The launch interval one statement gives, or null for vague wording ("soon",
 * "ASAP"). Deadlines and hard limits run from the analysis date.
 */
export function parseLaunch(text: string, ref: Date): LaunchRange | null {
  // A target and a hard limit in one statement: one interval with its target.
  if (HARD.test(text) && PREFERENCE.test(text)) {
    const pieces = text.split(/\bbut\b|;|,/i).filter((p) => p.trim());
    if (pieces.length > 1) {
      const both = targetAndLatest(pieces.map((p) => parseLaunch(p, ref)).filter((r) => r !== null));
      if (both) return { earliest: isoOf(ref), latest: both.latest, kind: "hard_limit", target: both.target };
    }
  }
  const kindOf = (fallback: LaunchKind): LaunchKind =>
    HARD.test(text) ? "hard_limit" : PREFERENCE.test(text) ? "preference" : DEADLINE.test(text) ? "deadline" : fallback;
  const fromToday = (latest: string, kind: LaunchKind): LaunchRange =>
    kind === "deadline" || kind === "hard_limit" ? { earliest: isoOf(ref), latest, kind } : { earliest: latest, latest, kind };

  const phrase = text.match(MONTH_PHRASE);
  // "end of January" is a part of a month, even though chrono reads it as the 31st.
  if (phrase && (phrase[1] || !parseConcreteDate(text, ref))) {
    const [y, m] = monthYear(phrase[2], phrase[3], Boolean(phrase[4]), ref);
    const [from, to] = daysOf(phrase[1], y, m);
    const kind = kindOf("window");
    if (kind === "deadline" || kind === "hard_limit") return { earliest: isoOf(ref), latest: iso(y, m, to), kind };
    return { earliest: iso(y, m, from), latest: iso(y, m, to), kind: kind === "preference" ? "window" : kind };
  }
  const exact = parseConcreteDate(text, ref);
  if (exact) return fromToday(exact, kindOf("point"));
  return null;
}

/**
 * How a later launch statement relates to an earlier one: the same interval,
 * inside it (more specific: a refinement), containing it (vaguer: agrees), or
 * a conflict (outside it, or only partly inside).
 */
export function compareLaunch(earlier: LaunchRange, later: LaunchRange): "same" | "inside" | "contains" | "conflict" {
  if (earlier.earliest === later.earliest && earlier.latest === later.latest) return "same";
  // "by 15 January", then "by 1 February": the deadline moved. Never a refinement or an agreement.
  if (isLimit(earlier) && isLimit(later) && earlier.latest !== later.latest) return "conflict";
  if (later.earliest >= earlier.earliest && later.latest <= earlier.latest) return "inside";
  if (earlier.earliest >= later.earliest && earlier.latest <= later.latest) return "contains";
  return "conflict";
}

const isLimit = (r: LaunchRange) => r.kind === "deadline" || r.kind === "hard_limit";

/** "Jan 28 is ideal, but Feb 5 is the absolute latest": a target date inside a hard limit. */
export function targetAndLatest(ranges: readonly LaunchRange[]): { target: string; latest: string } | null {
  const limit = ranges.find((r) => r.kind === "hard_limit" || r.kind === "deadline");
  const target = ranges.find((r) => (r.kind === "preference" || r.kind === "point") && r.earliest === r.latest);
  if (!limit || !target || compareLaunch(limit, target) !== "inside" || target.latest === limit.latest) return null;
  return { target: target.latest, latest: limit.latest };
}

/** "sometime in January", "next month": a window over more than half a month. */
export function isWholeMonth(r: LaunchRange): boolean {
  if (r.kind !== "window") return false;
  const days = (Date.parse(r.latest) - Date.parse(r.earliest)) / 86_400_000 + 1;
  return days > 16;
}
