import * as chrono from "chrono-node";

/** A date with a certain day (or weekday) and month, as YYYY-MM-DD. Server only (chrono). */
export function parseConcreteDate(text: string, referenceDate: Date): string | null {
  for (const result of chrono.parse(text, referenceDate, { forwardDate: true })) {
    const c = result.start;
    if (!c.isCertain("month") && !c.isCertain("weekday")) continue;
    if (!c.isCertain("day") && !c.isCertain("weekday")) continue;
    const pad = (n: number | null) => String(n ?? 0).padStart(2, "0");
    return `${c.get("year")}-${pad(c.get("month"))}-${pad(c.get("day"))}`;
  }
  return null;
}
