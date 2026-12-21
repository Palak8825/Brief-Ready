import { buildChecklist, type ChecklistRow, type Ratio } from "./checklist";
import { asksYou } from "./clause";
import { buildQuestions, type Question } from "./questions";
import type { ModelOutput, VagueTerm } from "./schema";
import { isFiller } from "./filler";
import { isFreelancerLine, type Sentence } from "./sentences";
import { isBareAnswer, precedingQuestion } from "./speakers";
import { assignStatuses, type BriefItem, type BriefNote, type ProjectOverview, type StatusResult } from "./status";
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
  /** Context the client gave that is no deliverable ("Total page count approximate ('around 5')"). Absent when empty. */
  notes?: BriefNote[];
}

export interface NotUsedSentence {
  sentenceId: string;
  text: string;
  note: string;
  /** "Share some sample designs": asked of you, not of the site. Listed under "Client asked you to". */
  askedYou?: boolean;
}

export const NOT_USED_NOTE = "No requirement was extracted from this sentence — check it manually";
export const ASKED_YOU_NOTE = "The client asked you to do this; it is not a requirement for the site";

/**
 * Nothing from the request may silently disappear, except conversational
 * filler ("Hi!", "Thanks so much"), which carries no requirement. In a chat,
 * the freelancer's own lines are context, never listed; nor is a bare answer
 * ("Both.") to their question when the rest of that message was used.
 */
export function findNotUsed(
  sentences: readonly Sentence[],
  usedSentenceIds: ReadonlySet<string>,
): NotUsedSentence[] {
  const answerCovered = (s: Sentence) =>
    isBareAnswer(s.text) &&
    precedingQuestion(s, sentences) !== null &&
    sentences.some((o) => o.message === s.message && o.id !== s.id && usedSentenceIds.has(o.id));
  return sentences
    .filter((s) => !usedSentenceIds.has(s.id) && !isFiller(s.text) && !isFreelancerLine(s) && !answerCovered(s))
    .map((s) => (asksYou(s.text) ? { sentenceId: s.id, text: s.text, note: ASKED_YOU_NOTE, askedYou: true } : { sentenceId: s.id, text: s.text, note: NOT_USED_NOTE }));
}

/** Keep only vague terms that really occur (case-insensitively) in the cited sentence, never in the freelancer's lines. */
export function verifyVagueTerms(terms: readonly VagueTerm[], sentences: readonly Sentence[]): VagueTerm[] {
  return terms.filter((t) => {
    const sentence = sentences.find((s) => s.id === t.sentenceId);
    if (!sentence || isFreelancerLine(sentence)) return false;
    const term = normalise(t.term).text.trim().toLowerCase();
    return term.length > 0 && normalise(sentence.text).text.toLowerCase().includes(term);
  });
}

/** Step 1: verify quotes and assign statuses. The AI review runs between this and finishBrief. */
export interface Assessed extends StatusResult {
  vagueTerms: VagueTerm[];
  usedSentenceIds: Set<string>;
}

export function assessItems(
  request: string,
  sentences: readonly Sentence[],
  output: ModelOutput,
  referenceDate: Date,
): Assessed {
  const { verified, rejected } = verifyCandidates(output.candidates, sentences, request);
  const vagueTerms = verifyVagueTerms(output.vagueTerms, sentences);
  const { project, items, notes } = assignStatuses({ request, sentences, verified, rejected, vagueTerms, referenceDate });
  const usedSentenceIds = new Set([...verified, ...vagueTerms].map((x) => x.sentenceId));
  return { project, items, notes, vagueTerms, usedSentenceIds };
}

/** Step 2: checklist, not-used sentences and questions from the (possibly reviewed) items. */
export function finishBrief(assessed: Assessed, sentences: readonly Sentence[]): Brief {
  const { project, items, vagueTerms, notes } = assessed;
  const { rows, coverage, resolution } = buildChecklist(items);
  const notUsed = findNotUsed(sentences, assessed.usedSentenceIds);
  const questions = buildQuestions(items, rows, sentences);
  return { project, items, checklist: rows, coverage, resolution, vagueTerms, notUsed, questions, ...(notes?.length ? { notes } : {}) };
}

/** Both steps, without a review. */
export function buildBrief(
  request: string,
  sentences: readonly Sentence[],
  output: ModelOutput,
  referenceDate: Date,
): Brief {
  return finishBrief(assessItems(request, sentences, output, referenceDate), sentences);
}
