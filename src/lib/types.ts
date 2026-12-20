import type { VagueTerm } from "./schema";
import type { Sentence } from "./sentences";
import type { RejectedCandidate, VerifiedCandidate } from "./verifyQuote";

export interface AnalyzeResponse {
  sentences: Sentence[];
  verified: VerifiedCandidate[];
  rejected: RejectedCandidate[];
  vagueTerms: VagueTerm[];
  meta: { model: string; ms: number };
}

export interface AnalyzeErrorResponse {
  error: string;
}
