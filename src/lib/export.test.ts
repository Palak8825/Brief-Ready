import { describe, expect, it } from "vitest";
import { BRIEF_COPIED_TOAST, BRIEF_COPY_HINT, briefFileName, briefPrintTitle, fileSlug } from "./export";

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
