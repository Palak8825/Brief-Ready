import type { Brief } from "./brief";
import type { ReviewStatus } from "./review";
import type { Sentence } from "./sentences";
import type { ChatInfo } from "./speakers";

/** project, items, checklist, coverage, resolution and vagueTerms come from Brief. */
export interface AnalyzeResponse extends Brief {
  sentences: Sentence[];
  /** Present only for a two-sided chat: its speakers and which one is the freelancer. */
  chat?: ChatInfo;
  meta: {
    model: string;
    /** Whole analysis, both calls. */
    ms: number;
    /** The review call alone; null when it didn't run. */
    reviewMs: number | null;
    reviewStatus: ReviewStatus;
    /** Transient-error retries (503, 429, timeout). Absent in results saved before retries existed. */
    retries?: number;
    reviewRetries?: number;
    /** Served from the server's result cache: no model call was made. */
    cached?: boolean;
    /** The example's committed result (example-fixture.json): no request was sent at all. */
    precomputed?: boolean;
  };
}

export interface AnalyzeErrorResponse {
  error: string;
}
