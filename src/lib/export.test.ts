import { describe, expect, it } from "vitest";
import { acceptedReplyCount, BRIEF_COPIED_TOAST, BRIEF_COPY_HINT, briefFileName, briefPrintTitle, briefSourceLine, fileSlug } from "./export";

describe("brief header source line", () => {
  it("names the client replies only once an update from them is accepted", () => {
    expect(briefSourceLine(0)).toBe("From the client’s message");
    expect(briefSourceLine(1)).toBe("From the client’s message and 1 client reply");
    expect(briefSourceLine(2)).toBe("From the client’s message and 2 client replies");
  });

  it("counts replies with an accepted update, not proposals; pending, rejected and kept don't count", () => {
    const p = (round: number, state: string) => ({ round, state }) as never;
    expect(acceptedReplyCount({ proposals: [] })).toBe(0);
    expect(acceptedReplyCount({ proposals: [p(1, "pending"), p(1, "rejected"), p(2, "kept_open"), p(2, "confirms")] })).toBe(0);
    expect(acceptedReplyCount({ proposals: [p(1, "accepted"), p(1, "accepted"), p(2, "rejected")] })).toBe(1);
    expect(acceptedReplyCount({ proposals: [p(1, "accepted"), p(2, "accepted")] })).toBe(2);
  });
});

describe("brief export", () => {
  it("the agreed wording", () => {
    expect(BRIEF_COPY_HINT).toBe("Paste into email, Google Docs or Notion.");
    expect(BRIEF_COPIED_TOAST).toBe("Brief copied. Paste it anywhere.");
  });

  it("file names come from the project name", () => {
    expect(briefFileName("Sweet Crumbs Bakery website")).toBe("sweet-crumbs-bakery-website-brief.md");
    expect(briefFileName("Café “Été” — menu & orders!")).toBe("cafe-ete-menu-orders-brief.md");
    expect(briefFileName("   ")).toBe("project-brief.md");
    expect(fileSlug("x".repeat(80))).toHaveLength(60);
    expect(fileSlug(`${"a".repeat(59)} b`)).toBe("a".repeat(59));
  });

  it("the print dialog suggests '<project> brief' as the PDF name", () => {
    expect(briefPrintTitle("Bakery website")).toBe("Bakery website brief");
    expect(briefPrintTitle("")).toBe("Project brief");
  });
});
