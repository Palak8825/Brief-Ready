import type { Brief } from "./brief";
import type { Sentence } from "./sentences";

/** project, items, checklist, coverage, resolution and vagueTerms come from Brief. */
export interface AnalyzeResponse extends Brief {
  sentences: Sentence[];
  meta: { model: string; ms: number };
}

export interface AnalyzeErrorResponse {
  error: string;
}
