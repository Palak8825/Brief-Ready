"use client";

import { useState, type ReactNode } from "react";
import { CopyButton } from "@/components/CopyButton";
import { downloadMarkdown, printBrief } from "@/components/export";
import { AddForm, btnMuted, btnQuiet, btnSecondary, EditableText, monoLabel, Pill, type Tone } from "@/components/ui";
import { clientMessage, type BriefDoc, type BriefEdits, type DocLine, type EditAction } from "@/lib/brief-doc";
import {
  buildBriefDocument,
  decisionDetail,
  documentToMarkdown,
  headerLine,
  lineEvidence,
  NO_VALUE,
  questionTag,
  SCOPE_PARTS,
  SECTION_TITLE,
  sourceText,
  SUMMARY_EDITED,
  type BriefDocument,
  type DecisionRow,
  type DecisionStatus,
  type DocumentLine,
  type DocumentSection,
} from "@/lib/brief-document";
import { BRIEF_COPIED_TOAST, BRIEF_COPY_HINT } from "@/lib/export";
import { formatDay } from "@/lib/briefs";
import type { DecisionHistory, HistoryEntry, HistoryOutcome } from "@/lib/decision-history";
import type { Sentence } from "@/lib/sentences";
import type { AnalyzeResponse } from "@/lib/types";

type Dispatch = (action: EditAction) => void;

/** Every label in one colour scheme: evidence (Settled), your decisions and edits (… by you), still open. */
const TAG_TONE: Record<DecisionStatus | typeof SUMMARY_EDITED, Tone> = {
  Settled: "confirmed",
  "Settled by you": "added",
  "Set by you": "added",
  "Added by you": "added",
  "Edited by you": "added",
  Unclear: "unclear",
  Missing: "missing",
};

function Tag({ label }: { label: keyof typeof TAG_TONE }) {
  return <Pill tone={TAG_TONE[label]}>{label}</Pill>;
}

export interface BriefScreenProps {
  /** The analysis with accepted reply answers applied. */
  result: AnalyzeResponse;
  doc: BriefDoc;
  edits: BriefEdits;
  dispatch: Dispatch;
  /** The stored brief title (renamed here or on My briefs). */
  title: string;
  onRename?: (title: string) => void;
  date: Date;
  /** Matched replies: shown under Original request. */
  replies: { texts: readonly string[]; sentences: readonly Sentence[] };
  /** Proposed updates from client replies still waiting for a decision. */
  pendingReplies?: number;
  /** Opens the Client reply tab with the reply box focused. */
  onMatchReply?: () => void;
  /** The client message was copied. */
  onMessageCopied?: () => void;
  /** How the brief got here (decision-history.ts). Shown after the document; never in Copy, PDF or .md. */
  history?: DecisionHistory;
}

/** The document the screen shows, and every export: one builder. */
export function briefDocumentOf(p: Pick<BriefScreenProps, "result" | "doc" | "edits" | "title" | "date" | "replies">): BriefDocument {
  return buildBriefDocument({ title: p.title, date: p.date, analysis: p.result, doc: p.doc, edits: p.edits, replies: p.replies });
}

function Section({ id, tour, children, aside }: { id: DocumentSection; tour?: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section data-doc-section={id} data-tour={tour} aria-labelledby={`doc-${id}`} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
        <h2 id={`doc-${id}`} className="font-display text-xl font-bold text-ink">
          {SECTION_TITLE[id]}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

const rowClass = "flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-line-soft py-3 last:border-b-0";

function Sources({ sources, replaces }: { sources: readonly string[]; replaces?: readonly string[] }) {
  const text = sourceText(sources, replaces);
  return text ? <span className="font-mono text-[13px] text-teal">({text})</span> : null;
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-1 text-muted">{children}</p>;
}

function DoneBox({ line, dispatch }: { line: DocLine; dispatch: Dispatch }) {
  return (
    <label className="-my-1.5 flex size-11 shrink-0 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        className="size-5 accent-teal"
        aria-label={`Delivered: ${line.text}`}
        checked={line.checked}
        onChange={() => dispatch({ type: "toggleLine", id: line.id })}
      />
      {/* Printed: the box as text, since inputs aren't printed. */}
      <span aria-hidden className="hidden print:inline">
        {line.checked ? "☑" : "☐"}
      </span>
    </label>
  );
}

/** A deliverable or scope line: your text, its label, the client's words and sources. */
function LineRow({ l, dispatch, checkable = false, strike = false }: { l: DocumentLine; dispatch: Dispatch; checkable?: boolean; strike?: boolean }) {
  const { line } = l;
  const evidence = lineEvidence(l);
  return (
    <li className={rowClass}>
      {checkable && <DoneBox line={line} dispatch={dispatch} />}
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <EditableText
            value={line.text}
            label={`Edit: ${line.text}`}
            onSave={(text) => dispatch({ type: "editLine", id: line.id, text })}
            className={`text-[17px] ${line.checked ? "text-muted line-through" : strike ? "text-out-fg line-through decoration-rust" : "text-ink"}`}
          />
          {l.tag && <Tag label={l.tag} />}
        </span>
        {(evidence || line.sources.length > 0) && (
          <p className="text-sm text-muted">
            {evidence} <Sources sources={line.sources} replaces={line.replaces} />
            {line.clarified && <span className="ml-2 font-mono text-xs text-teal">CLARIFIED IN REPLY</span>}
          </p>
        )}
      </div>
      {line.userAdded ? (
        <button type="button" className={btnMuted} aria-label={`Delete: ${line.text}`} onClick={() => dispatch({ type: "deleteLine", id: line.id })}>
          Delete
        </button>
      ) : (
        <button type="button" className={btnMuted} aria-label={`Hide: ${line.text}`} onClick={() => dispatch({ type: "hideLine", id: line.id })}>
          Hide
        </button>
      )}
    </li>
  );
}

function DecisionItem({ r, dispatch }: { r: DecisionRow; dispatch: Dispatch }) {
  return (
    <li data-decision={r.key} className={rowClass}>
      <span className="w-full font-mono text-xs font-medium tracking-[0.08em] text-muted uppercase sm:w-44 sm:pt-1.5">{r.name}</span>
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <EditableText
            value={r.value ?? NO_VALUE}
            editValue={r.value ?? ""}
            label={`Set ${r.name}`}
            onSave={(text) => dispatch({ type: "setDecision", decision: r.key, text, original: r.original })}
            className={`text-[17px] ${r.value ? "text-ink" : "text-muted"}`}
            actions={
              r.status === "Set by you" ? (
                <button type="button" className={btnMuted} aria-label={`Reset ${r.name} to the brief’s value`} onClick={() => dispatch({ type: "resetDecision", decision: r.key })}>
                  Reset
                </button>
              ) : undefined
            }
          />
          <Tag label={r.status} />
        </span>
        <p className="text-sm text-muted">
          {decisionDetail(r).split(" · ").slice(1).join(" · ")} <Sources sources={r.sources} replaces={r.replaces} />
        </p>
      </div>
    </li>
  );
}

/** The summary: generated from the brief until you edit it. */
function Summary({ d, dispatch }: { d: BriefDocument; dispatch: Dispatch }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft !== null) {
    return (
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          dispatch({ type: "editSummary", text: draft });
          setDraft(null);
        }}
      >
        <textarea
          aria-label="Edit the summary"
          autoFocus
          rows={4}
          className="w-full rounded-lg border border-line-strong bg-field p-3 text-base leading-relaxed"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <span className="flex gap-2">
          <button type="submit" className={`${btnSecondary} min-h-11 px-3 text-sm`}>
            Save
          </button>
          <button type="button" className={btnQuiet} onClick={() => setDraft(null)}>
            Cancel
          </button>
        </span>
      </form>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p data-summary className="text-[17px] leading-relaxed text-ink">
        {d.summary.text} {d.summary.edited && <Tag label={SUMMARY_EDITED} />}
      </p>
      <span className="flex flex-wrap gap-1" data-row-actions>
        <button type="button" className={btnQuiet} aria-label="Edit the summary" onClick={() => setDraft(d.summary.text)}>
          Edit
        </button>
        {d.summary.edited && (
          <button type="button" className={btnQuiet} onClick={() => dispatch({ type: "regenerateSummary" })}>
            Regenerate from brief
          </button>
        )}
      </span>
      {!d.summary.edited && <p className="text-sm text-muted print:hidden">Written from settled facts only; it updates as the brief does.</p>}
    </div>
  );
}

function SubList({ title, lines, dispatch, strike }: { title: string; lines: DocumentLine[]; dispatch: Dispatch; strike?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className={`${monoLabel} text-muted`}>{title}</h3>
      {lines.length === 0 ? (
        <Empty>None</Empty>
      ) : (
        <ul>
          {lines.map((l) => (
            <LineRow key={l.line.id} l={l} dispatch={dispatch} strike={strike} />
          ))}
        </ul>
      )}
    </div>
  );
}

function OriginalRequest({ d }: { d: BriefDocument }) {
  const [open, setOpen] = useState(false);
  const block = (rows: { id: string; text: string }[]) => (
    <ol className="flex flex-col gap-1">
      {rows.map((s) => (
        <li key={s.id} className="flex gap-3 text-[15px] leading-relaxed text-body">
          <span className="w-8 shrink-0 font-mono text-[13px] text-muted">{s.id}</span>
          <span className="min-w-0">{s.text}</span>
        </li>
      ))}
    </ol>
  );
  return (
    <div className="flex flex-col gap-3">
      <button type="button" className={`${btnQuiet} self-start`} aria-expanded={open} aria-controls="doc-original-text" onClick={() => setOpen(!open)}>
        {open ? "Hide the client’s words" : `Show the client’s words (${d.original.request.length} sentences${d.original.replies.length ? `, ${d.original.replies.length} ${d.original.replies.length === 1 ? "reply" : "replies"}` : ""})`}
      </button>
      {/* Collapsed on screen; always printed. */}
      <div id="doc-original-text" className={`${open ? "flex" : "hidden"} flex-col gap-4 print:flex`}>
        {block(d.original.request)}
        {d.original.replies.map((r, i) => (
          <div key={i} className="flex flex-col gap-1">
            <h3 className={`${monoLabel} text-teal`}>Client reply {i + 1}</h3>
            {block(r)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The same colour scheme as the document's labels: your decisions in teal, open ones amber, rejected rust. */
const OUTCOME_TONE: Record<HistoryOutcome, Tone> = {
  accepted: "confirmed",
  settled_by_you: "added",
  conflict_resolved: "added",
  confirms: "confirmed",
  rejected: "out",
  kept_open: "unclear",
  pending: "unclear",
};

function HistoryStep({ entry }: { entry: HistoryEntry }) {
  return (
    <li className={`${rowClass} flex-col`}>
      <span className="flex flex-wrap items-baseline gap-x-3">
        <span className="font-display text-[17px] font-bold text-ink">{entry.title}</span>
        {entry.at && <span className="font-mono text-[13px] text-muted">{formatDay(entry.at)}</span>}
      </span>
      {entry.kind === "reply" &&
        (entry.groups.length === 0 ? (
          <p className="text-sm text-muted">No proposed updates.</p>
        ) : (
          <div className="flex w-full flex-col gap-2">
            {entry.groups.map((g) => (
              <div key={g.outcome} data-history-outcome={g.outcome} className="flex flex-col gap-1">
                <span>
                  <Pill tone={OUTCOME_TONE[g.outcome]}>{g.title}</Pill>
                </span>
                <ul className="flex flex-col gap-1 pl-1">
                  {g.items.map((it) => (
                    <li key={it.proposalId} className="text-[15px] leading-relaxed text-body">
                      <span className="font-medium text-ink">{it.decision}</span>
                      {it.quotes.map((q) => (
                        <span key={q.sentenceId}>
                          {" · “"}
                          {q.quote}
                          {"” "}
                          <span className="font-mono text-[13px] text-teal">({q.sentenceId})</span>
                        </span>
                      ))}
                      {it.side && <span className="text-muted"> · {it.side}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))}
    </li>
  );
}

/** "Decision history (N)": collapsed until opened; read-only. */
function DecisionHistorySection({ history }: { history: DecisionHistory }) {
  const [open, setOpen] = useState(false);
  return (
    <section
      data-decision-history
      aria-labelledby="decision-history-title"
      className="flex min-w-0 flex-col gap-3 rounded-[14px] border border-line bg-white px-5 py-6 sm:px-[52px] print:hidden"
    >
      <h2 id="decision-history-title" className="font-display text-xl font-bold text-ink">
        <button type="button" className="flex items-center gap-2 text-left" aria-expanded={open} aria-controls="decision-history-list" onClick={() => setOpen(!open)}>
          <span aria-hidden className="font-mono text-sm text-teal">
            {open ? "▾" : "▸"}
          </span>
          Decision history ({history.decisions})
        </button>
      </h2>
      <div id="decision-history-list" className={open ? "flex flex-col gap-1" : "hidden"}>
        <p className="text-sm text-muted">How this brief got here, from your saved replies and decisions. Read-only.</p>
        <ol>
          {history.entries.map((e) => (
            <HistoryStep key={e.kind === "reply" ? `reply-${e.round}` : e.kind} entry={e} />
          ))}
        </ol>
        {history.replies === 0 && <p className="py-1 text-muted">No client replies yet.</p>}
      </div>
    </section>
  );
}

/**
 * The Brief tab: one project document. Header, Summary, Key decisions,
 * Deliverables, Scope and pending items, Questions for the client, Your
 * notes, Original request. Download PDF prints exactly this.
 */
export function BriefScreen(props: BriefScreenProps) {
  const { doc, dispatch, title, onRename, pendingReplies = 0, onMatchReply, onMessageCopied } = props;
  const d = briefDocumentOf(props);
  const markdown = () => documentToMarkdown(briefDocumentOf(props));

  return (
    <div className="flex flex-col gap-4">
      {/* The Brief tour's last step: every way of getting it out, together. */}
      <div data-tour="brief-send" className="flex flex-wrap items-center gap-2 print:hidden">
        <CopyButton label="Copy brief" getText={markdown} toast={BRIEF_COPIED_TOAST} />
        <button type="button" className={`${btnSecondary} min-h-11 px-4`} onClick={() => printBrief(d.title)}>
          Download PDF
        </button>
        <button type="button" className={`${btnSecondary} min-h-11 px-4`} onClick={() => downloadMarkdown(d.title, markdown())}>
          Download .md
        </button>
        <span className="text-sm text-muted">{BRIEF_COPY_HINT}</span>
        {pendingReplies > 0 && onMatchReply && (
          <span className="ml-auto flex flex-wrap items-center gap-2 text-sm font-medium text-unclear-fg">
            {pendingReplies === 1 ? "1 proposed update is" : `${pendingReplies} proposed updates are`} waiting.
            <button type="button" className={btnQuiet} onClick={onMatchReply}>
              Open Client reply
            </button>
          </span>
        )}
      </div>

      {/* Printed alone (Download PDF): no buttons or inputs. */}
      <article
        data-print-brief
        data-tour="brief"
        className="flex min-w-0 flex-col gap-10 rounded-[14px] border border-line bg-white px-5 py-7 sm:px-[52px] sm:py-11 print:gap-6 print:border-0 print:p-0"
      >
        <header data-doc-section="header" className="flex flex-col gap-2 border-b-2 border-ink pb-6">
          <p className={`${monoLabel} text-muted`}>Project brief</p>
          {onRename ? (
            <EditableText
              as="h1"
              value={d.title}
              label="Rename the brief"
              onSave={onRename}
              className="font-display text-[30px] leading-tight font-extrabold tracking-[-0.02em] text-ink sm:text-[38px]"
            />
          ) : (
            <h1 className="font-display text-[30px] leading-tight font-extrabold text-ink sm:text-[38px]">{title}</h1>
          )}
          <p className="text-[15px] text-body">{headerLine(d)}</p>
        </header>

        <Section id="summary" tour="brief-summary">
          <Summary d={d} dispatch={dispatch} />
        </Section>

        <Section id="decisions" tour="brief-decisions">
          <p className="text-sm text-muted print:hidden">
            Each decision the project needs: its value, whether the client settled it, and where they said it. Edit a value to set it yourself; the client’s words stay visible.
          </p>
          {d.decisions.length === 0 ? (
            <Empty>None</Empty>
          ) : (
            <ul>
              {d.decisions.map((r) => (
                <DecisionItem key={r.key} r={r} dispatch={dispatch} />
              ))}
            </ul>
          )}
        </Section>

        <Section id="deliverables" tour="brief-deliverables">
          <p className="text-sm text-muted print:hidden">Features and pages to build. Tick each one when it’s delivered.</p>
          {d.deliverables.length === 0 ? (
            <Empty>Nothing is settled yet. Send the questions first.</Empty>
          ) : (
            <ul>
              {d.deliverables.map((l) => (
                <LineRow key={l.line.id} l={l} dispatch={dispatch} checkable />
              ))}
            </ul>
          )}
          <AddForm label="Add a deliverable" button="Add" onAdd={(text) => dispatch({ type: "addLine", text })} />
        </Section>

        <Section id="scope">
          <SubList title={SCOPE_PARTS[0]} lines={d.scope.outOfScope} dispatch={dispatch} strike />
          <SubList title={SCOPE_PARTS[1]} lines={d.scope.later} dispatch={dispatch} />
          <SubList title={SCOPE_PARTS[2]} lines={d.scope.waiting} dispatch={dispatch} />
          {d.scope.context.length > 0 && <SubList title="Context from the client" lines={d.scope.context} dispatch={dispatch} />}
          {d.scope.askedYou.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className={`${monoLabel} text-muted`}>Client asked you to</h3>
              <ul>
                {d.scope.askedYou.map((n) => (
                  <li key={n.id} className={rowClass}>
                    <span className="text-body">“{n.text}”</span> <Sources sources={[n.id]} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>

        <Section id="questions" tour="brief-questions">
          {d.questions.length === 0 ? (
            <Empty>No questions are ticked. Tick some on the Review tab.</Empty>
          ) : (
            <ol className="flex flex-col">
              {d.questions.map((q, i) => (
                <li key={q.id} className={`${rowClass} flex-nowrap`}>
                  <span className="w-6 shrink-0 pt-0.5 font-mono text-sm text-muted">{i + 1}.</span>
                  <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                    <EditableText
                      value={q.text}
                      label={`Edit question: ${q.text}`}
                      onSave={(text) => dispatch({ type: "editQuestion", id: q.id, text })}
                      className="text-[16px] text-ink"
                    />
                    {questionTag(q) && <Tag label={questionTag(q)!} />}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {d.unticked > 0 && (
            <p className="text-sm text-muted print:hidden">
              {d.unticked === 1 ? "1 more open question is" : `${d.unticked} more open questions are`} unticked on the Review tab.
            </p>
          )}
          <span className="print:hidden">
            <CopyButton primary label="Copy client message" getText={() => clientMessage(doc)} onCopied={onMessageCopied} />
          </span>
        </Section>

        <Section id="notes">
          <label htmlFor="your-notes" className="text-sm text-muted print:hidden">
            For you: saved with this brief, included in Copy and downloads, never shown as the client’s.
          </label>
          <textarea
            id="your-notes"
            rows={3}
            className="w-full resize-y rounded-lg border border-line-strong bg-field p-3 text-base leading-relaxed"
            placeholder="Anything you want to remember about this project…"
            value={d.notes}
            onChange={(e) => dispatch({ type: "editNotes", text: e.target.value })}
          />
          <p className="hidden whitespace-pre-wrap text-body print:block">
            {d.notes.trim() ? (
              <>
                {d.notes.trim()} <Tag label="Added by you" />
              </>
            ) : (
              "None"
            )}
          </p>
        </Section>

        <Section id="original">
          <OriginalRequest d={d} />
        </Section>

        {d.hidden.length > 0 && (
          <section className="flex flex-col gap-1 print:hidden">
            <h2 className={`${monoLabel} text-muted`}>Hidden by you · left out of Copy and downloads</h2>
            <ul>
              {d.hidden.map((line) => (
                <li key={line.id} className={`${rowClass} items-center`}>
                  <span className="min-w-0 flex-1 text-muted line-through">{line.text}</span>
                  <button type="button" className={btnQuiet} aria-label={`Restore: ${line.text}`} onClick={() => dispatch({ type: "restoreLine", id: line.id })}>
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </article>

      {/* After the document, outside what Download PDF prints; Copy and .md never include it. */}
      {props.history && <DecisionHistorySection history={props.history} />}
    </div>
  );
}
