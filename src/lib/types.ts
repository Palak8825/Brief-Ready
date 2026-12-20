import type { Brief } from "./brief";
import type { ReviewStatus } from "./review";
import type { Sentence } from "./sentences";

/** project, items, checklist, coverage, resolution and vagueTerms come from Brief. */
export interface AnalyzeResponse extends Brief {
  sentences: Sentence[];
  meta: {
    model: string;
    /** Whole analysis, both calls. */
    ms: number;
    /** The review call alone; null when it didn't run. */
    reviewMs: number | null;
    reviewStatus: ReviewStatus;
  };
}

export interface AnalyzeErrorResponse {
  error: string;
}
