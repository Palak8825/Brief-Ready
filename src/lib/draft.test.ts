import { describe, expect, it } from "vitest";
import { applyEdit, buildBriefDoc, EMPTY_EDITS } from "./brief-doc";
import { clearDraft, DRAFT_KEY, LEGACY_DRAFT_KEY, loadDraft, saveDraft } from "./draft";
import { EMPTY_REPLIES, type ReplyState } from "./reply";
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
    expect(saveDraft(storage, { request: "We need a site.", analysis: ANALYSIS, edits, replies: EMPTY_REPLIES })).toBe(true);
    expect(DRAFT_KEY).toMatch(/v3$/);
    expect(loadDraft(storage)).toEqual({ version: 3, request: "We need a site.", analysis: ANALYSIS, edits, replies: EMPTY_REPLIES });
  });

  it("restores a request with no analysis yet", () => {
    const storage = memoryStorage();
    saveDraft(storage, { request: "half typed", analysis: null, edits: EMPTY_EDITS, replies: EMPTY_REPLIES });
    expect(loadDraft(storage)).toMatchObject({ request: "half typed", analysis: null });
  });

  it("ignores missing, corrupt and other-version drafts", () => {
    const storage = memoryStorage();
    expect(loadDraft(storage)).toBeNull();
    storage.setItem(DRAFT_KEY, "{not json");
    expect(loadDraft(storage)).toBeNull();
    storage.setItem(DRAFT_KEY, JSON.stringify({ version: 1, request: "x" }));
    expect(loadDraft(storage)).toBeNull();
    storage.setItem(DRAFT_KEY, JSON.stringify({ version: 4, request: "x" }));
    expect(loadDraft(storage)).toBeNull();
    storage.setItem(DRAFT_KEY, JSON.stringify({ version: 2, request: "x" }));
    expect(loadDraft(storage)).toBeNull();
  });

  it("drops a malformed analysis but keeps the request", () => {
    const storage = memoryStorage();
    storage.setItem(DRAFT_KEY, JSON.stringify({ version: 3, request: "x", analysis: { items: "nope" }, edits: {}, replies: {} }));
    expect(loadDraft(storage)).toEqual({ version: 3, request: "x", analysis: null, edits: EMPTY_EDITS, replies: EMPTY_REPLIES });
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
    expect(saveDraft(broken, { request: "x", analysis: null, edits: EMPTY_EDITS, replies: EMPTY_REPLIES })).toBe(false);
    expect(() => clearDraft(broken)).not.toThrow();
    expect(saveDraft(null, { request: "x", analysis: null, edits: EMPTY_EDITS, replies: EMPTY_REPLIES })).toBe(false);
  });

  it("clearDraft removes it", () => {
    const storage = memoryStorage();
    saveDraft(storage, { request: "x", analysis: null, edits: EMPTY_EDITS, replies: EMPTY_REPLIES });
    clearDraft(storage);
    expect(loadDraft(storage)).toBeNull();
  });
});

describe("draft v3: client replies and migration from v2", () => {
  const REPLIES: ReplyState = {
    texts: ["15 January works."],
    sentences: [{ id: "R1", text: "15 January works.", start: 2, end: 19 }],
    proposals: [],
    last: { round: 1, unanswered: [], unverified: [], unused: [] },
    logLength: 17,
    nextProposal: 1,
  };

  it("round-trips matched replies", () => {
    const storage = memoryStorage();
    saveDraft(storage, { request: "We need a site.", analysis: ANALYSIS, edits: EMPTY_EDITS, replies: REPLIES });
    expect(loadDraft(storage)?.replies).toEqual(REPLIES);
  });

  it("loads a saved v2 draft (request, analysis and edits) with no replies", () => {
    const storage = memoryStorage();
    const edits = applyEdit(EMPTY_EDITS, buildBriefDoc(ANALYSIS, EMPTY_EDITS), { type: "addLine", text: "Logo" });
    storage.setItem(LEGACY_DRAFT_KEY, JSON.stringify({ version: 2, request: "old", analysis: ANALYSIS, edits }));
    expect(loadDraft(storage)).toEqual({ version: 3, request: "old", analysis: ANALYSIS, edits, replies: EMPTY_REPLIES });
  });

  it("moves to the v3 key on the next save, and the v3 draft wins over a stale v2 one", () => {
    const storage = memoryStorage();
    storage.setItem(LEGACY_DRAFT_KEY, JSON.stringify({ version: 2, request: "old", analysis: null, edits: EMPTY_EDITS }));
    saveDraft(storage, { request: "new", analysis: null, edits: EMPTY_EDITS, replies: EMPTY_REPLIES });
    expect(storage.getItem(LEGACY_DRAFT_KEY)).toBeNull();
    expect(loadDraft(storage)?.request).toBe("new");
  });

  it("drops malformed replies but keeps the analysis", () => {
    const storage = memoryStorage();
    storage.setItem(DRAFT_KEY, JSON.stringify({ version: 3, request: "x", analysis: ANALYSIS, edits: EMPTY_EDITS, replies: { texts: "no" } }));
    expect(loadDraft(storage)).toMatchObject({ analysis: ANALYSIS, replies: EMPTY_REPLIES });
  });

  it("clearDraft (New request) removes both versions", () => {
    const storage = memoryStorage();
    storage.setItem(LEGACY_DRAFT_KEY, JSON.stringify({ version: 2, request: "old", analysis: null, edits: EMPTY_EDITS }));
    saveDraft(storage, { request: "x", analysis: ANALYSIS, edits: EMPTY_EDITS, replies: REPLIES });
    storage.setItem(LEGACY_DRAFT_KEY, JSON.stringify({ version: 2, request: "old", analysis: null, edits: EMPTY_EDITS }));
    clearDraft(storage);
    expect(loadDraft(storage)).toBeNull();
  });
});
