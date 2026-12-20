import { buildChecklist, type ChecklistRow, type Ratio } from "./checklist";
import { buildQuestions, type Question } from "./questions";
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
  /** Sentences that produced no verified item and no vague term. */
  notUsed: NotUsedSentence[];
  /** Ranked High → Low. */
  questions: Question[];
}

export interface NotUsedSentence {
  sentenceId: string;
  text: string;
  note: string;
}

export const NOT_USED_NOTE = "No requirement was extracted from this sentence — check it manually";

/** Nothing from the request may silently disappear. */
export function findNotUsed(
  sentences: readonly Sentence[],
  usedSentenceIds: ReadonlySet<string>,
): NotUsedSentence[] {
  return sentences
    .filter((s) => !usedSentenceIds.has(s.id))
    .map((s) => ({ sentenceId: s.id, text: s.text, note: NOT_USED_NOTE }));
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
  const used = new Set([...verified, ...vagueTerms].map((x) => x.sentenceId));
  const notUsed = findNotUsed(sentences, used);
  const questions = buildQuestions(items, rows, notUsed, sentences);
  return { project, items, checklist: rows, coverage, resolution, vagueTerms, notUsed, questions };
}
