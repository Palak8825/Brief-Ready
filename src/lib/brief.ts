import { buildChecklist, type ChecklistRow, type Ratio } from "./checklist";
import type { ModelOutput, VagueTerm } from "./schema";
import type { Sentence } from "./sentences";
import { assignStatuses, type BriefItem, type ProjectOverview } from "./status";
import { normalise, verifyCandidates } from "./verifyQuote";

/** Everything code decides from one model output. Pure: no model calls. */
export interface Brief {
  project: ProjectOverview[];
  items: BriefItem[];
  checklist: ChecklistRow[];
  coverage: Ratio;
  resolution: Ratio;
  vagueTerms: VagueTerm[];
}

/** Keep only vague terms that really occur (case-insensitively) in the cited sentence. */
export function verifyVagueTerms(terms: readonly VagueTerm[], sentences: readonly Sentence[]): VagueTerm[] {
  return terms.filter((t) => {
    const sentence = sentences.find((s) => s.id === t.sentenceId);
    if (!sentence) return false;
    const term = normalise(t.term).text.trim().toLowerCase();
    return term.length > 0 && normalise(sentence.text).text.toLowerCase().includes(term);
  });
}

export function buildBrief(
  request: string,
  sentences: readonly Sentence[],
  output: ModelOutput,
  referenceDate: Date,
): Brief {
  const { verified, rejected } = verifyCandidates(output.candidates, sentences, request);
  const vagueTerms = verifyVagueTerms(output.vagueTerms, sentences);
  const { project, items } = assignStatuses({ request, sentences, verified, rejected, vagueTerms, referenceDate });
  const { rows, coverage, resolution } = buildChecklist(items);
  return { project, items, checklist: rows, coverage, resolution, vagueTerms };
}
