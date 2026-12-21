import { describe, expect, it } from "vitest";
import { compareLaunch, parseLaunch, targetAndLatest } from "./launch";
import { parseConcreteDate } from "./status";

/** parseLaunch with the chrono date parser status.ts gives it. */
const parseAt = (text: string, ref: Date) => parseLaunch(text, ref, (t) => parseConcreteDate(t, ref));

const DEC = new Date(2026, 11, 20); // analysis date: 20 Dec 2026
const MAR = new Date(2027, 2, 10);

describe("launch dates as intervals", () => {
  it.each([
    ["We'd like to launch by the end of January.", { earliest: "2026-12-20", latest: "2027-01-31", kind: "deadline" }],
    ["by Jan 31", { earliest: "2026-12-20", latest: "2027-01-31", kind: "deadline" }],
    ["no later than mid February", { earliest: "2026-12-20", latest: "2027-02-20", kind: "deadline" }],
    ["sometime in January", { earliest: "2027-01-01", latest: "2027-01-31", kind: "window" }],
    ["in early March", { earliest: "2027-03-01", latest: "2027-03-10", kind: "window" }],
    ["mid-June", { earliest: "2027-06-11", latest: "2027-06-20", kind: "window" }],
    ["late January", { earliest: "2027-01-21", latest: "2027-01-31", kind: "window" }],
    ["the first week of February", { earliest: "2027-02-01", latest: "2027-02-07", kind: "window" }],
    ["second half of April", { earliest: "2027-04-16", latest: "2027-04-30", kind: "window" }],
    ["next month", { earliest: "2027-01-01", latest: "2027-01-31", kind: "window" }],
    ["January 28th should work for launch.", { earliest: "2027-01-28", latest: "2027-01-28", kind: "point" }],
    ["Ideally 28 January", { earliest: "2027-01-28", latest: "2027-01-28", kind: "preference" }],
    ["Feb 5 is the absolute latest", { earliest: "2026-12-20", latest: "2027-02-05", kind: "hard_limit" }],
  ])("%s", (text, range) => {
    expect(parseAt(text, DEC)).toEqual(range);
  });

  it("in a December analysis 'January' is next year; in March, 'January' is the year after", () => {
    expect(parseAt("sometime in January", DEC)?.earliest).toBe("2027-01-01");
    expect(parseAt("sometime in January", MAR)?.earliest).toBe("2028-01-01");
    expect(parseAt("in December", DEC)?.earliest).toBe("2026-12-01");
  });

  it("vague wording has no interval", () => {
    for (const t of ["ASAP", "soon", "as quickly as possible", "when it's ready"]) expect(parseAt(t, DEC), t).toBeNull();
  });

  it("a target and a hard limit in one statement are one interval with its target", () => {
    expect(parseAt("Jan 28 is ideal, but Feb 5 is the absolute latest", DEC)).toEqual({
      earliest: "2026-12-20", latest: "2027-02-05", kind: "hard_limit", target: "2027-01-28",
    });
    const two = ["Jan 28 is ideal", "but Feb 5 is the absolute latest"].map((t) => parseAt(t, DEC)!);
    expect(targetAndLatest(two)).toEqual({ target: "2027-01-28", latest: "2027-02-05" });
  });

  it.each([
    ["by the end of January", "January 28th", "inside"],
    ["sometime in January", "January 28th", "inside"],
    ["by Jan 31", "January 28th", "inside"],
    ["mid June", "June 15", "inside"],
    ["mid June", "June 25", "conflict"],
    ["January 28", "February 15", "conflict"],
    ["by the end of January", "February 10", "conflict"],
    ["January 28", "January 28", "same"],
    ["January 28", "sometime in January", "contains"],
  ])("%s, then %s → %s", (earlier, later, relation) => {
    expect(compareLaunch(parseAt(earlier, DEC)!, parseAt(later, DEC)!)).toBe(relation);
  });
});
