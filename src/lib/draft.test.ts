import { describe, expect, it } from "vitest";
import { applyEdit, buildBriefDoc, EMPTY_EDITS } from "./brief-doc";
import { clearDraft, DRAFT_KEY, loadDraft, saveDraft } from "./draft";
import type { AnalyzeResponse } from "./types";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const ANALYSIS = {
  sentences: [],
  project: [],
  items: [],
  checklist: [],
  coverage: { num: 0, den: 6 },
  resolution: { num: 0, den: 6 },
  vagueTerms: [],
  notUsed: [],
  questions: [],
  meta: { model: "m", ms: 1, reviewMs: null, reviewStatus: "disabled" },
} satisfies AnalyzeResponse;

describe("draft autosave", () => {
  it("round-trips request, analysis and edits under a versioned key", () => {
    const storage = memoryStorage();
    const edits = applyEdit(EMPTY_EDITS, buildBriefDoc(ANALYSIS, EMPTY_EDITS), { type: "addLine", text: "Logo" });
    expect(saveDraft(storage, { request: "We need a site.", analysis: ANALYSIS, edits })).toBe(true);
    expect(DRAFT_KEY).toMatch(/v2$/);
    expect(loadDraft(storage)).toEqual({ version: 2, request: "We need a site.", analysis: ANALYSIS, edits });
  });

  it("restores a request with no analysis yet", () => {
    const storage = memoryStorage();
    saveDraft(storage, { request: "half typed", analysis: null, edits: EMPTY_EDITS });
    expect(loadDraft(storage)).toMatchObject({ request: "half typed", analysis: null });
  });

  it("ignores missing, corrupt and other-version drafts", () => {
    const storage = memoryStorage();
    expect(loadDraft(storage)).toBeNull();
    storage.setItem(DRAFT_KEY, "{not json");
    expect(loadDraft(storage)).toBeNull();
    storage.setItem(DRAFT_KEY, JSON.stringify({ version: 1, request: "x" }));
    expect(loadDraft(storage)).toBeNull();
    storage.setItem(DRAFT_KEY, JSON.stringify({ version: 3, request: "x" }));
    expect(loadDraft(storage)).toBeNull();
  });

  it("drops a malformed analysis but keeps the request", () => {
    const storage = memoryStorage();
    storage.setItem(DRAFT_KEY, JSON.stringify({ version: 2, request: "x", analysis: { items: "nope" }, edits: {} }));
    expect(loadDraft(storage)).toEqual({ version: 2, request: "x", analysis: null, edits: EMPTY_EDITS });
  });

  it("never throws when storage fails or is missing", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(loadDraft(broken)).toBeNull();
    expect(saveDraft(broken, { request: "x", analysis: null, edits: EMPTY_EDITS })).toBe(false);
    expect(() => clearDraft(broken)).not.toThrow();
    expect(saveDraft(null, { request: "x", analysis: null, edits: EMPTY_EDITS })).toBe(false);
  });

  it("clearDraft removes it", () => {
    const storage = memoryStorage();
    saveDraft(storage, { request: "x", analysis: null, edits: EMPTY_EDITS });
    clearDraft(storage);
    expect(loadDraft(storage)).toBeNull();
  });
});
