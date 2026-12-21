/**
 * Launch intervals, compared: pure, no date parsing (no chrono), so the client
 * bundle can use it. Parsing lives in launch.ts (server and analysis side).
 */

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
