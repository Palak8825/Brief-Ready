"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { proposalCardId } from "@/components/ClientMessage";
import { SourceButton } from "@/components/SourceHighlight";
import { btnMuted, btnPrimary, btnSecondary, monoLabel, Pill, type Tone } from "@/components/ui";
import { decisionName, formatIsoDate, primaryReason, reasonLabel, reasonLabels } from "@/lib/copy";
import {
  findContradictions,
  followUpFor,
  isClearToAccept,
  MAX_REPLY_CHARS,
  MIN_REPLY_CHARS,
  PART_NAMES,
  passagesOf,
  partsOf,
  partSummary,
  type MatchStatus,
  NEW_TARGET,
  type Proposal,
  type ReplyAction,
  type ReplyState,
  type UnverifiedReason,
} from "@/lib/reply";
import type { ReplyTourCommand } from "@/lib/guided-tour";
import type { BriefItem } from "@/lib/status";
import type { AnalyzeResponse } from "@/lib/types";

const STATUS_TONE: Record<MatchStatus, Tone> = { Clear: "confirmed", Partial: "unclear", Ambiguous: "missing" };

const UNVERIFIED_TEXT: Record<UnverifiedReason, string> = {
  unknown_question: "matched to a question that isn’t open",
  sentence_not_found: "cited a reply sentence that doesn’t exist",
  quote_not_in_sentence: "the quoted words aren’t in that sentence of the reply",
};

const DECIDED_TEXT: Record<Exclude<Proposal["state"], "pending">, string> = {
  accepted: "Accepted · applied to the brief",
  rejected: "Rejected · the brief is unchanged",
  kept_open: "Kept open · the question stays open",
  kept_original: "Kept the original · the brief is unchanged",
  confirms: "Confirms existing decision · nothing to change",
};

/** What the decision looks like now, in one line. */
function beforeText(effective: AnalyzeResponse, p: Proposal): string {
  const row = effective.checklist.find((r) => r.decision === p.decision);
  if (!row || row.state === "Missing") return "Missing · never mentioned";
  if (row.state === "Settled") return row.note ? `Settled · ${reasonLabel(row.note)}` : "Settled";
  const codes = row.itemIds.flatMap((id) => effective.items.find((i) => i.id === id)?.reasons ?? []);
  const reason = primaryReason([...codes.filter((c) => !c.startsWith("stated as ")), ...(row.note ? [row.note] : [])]);
  return reason ? `To be confirmed · ${reason}` : "To be confirmed";
}

/** What accepting would do. */
function afterText(effective: AnalyzeResponse, p: Proposal): { headline: string; detail?: string } {
  const missing = (effective.checklist.find((r) => r.decision === p.decision)?.state ?? "Missing") === "Missing";
  const date = p.parsedDate ? ` (${formatIsoDate(p.parsedDate)})` : "";
  if (p.kind === "reopens") {
    const followUp = followUpFor(p);
    return {
      headline: "The decision becomes Unclear (not reversed) · the constraint is recorded",
      ...(followUp && { detail: `Follow-up question: ${followUp}` }),
    };
  }
  if (p.kind === "later") {
    return {
      headline: "No change to version 1 · adds a note: possible later",
      detail: "Never a confirmed deliverable; anything ruled out for version 1 stays ruled out.",
    };
  }
  if (p.status === "Ambiguous") return { headline: "No change · the question stays open" };
  // "28 January" inside "by the end of January": the date becomes more specific.
  if (p.narrows?.length) {
    const earlier = p.narrows.map((id) => effective.items.find((i) => i.id === id)?.sentenceId).filter(Boolean).join(", ");
    if (p.status === "Clear") {
      return { headline: `Settled · ${p.label}`, detail: `The earlier wording (${earlier}) stays as evidence, marked clarified.` };
    }
    const followUp = followUpFor(p);
    return {
      headline: `Still to be confirmed · ${p.label} · ${earlier} stays as it is`,
      ...(followUp && { detail: `Follow-up question: ${followUp}` }),
    };
  }
  // "…contact and a gallery" after "home, menu, contact": the fuller answer replaces the one it repeats.
  if (p.extends?.length) {
    const earlier = p.extends.map((id) => effective.items.find((i) => i.id === id)?.sentenceId).filter(Boolean).join(", ");
    return { headline: `Updated · ${p.label}`, detail: `Replaces the earlier wording (${earlier}), which stays as evidence, marked updated.` };
  }
  if (p.kind === "refines") {
    return {
      headline: `New item${p.status === "Clear" ? "" : ", still to be confirmed"} · ${p.label}`,
      detail: "Added beside the existing item, which stays as it is.",
    };
  }
  const parts = partsOf(p);
  const followUp = followUpFor(p);
  if (parts.length > 0 && p.status === "Partial") {
    return {
      headline: parts.map((o) => `${PART_NAMES[o.part]}: ${o.status === "Clear" ? "settled" : "still to be confirmed"}`).join(" · "),
      ...(followUp && { detail: `Follow-up question: ${followUp}` }),
    };
  }
  if (p.status === "Partial") {
    return {
      headline: `${missing ? "New entry, still to be confirmed" : "Still to be confirmed"} · gains this reply as evidence`,
      ...(followUp && { detail: `Follow-up question: ${followUp}` }),
    };
  }
  if (p.itemStatus === "OutOfScope") return { headline: `${missing ? "New entry: " : ""}Out of scope · ${p.label}` };
  return {
    headline: `${missing ? "New entry: " : "Settled · "}${p.label}${date}`,
    detail: "Listed under Confirmed deliverables, marked as from the client’s reply.",
  };
}

function Evidence({ label, item }: { label: string; item: Pick<BriefItem, "id" | "quote" | "sentenceId" | "offsets" | "label"> }) {
  return (
    <p className="flex flex-wrap items-center gap-x-1 text-[15px] text-ink">
      <span className="mr-1 text-sm text-muted">{label}</span>“{item.quote}”
      <SourceButton
        sourceKey={`evidence:${item.id}`}
        spans={item.offsets ? [item.offsets] : []}
        targets={[item.id]}
        label={item.sentenceId}
        describe={item.label}
      />
    </p>
  );
}

function ProposalCard({
  p,
  effective,
  onAction,
}: {
  p: Proposal;
  effective: AnalyzeResponse;
  onAction: (action: ReplyAction) => void;
}) {
  const topic = decisionName(p.decision, p.label);
  const replyEvidence = { id: `P:${p.id}`, quote: p.quote, sentenceId: p.sentenceId, offsets: p.offsets, label: p.label };

  if (p.state === "confirms") {
    return (
      <li id={proposalCardId(p.id)} tabIndex={-1} className="flex flex-col gap-1 rounded-xl border border-ok-bg bg-white px-5 py-3 text-sm">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs font-medium tracking-wide text-muted">{topic.toUpperCase()} · ALREADY SETTLED</span>
          <Pill tone="confirmed">Confirms existing decision</Pill>
        </span>
        <Evidence label="Reply" item={replyEvidence} />
        {(p.agreesWith ?? []).map((e) => (
          <p key={e.sentenceId + e.quote} className="text-[15px] text-body">
            <span className="text-sm text-muted">Agrees with</span> “{e.quote}”{" "}
            <span className="font-mono text-[13px] text-teal">{e.sentenceId}</span>
          </p>
        ))}
        <p className="text-muted">Information only: the brief already says this, so there is nothing to accept.</p>
      </li>
    );
  }

  if (p.state !== "pending") {
    return (
      // Narrow screens (<640px): label, quote + source and status stack; wider: one row.
      <li
        data-resolved-row
        className="flex flex-col gap-1 rounded-xl border border-line bg-white px-5 py-3 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3"
        id={proposalCardId(p.id)}
        tabIndex={-1}
      >
        <span className="font-mono text-xs font-medium tracking-wide text-muted">{topic.toUpperCase()}</span>
        <span className="min-w-0 break-words text-body sm:flex-1">
          “{p.quote}” <span className="font-mono text-xs text-teal">{p.sentenceId}</span>
        </span>
        <span className="font-medium text-ink">{p.settledByYou ? "Settled by you · applied to the brief" : DECIDED_TEXT[p.state]}</span>
        <button type="button" className={`${btnMuted} min-h-11 self-start sm:self-auto`} aria-label={`Undo: ${p.label}`} onClick={() => onAction({ type: "undo", id: p.id })}>
          Undo
        </button>
      </li>
    );
  }

  const conflicts = findContradictions(p, effective.items);
  const after = afterText(effective, p);
  const reasons = reasonLabels(p.reasons.filter((r) => !r.startsWith("stated as ") && r !== "explicit exclusion"));
  const ask = (verb: string) => `${verb}: ${p.label}`;
  const summary = partSummary(p);

  return (
    <li
      id={proposalCardId(p.id)}
      tabIndex={-1}
      data-tour="proposal-card"
      className={`flex min-w-0 flex-col gap-3 rounded-xl border bg-white px-5 py-4 ${
        conflicts.length ? "border-out-line" : p.status === "Clear" ? "border-line" : "border-unclear-line"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-xs font-medium tracking-wide text-muted">
          {topic.toUpperCase()} · {targetTag(p)}
        </span>
        <Pill tone={STATUS_TONE[p.status]}>{p.status}</Pill>
      </div>
      {p.questionId !== NEW_TARGET && p.kind !== "refines" && !((p.kind === "later" || p.kind === "reopens") && p.questionId.startsWith("D:")) ? (
        p.questionId.startsWith("D:") ? (
          // A decision, not a question the client was asked: "New for the brief: Delivery area".
          <p className="text-[15px] text-body">{p.question.replace(/^Not in the brief yet: /, "New for the brief: ")}</p>
        ) : (
          <p className="text-[15px] text-body">
            <span className="text-sm text-muted">Question </span>
            {p.question}
          </p>
        )
      ) : null}
      {(p.passages?.length ?? 0) > 1 ? (
        passagesOf(p).map((x, i) => (
          <Evidence
            key={`${x.sentenceId}:${x.offsets.start}`}
            label={x.part ? PART_NAMES[x.part] : i === 0 ? "Client’s words" : "Also"}
            item={{ id: `P:${p.id}:${i}`, quote: x.quote, sentenceId: x.sentenceId, offsets: x.offsets, label: p.label }}
          />
        ))
      ) : (
        <Evidence label="Client’s words" item={replyEvidence} />
      )}
      {(p.narrows ?? []).map((id) => {
        const earlier = effective.items.find((i) => i.id === id);
        return earlier ? <Evidence key={id} label="Refines" item={earlier} /> : null;
      })}
      {(p.extends ?? []).map((id) => {
        const earlier = effective.items.find((i) => i.id === id);
        return earlier ? <Evidence key={id} label="Updates" item={earlier} /> : null;
      })}
      <p className="text-[15px] text-ink">
        <span className="text-sm text-muted">Proposed answer (AI summary) </span>
        {p.answer || p.label}
      </p>
      {summary && (
        <p className="text-[15px] text-ink" data-part-summary>
          {summary}
        </p>
      )}
      {(reasons.length > 0 || p.modelStatus !== p.status) && (
        <p className="text-sm text-unclear-fg">
          {[...reasons, ...(p.modelStatus !== p.status ? [`AI said ${p.modelStatus}; the wording checks lowered it`] : [])].join(" · ")}
        </p>
      )}
      {p.aiContradiction && conflicts.length === 0 && p.kind !== "later" && (
        <p className="text-sm text-muted">AI check: this may disagree with something the client said earlier. Compare before accepting.</p>
      )}

      <div className="grid gap-2 rounded-lg bg-field p-3 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-3">
        <span className="font-mono text-xs font-medium tracking-[0.08em] text-muted uppercase">Before</span>
        <span className="text-body">{beforeText(effective, p)}</span>
        <span className="font-mono text-xs font-medium tracking-[0.08em] text-muted uppercase">
          After <span aria-hidden>→</span>
        </span>
        <span className="flex flex-col text-ink">
          <span className="font-medium">{after.headline}</span>
          {after.detail && <span className="text-body">{after.detail}</span>}
        </span>
      </div>

      {p.innerConflict?.length ? (
        <div data-tour="conflict-card" role="group" aria-label={`Reply contradicts itself: ${p.label}`} className="flex flex-col gap-2 rounded-lg border border-out-line bg-out-card p-3">
          <p className="font-semibold text-out-fg">The reply says two different things here. Choose which answer the brief should use.</p>
          {p.innerConflict.map((i) => {
            const x = passagesOf(p)[i];
            return (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={`${btnSecondary} min-h-11`}
                  aria-label={`Use ${x.sentenceId}: ${x.quote}`}
                  onClick={() => onAction({ type: "choose", id: p.id, passage: i })}
                >
                  Use {x.sentenceId}
                </button>
                <span className="text-[15px] text-body">“{x.quote}”</span>
              </div>
            );
          })}
          <div className="pt-1">
            <button type="button" className={`${btnSecondary} min-h-11`} aria-label={ask("Keep question open")} onClick={() => onAction({ type: "keepOpen", id: p.id })}>
              Keep question open
            </button>
          </div>
        </div>
      ) : conflicts.length > 0 ? (
        <div data-tour="conflict-card" role="group" aria-label={`Contradiction: ${p.label}`} className="flex flex-col gap-2 rounded-lg border border-out-line bg-out-card p-3">
          <p className="font-semibold text-out-fg">This contradicts what the client said earlier. Choose which one the brief should use.</p>
          {conflicts.map((c) => (
            <Evidence key={c.id} label="Earlier" item={c} />
          ))}
          <Evidence label="Reply" item={replyEvidence} />
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" className={`${btnSecondary} min-h-11`} aria-label={ask("Use the reply")} onClick={() => onAction({ type: "useReply", id: p.id })}>
              Use the reply
            </button>
            <button type="button" className={`${btnSecondary} min-h-11`} aria-label={ask("Keep the original")} onClick={() => onAction({ type: "keepOriginal", id: p.id })}>
              Keep the original
            </button>
          </div>
        </div>
      ) : p.status === "Ambiguous" ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={`${btnSecondary} min-h-11`} aria-label={ask("Keep question open")} onClick={() => onAction({ type: "keepOpen", id: p.id })}>
            Keep question open
          </button>
          <button type="button" className={`${btnSecondary} min-h-11`} aria-label={ask("Accept anyway")} onClick={() => onAction({ type: "acceptAnyway", id: p.id })}>
            Accept anyway
          </button>
          <span className="text-sm text-muted">An ambiguous answer settles nothing by itself. Ask again, or accept it anyway if you know what the client means.</span>
        </div>
      ) : (
        <div data-tour="decide" className="flex flex-wrap gap-2">
          <button type="button" className={`${btnPrimary} min-h-11`} aria-label={ask("Accept")} data-tour="accept" onClick={() => onAction({ type: "accept", id: p.id })}>
            Accept
          </button>
          <button type="button" className={`${btnSecondary} min-h-11`} aria-label={ask("Reject")} onClick={() => onAction({ type: "reject", id: p.id })}>
            Reject
          </button>
          {p.status === "Partial" && (
            <button type="button" className={`${btnSecondary} min-h-11`} aria-label={ask("Accept anyway")} title="Settle it as the client said it: no follow-up question" onClick={() => onAction({ type: "acceptAnyway", id: p.id })}>
              Accept anyway
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * Paste the client's reply; review each proposed update. Nothing reaches the
 * brief until Accept (or "Use the reply") on that one proposal.
 */
export function ReplyMatcher({
  effective,
  replies,
  focusRequested,
  onFocusHandled,
  onMatch,
  onAction,
  onOpenBrief,
  sampleReply,
  onSampleFilled,
  tourCommand = null,
}: {
  effective: AnalyzeResponse;
  replies: ReplyState;
  /** Set by "Match client reply" on the Brief tab: move to the reply box. */
  focusRequested: boolean;
  onFocusHandled: () => void;
  /** Switches to the Brief tab. */
  onOpenBrief?: () => void;
  /** Only for the example request: fills the box with a sample client reply. */
  sampleReply?: string;
  /** The guided tour: the sample reply is in the box. */
  onSampleFilled?: () => void;
  /** The guided tour's "Fill it for me" / "Match it for me". */
  tourCommand?: ReplyTourCommand | null;
  onMatch: (reply: string) => Promise<void>;
  onAction: (action: ReplyAction) => void;
}) {
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  // A second click before React re-renders the disabled button must not send a second request.
  const matching = useRef(false);
  const length = text.trim().length;
  const canMatch = !loading && length >= MIN_REPLY_CHARS && text.length <= MAX_REPLY_CHARS;
  const pending = replies.proposals.filter((p) => p.state === "pending").length;
  // Every proposal that needed a choice has one ("confirms" needs none).
  const allHandled = replies.proposals.some((p) => p.state !== "confirms") && pending === 0;
  const last = replies.last;
  const lastRound = replies.proposals.filter((p) => p.round === last?.round);
  // Full cards: what still needs a choice (any reply), and this reply's information-only confirmations.
  const waiting = [
    ...lastRound.filter((p) => p.state === "pending" || p.state === "confirms"),
    ...replies.proposals.filter((p) => p.round !== last?.round && p.state === "pending"),
  ];
  // One folded list: everything already accepted, rejected or kept, from every reply.
  // "Accept all clear (N)": Clear answers with no conflict of any kind; the rest need their own decision.
  const clearCount = replies.proposals.filter((p) => isClearToAccept(p, effective.items)).length;
  const reviewed = replies.proposals.filter((p) => !waiting.includes(p) && !(p.state === "confirms" && p.round !== last?.round));
  // Only open client questions, by their text: never a decision id, a dormant decision or the NEW entry.
  const stillOpen = (last?.unanswered ?? [])
    .map((id) => effective.questions.find((q) => q.id === id && !q.answeredIn))
    .filter((q) => q !== undefined);

  useEffect(() => {
    if (!focusRequested) return;
    box.current?.scrollIntoView({ block: "center" });
    box.current?.focus();
    onFocusHandled();
  }, [focusRequested, onFocusHandled]);

  function fillSample() {
    if (!sampleReply) return;
    setText(sampleReply);
    setError(null);
    onSampleFilled?.();
  }

  // The guided tour's buttons do what the visitor would: fill the sample, or match what's in the box.
  // A command from before this box was on screen (an earlier visit to the tab) is not run again.
  const handledCommand = useRef<number | null>(tourCommand?.n ?? null);
  const runTourCommand = useEffectEvent((kind: ReplyTourCommand["kind"]) => {
    if (kind === "fill") fillSample();
    // Matching a sample the tour just filled: the box state may not have re-rendered yet.
    else void match(text.trim() ? text : (sampleReply ?? text));
  });
  useEffect(() => {
    if (!tourCommand || handledCommand.current === tourCommand.n) return;
    handledCommand.current = tourCommand.n;
    runTourCommand(tourCommand.kind);
  }, [tourCommand]);

  async function match(input: string = text) {
    if (matching.current || input.trim().length < MIN_REPLY_CHARS) return;
    matching.current = true;
    setLoading(true);
    setError(null);
    try {
      await onMatch(input);
      setText("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong, try again");
    } finally {
      matching.current = false;
      setLoading(false);
    }
  }

  return (
    <section
      id="client-reply"
      aria-labelledby="reply-heading"
      className="flex scroll-mt-4 flex-col gap-4 rounded-xl border border-line bg-white p-5 md:scroll-mt-32"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
          <h2 id="reply-heading" className={`${monoLabel} text-teal`}>
            Client reply
          </h2>
          <p className="text-sm text-body">
            {replies.texts.length === 0
              ? "Sent your questions? When the client answers, paste the reply here. "
              : "Paste what the client wrote back. BriefReady matches it against the open questions and proposes updates. "}
            Nothing changes in the brief until you accept each one.
          </p>
          {replies.texts.length > 0 && (
            <p className="text-sm text-muted">
              {replies.texts.length === 1 ? "1 reply matched" : `${replies.texts.length} replies matched`}
              {pending > 0 && ` · ${pending} ${pending === 1 ? "update" : "updates"} waiting for you`}
            </p>
          )}
        </div>
      </div>

      <div data-tour="reply-box" className="flex flex-col gap-3">
        <label htmlFor="reply" className="sr-only">
          The client’s reply
        </label>
        <textarea
          id="reply"
          ref={box}
          rows={3}
          className="w-full resize-y rounded-lg border border-line-strong bg-field p-4 text-[16px] leading-relaxed text-ink placeholder:text-missing disabled:opacity-60"
          value={text}
          maxLength={MAX_REPLY_CHARS}
          disabled={loading}
          aria-describedby="reply-count"
          placeholder="Paste the client’s reply here…"
          onChange={(e) => setText(e.target.value)}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="flex flex-wrap gap-2">
            <button type="button" data-tour="match-reply" className={btnPrimary} onClick={() => void match()} disabled={!canMatch}>
              Match client reply <span aria-hidden>→</span>
            </button>
            {sampleReply && (
              <button
                type="button"
                data-tour="sample-reply"
                className={btnSecondary}
                disabled={loading}
                onClick={() => {
                  fillSample();
                  box.current?.focus();
                }}
              >
                Try a sample reply
              </button>
            )}
          </span>
          <p id="reply-count" className="font-mono text-[13px] text-muted">
            {text.length} / {MAX_REPLY_CHARS}
          </p>
        </div>
        {loading && (
          <p role="status" className="flex items-center gap-3 text-body">
            <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-teal" />
            Matching the reply to the open questions…
          </p>
        )}
        {error && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-out-line bg-out-card px-4 py-3 text-out-fg">
            <span>{error}</span>
            <button type="button" className={`${btnSecondary} min-h-11`} onClick={() => void match()} disabled={!canMatch}>
              Retry
            </button>
          </div>
        )}
        <p className="text-sm text-muted">
          The reply is sent to Google Gemini, like the original request. Don’t paste confidential details.
        </p>
      </div>

      {last && (
        <div data-tour="reply-updates" className="flex flex-col gap-4 border-t border-line-soft pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display text-base font-bold text-ink">
              Proposed updates from reply {last.round}
              <span className="font-sans text-sm font-normal text-muted"> · review each one</span>
            </h3>
            {clearCount > 0 && (
              <button
                type="button"
                data-tour="accept-all-clear"
                className={`${btnSecondary} min-h-11`}
                title="Accepts only answers marked Clear. Conflicts, Ambiguous and Partial answers wait for you. Undo works on each one."
                onClick={() => onAction({ type: "acceptClear" })}
              >
                Accept all clear ({clearCount})
              </button>
            )}
          </div>
          {lastRound.length === 0 ? (
            <p className="text-body">No answers to open questions were found in this reply.</p>
          ) : waiting.length === 0 ? null : (
            <ul className="flex flex-col gap-3">
              {waiting.map((p) => (
                <ProposalCard key={p.id} p={p} effective={effective} onAction={onAction} />
              ))}
            </ul>
          )}

          {reviewed.length > 0 && (
            <details className="rounded-lg border border-line px-4 py-1">
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink">
                Reviewed ({reviewed.length})
                <span className="ml-1 font-normal text-muted">· accepted, rejected or kept</span>
              </summary>
              <ul className="flex flex-col gap-2 pb-3">
                {reviewed.map((p) => (
                  <ProposalCard key={p.id} p={p} effective={effective} onAction={onAction} />
                ))}
              </ul>
            </details>
          )}

          {stillOpen.length > 0 && (
            <div className="flex flex-col gap-2">
              <h4 className="text-sm font-semibold text-ink">
                Not answered in this reply ({stillOpen.length}) <span className="font-normal text-muted">· still open</span>
              </h4>
              <ul className="flex flex-col gap-1 rounded-lg border border-dashed border-missing px-4 py-2 text-sm text-body">
                {stillOpen.map((q) => (
                  <li key={q.id}>{q.text}</li>
                ))}
              </ul>
            </div>
          )}

          {(last.askedYou ?? []).length > 0 && (
            <div data-asked-you className="flex flex-col gap-2">
              <h4 className="text-sm font-semibold text-ink">
                Client asked you to ({last.askedYou!.length}) <span className="font-normal text-muted">· for you to do; nothing in the brief changes</span>
              </h4>
              <ul className="flex flex-col gap-1 text-sm text-body">
                {last.askedYou!.map((id) => (
                  <li key={id}>
                    <span className="font-mono text-xs text-teal">{id}</span> “{replies.sentences.find((s) => s.id === id)?.text}”
                  </li>
                ))}
              </ul>
            </div>
          )}

          {(last.unused ?? []).length > 0 && (
            <div className="flex flex-col gap-2">
              <h4 className="text-sm font-semibold text-ink">
                Not matched to an open question ({last.unused.length}){" "}
                <span className="font-normal text-muted">· check these yourself; nothing was changed</span>
              </h4>
              <ul className="flex flex-col gap-1 text-sm text-body">
                {last.unused.map((id) => (
                  <li key={id}>
                    <span className="font-mono text-xs text-teal">{id}</span> “{replies.sentences.find((s) => s.id === id)?.text}”
                  </li>
                ))}
              </ul>
            </div>
          )}

          {last.unverified.length > 0 && (
            <div className="flex flex-col gap-2">
              <h4 className="text-sm font-semibold text-ink">
                Couldn’t verify ({last.unverified.length}) <span className="font-normal text-muted">· not offered</span>
              </h4>
              <ul className="flex flex-col gap-1 text-sm text-body">
                {last.unverified.map((u, i) => (
                  <li key={i}>
                    “{u.quote}” <span className="font-mono text-xs text-muted">{u.sentenceId}</span>
                    <span className="text-muted"> · {UNVERIFIED_TEXT[u.reason]}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

        </div>
      )}
      {allHandled && (
        <p role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-ok-bg bg-ok-bg/40 px-4 py-3 text-body">
          <span>All updates reviewed.</span>
          {onOpenBrief && (
            <button type="button" className={`${btnPrimary} min-h-11`} onClick={onOpenBrief}>
              Open the Brief tab <span aria-hidden>→</span>
            </button>
          )}
        </p>
      )}
      <span className="sr-only" aria-live="polite">
        {pending > 0 ? `${pending} proposed ${pending === 1 ? "update" : "updates"} waiting` : ""}
      </span>
    </section>
  );
}

/** Where an answer landed: its question, a settled decision, a decision not in the brief yet, or something new. */
function targetTag(p: Proposal): string {
  if (p.kind === "later") return "POSSIBLE LATER";
  if (p.kind === "reopens") return "REOPENS A SETTLED DECISION";
  if (p.kind === "refines") return p.narrows?.length ? "REFINES AN EARLIER DATE" : p.extends?.length ? "UPDATES AN EARLIER ITEM" : "REFINES";
  if (p.settled) return "ALREADY SETTLED";
  if (p.questionId === NEW_TARGET) return "ADDED BY THE CLIENT";
  if (p.questionId.startsWith("D:")) return "NOT YET IN BRIEF";
  return p.questionId;
}
