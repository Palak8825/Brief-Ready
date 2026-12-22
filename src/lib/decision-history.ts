import type { SavedBrief } from "./briefs";
import { decisionName } from "./copy";
import { passagesOf, type Proposal, type ReplyState } from "./reply";

/**
 * Decision history: how the brief got to where it is, read from what is
 * already saved (the brief's timestamps and its reply state). Read-only and
 * derived: nothing here is stored, and nothing in the brief or its exports
 * depends on it. A date is shown only where a timestamp exists; otherwise
 * the list gives order only.
 */

/** What happened to one proposed update, from its ProposalState (and the flags an accept leaves). */
export type HistoryOutcome = "accepted" | "settled_by_you" | "conflict_resolved" | "confirms" | "rejected" | "kept_open" | "pending";

/** Group order within a reply, and each group's heading. */
export const OUTCOME_ORDER: readonly HistoryOutcome[] = ["accepted", "settled_by_you", "conflict_resolved", "confirms", "rejected", "kept_open", "pending"];
export const OUTCOME_TITLE: Record<HistoryOutcome, string> = {
  accepted: "Accepted",
  settled_by_you: "Settled by you",
  conflict_resolved: "Conflicts resolved",
  confirms: "Confirms the brief",
  rejected: "Rejected",
  kept_open: "Kept open",
  pending: "Still pending",
};

export interface HistoryItem {
  proposalId: string;
  /** The decision's name ("Launch date"); for "other", the update's own label. */
  decision: string;
  /** The client's words in the reply, each with its sentence id (R1…). */
  quotes: { sentenceId: string; quote: string }[];
  /** A resolved conflict: which side you kept. */
  side?: "used the reply" | "kept the original";
}

export interface HistoryGroup {
  outcome: HistoryOutcome;
  title: string;
  items: HistoryItem[];
}

export type HistoryEntry =
  | { kind: "analysed"; title: string; at: string }
  | { kind: "copied"; title: string; at: string }
  /** `at`: only the last reply has a timestamp (lastReplyAt). */
  | { kind: "reply"; title: string; round: number; at?: string; groups: HistoryGroup[] };

export interface DecisionHistory {
  entries: HistoryEntry[];
  /** Proposed updates across all replies (the count beside the heading). */
  decisions: number;
  replies: number;
}

export type HistoryBrief = Pick<SavedBrief, "createdAt" | "messageCopiedAt" | "lastReplyAt">;

/**
 * An accept is read through the flags it leaves: "Accept anyway" sets settledByYou,
 * "Use the reply" sets supersedes. Undo clears both and sets pending, so an undone
 * accept reads as pending again.
 */
export function outcomeOf(p: Pick<Proposal, "state" | "settledByYou" | "supersedes">): { outcome: HistoryOutcome; side?: HistoryItem["side"] } {
  switch (p.state) {
    case "accepted":
      if (p.settledByYou) return { outcome: "settled_by_you" };
      if (p.supersedes?.length) return { outcome: "conflict_resolved", side: "used the reply" };
      return { outcome: "accepted" };
    case "kept_original":
      return { outcome: "conflict_resolved", side: "kept the original" };
    case "confirms":
    case "rejected":
    case "kept_open":
    case "pending":
      return { outcome: p.state };
  }
}

/**
 * One quote per reply sentence. Several passages in one sentence ("home", "menu", "contact")
 * become the client's exact words that span them ("home, menu, contact"), cut from the
 * saved sentence by the passages' offsets; never words joined by us.
 */
function quotesOf(p: Proposal, sentences: ReplyState["sentences"]): HistoryItem["quotes"] {
  const bySentence = new Map<string, ReturnType<typeof passagesOf>>();
  for (const x of passagesOf(p)) bySentence.set(x.sentenceId, [...(bySentence.get(x.sentenceId) ?? []), x]);
  return [...bySentence].map(([sentenceId, xs]) => {
    const s = sentences.find((y) => y.id === sentenceId);
    if (xs.length === 1 || !s) return { sentenceId, quote: xs[0].quote };
    const start = Math.min(...xs.map((x) => x.offsets.start));
    const end = Math.max(...xs.map((x) => x.offsets.end));
    const span = s.text.slice(start - s.start, end - s.start);
    // Offsets outside the sentence (should not happen): the first passage's own words.
    return { sentenceId, quote: start >= s.start && end <= s.end && span ? span : xs[0].quote };
  });
}

function groupsOf(proposals: readonly Proposal[], sentences: ReplyState["sentences"]): HistoryGroup[] {
  const by = new Map<HistoryOutcome, HistoryItem[]>();
  for (const p of proposals) {
    const { outcome, side } = outcomeOf(p);
    const item: HistoryItem = {
      proposalId: p.id,
      decision: decisionName(p.decision, p.label),
      quotes: quotesOf(p, sentences),
      ...(side && { side }),
    };
    by.set(outcome, [...(by.get(outcome) ?? []), item]);
  }
  return OUTCOME_ORDER.filter((o) => by.has(o)).map((o) => ({ outcome: o, title: OUTCOME_TITLE[o], items: by.get(o)! }));
}

/**
 * Request analysed, questions copied, then each reply with its proposed updates
 * grouped by outcome. messageCopiedAt is the last copy: when it is later than
 * the last reply, it is listed after that reply; otherwise it follows the analysis.
 */
export function buildDecisionHistory(brief: HistoryBrief, replies: ReplyState): DecisionHistory {
  const rounds = replies.texts.length;
  const replyEntries: HistoryEntry[] = Array.from({ length: rounds }, (_, i) => {
    const round = i + 1;
    const last = round === rounds;
    return {
      kind: "reply",
      title: `Reply ${round} matched`,
      round,
      ...(last && brief.lastReplyAt && { at: brief.lastReplyAt }),
      groups: groupsOf(
        replies.proposals.filter((p) => p.round === round),
        replies.sentences,
      ),
    };
  });
  const analysed: HistoryEntry = { kind: "analysed", title: "Request analysed", at: brief.createdAt };
  const copied: HistoryEntry[] = brief.messageCopiedAt ? [{ kind: "copied", title: "Questions copied for the client", at: brief.messageCopiedAt }] : [];
  const copiedAfterLastReply = Boolean(brief.messageCopiedAt && brief.lastReplyAt && rounds > 0 && brief.messageCopiedAt > brief.lastReplyAt);
  const entries = copiedAfterLastReply ? [analysed, ...replyEntries, ...copied] : [analysed, ...copied, ...replyEntries];
  return { entries, decisions: replies.proposals.length, replies: rounds };
}
