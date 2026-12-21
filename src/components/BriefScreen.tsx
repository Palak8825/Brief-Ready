"use client";

import type { ReactNode } from "react";
import { projectName } from "@/components/AppHeader";
import { CopyButton } from "@/components/CopyButton";
import { downloadMarkdown, printBrief } from "@/components/export";
import { AddForm, btnMuted, btnQuiet, btnSecondary, EditableText, EditTag, monoLabel, Pill } from "@/components/ui";
import { briefToMarkdown, clientMessage, type BriefDoc, type DocLine, type EditAction } from "@/lib/brief-doc";
import { humanDetail, primaryReason } from "@/lib/copy";
import { BRIEF_COPIED_TOAST, BRIEF_COPY_HINT, briefSourceLine } from "@/lib/export";
import type { AnalyzeResponse } from "@/lib/types";

type Dispatch = (action: EditAction) => void;

/** How the analysis named a line. "Other" is replaced by what the client actually mentioned. */
function originalName(line: DocLine, result: AnalyzeResponse): string | null {
  if (line.id !== "tbc:other") return line.originalText;
  const row = result.checklist.find((r) => r.decision === "other");
  const labels = (row?.itemIds ?? []).map((id) => result.items.find((i) => i.id === id)?.label).filter(Boolean);
  return labels.length ? labels.join(", ") : "Something else";
}

const shownText = (line: DocLine, result: AnalyzeResponse) => (line.edited ? line.text : (originalName(line, result) ?? line.text));

/** The one most important reason a decision is still open. */
function openReason(line: DocLine, result: AnalyzeResponse): string | null {
  const decision = line.id.replace(/^tbc:/, "");
  const row = result.checklist.find((r) => r.decision === decision);
  if (!row || row.state === "Missing") return "Never mentioned";
  const codes = row.itemIds.flatMap((id) => result.items.find((i) => i.id === id)?.reasons ?? []);
  return primaryReason([...codes.filter((c) => !c.startsWith("stated as ")), ...(row.note ? [row.note] : [])]);
}

/** The brief as copied: same names and reasons as on screen, no internal codes. */
export function copyText(doc: BriefDoc, result: AnalyzeResponse, name: string = projectName(doc)): string {
  const lines = doc.lines.map((l) =>
    l.section === "tbc" ? { ...l, text: shownText(l, result), detail: l.detail && humanDetail(l.detail) } : l,
  );
  return briefToMarkdown({ ...doc, lines }).replace(/^# Project brief/, `# ${name}`);
}

function Section({
  title,
  colour,
  helper,
  tour,
  printHidden = false,
  children,
}: {
  title: string;
  colour: string;
  helper?: string;
  /** data-tour anchor for the Brief tour. */
  tour?: string;
  /** Left out of the printed brief (e.g. "Hidden by you"). */
  printHidden?: boolean;
  children: ReactNode;
}) {
  return (
    <section data-tour={tour} className={`flex min-w-0 flex-col gap-2${printHidden ? " print:hidden" : ""}`}>
      <h2 className={`${monoLabel} ${colour}`}>{title}</h2>
      {helper && <p className="text-sm text-muted print:hidden">{helper}</p>}
      {children}
    </section>
  );
}

const rowClass = "flex flex-wrap items-start gap-x-3 gap-y-1 border-b border-line-soft py-3 last:border-b-0";

function Sources({ line }: { line: DocLine }) {
  if (!line.sources.length) return null;
  return (
    <>
      <span className="font-mono text-[13px] text-teal">{line.sources.join(", ")}</span>
      {line.replaces?.length ? (
        <span className="ml-2 font-mono text-xs text-muted">replaces {line.replaces.join(", ")}</span>
      ) : null}
      {line.clarified && (
        <span className="ml-2 rounded border border-edit-line px-1.5 py-px font-mono text-xs font-medium tracking-wide text-teal">
          CLARIFIED IN REPLY
        </span>
      )}
    </>
  );
}

/** "YOUR EDIT · Was “…”." under a client line the user changed. */
function WasLine({ line, result }: { line: DocLine; result: AnalyzeResponse }) {
  const original = originalName(line, result);
  if (!line.edited || line.userAdded || original === null || original === line.text) return null;
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
      <EditTag />
      <span>Was “{original}”. The new wording is yours, not the client’s.</span>
    </p>
  );
}

function HideButton({ line, dispatch }: { line: DocLine; dispatch: Dispatch }) {
  return (
    <button
      type="button"
      className={btnMuted}
      aria-label={`Hide: ${line.text}`}
      onClick={() => dispatch({ type: "hideLine", id: line.id })}
    >
      Hide
    </button>
  );
}

function DoneBox({ line, dispatch }: { line: DocLine; dispatch: Dispatch }) {
  return (
    <label className="-my-1.5 flex size-11 shrink-0 cursor-pointer items-center justify-center print:hidden">
      <input
        type="checkbox"
        className="size-5 accent-teal"
        aria-label={`Delivered: ${line.text}`}
        checked={line.checked}
        onChange={() => dispatch({ type: "toggleLine", id: line.id })}
      />
    </label>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-2 text-muted">{children}</p>;
}

export function BriefScreen({
  result,
  doc,
  dispatch,
  pendingReplies = 0,
  acceptedReplies = 0,
  onMatchReply,
  onMessageCopied,
  heading,
}: {
  result: AnalyzeResponse;
  doc: BriefDoc;
  dispatch: Dispatch;
  /** The example: the header’s title, until the project name is edited. */
  heading?: string;
  /** Proposed updates from client replies still waiting for a decision. */
  pendingReplies?: number;
  /** Client replies with at least one accepted update: named in the header. */
  acceptedReplies?: number;
  /** Opens the Client reply tab with the reply box focused. */
  onMatchReply?: () => void;
  /** The client message was copied. */
  onMessageCopied?: () => void;
}) {
  const visible = (section: DocLine["section"]) => doc.lines.filter((l) => l.section === section && !l.hidden);
  const [title, ...moreOverview] = visible("overview");
  const name = heading && title && !title.edited ? heading : projectName(doc);
  const deliverables = visible("deliverables");
  const tbc = visible("tbc");
  const outOfScope = visible("outOfScope");
  const added = visible("added");
  // Shown only when the client deferred something, promised an answer, or gave context.
  const parkedSections = [
    { key: "later", title: "Later / future phase", helper: "The client postponed these. Nothing is asked about them now.", lines: visible("later") },
    { key: "waiting", title: "Waiting on the client", helper: "The client said they will confirm or send these. You can still add a question.", lines: visible("waiting") },
    { key: "notes", title: "Notes", helper: "Context from the client, not deliverables.", lines: visible("notes") },
  ].filter((s) => s.lines.length > 0);
  const hidden = doc.lines.filter((l) => l.hidden);
  const included = doc.questions.filter((q) => q.included).length;
  const unticked = doc.questions.filter((q) => !q.answeredIn).length - included;
  const edit = (line: DocLine) => (text: string) => dispatch({ type: "editLine", id: line.id, text });

  return (
    <div className="flex flex-col gap-4">
      <p data-tour="brief" className="text-[15px] text-body print:hidden">
        This is what you send or keep: confirmed items, open questions, and your edits, marked as yours.
      </p>
      <div className="flex flex-col gap-8 min-[1100px]:flex-row min-[1100px]:items-start">
        {/* Printed alone (Download PDF): no buttons, inputs or side cards. */}
        <article
          data-print-brief
          className="flex min-w-0 flex-1 flex-col gap-9 rounded-[14px] border border-line bg-white px-5 py-7 sm:px-[52px] sm:py-11 print:gap-6 print:border-0 print:p-0"
        >
          <header className="flex flex-col gap-3 border-b-2 border-ink pb-6">
            <p className={`${monoLabel} text-muted`}>Project brief · Draft 01 · Editable</p>
            {title ? (
              <EditableText
                as="h1"
                value={name}
                label="Edit the project name"
                onSave={edit(title)}
                className="font-display text-[30px] leading-tight font-extrabold tracking-[-0.02em] text-ink sm:text-[38px]"
              />
            ) : (
              <h1 className="font-display text-[30px] leading-tight font-extrabold text-ink sm:text-[38px]">Untitled project</h1>
            )}
            {title && <WasLine line={title} result={result} />}
            {moreOverview.map((l) => (
              <p key={l.id} className="text-body">
                {l.text} <Sources line={l} />
              </p>
            ))}
            <p className="text-[15px] text-body">
              {briefSourceLine(acceptedReplies)} · Addressed {result.coverage.num}/{result.coverage.den} · Settled{" "}
              {result.resolution.num}/{result.resolution.den}
            </p>
          </header>

          <Section
            title="Confirmed deliverables"
            colour="text-ok-fg"
            tour="brief-deliverables"
            helper="Stated in the client’s message, not yet signed off. Tick each one when it’s delivered."
          >
            {deliverables.length === 0 ? (
              <Empty>Nothing is confirmed yet. Send the questions first.</Empty>
            ) : (
              <ul>
                {deliverables.map((line) => (
                  <li key={line.id} className={rowClass}>
                    <DoneBox line={line} dispatch={dispatch} />
                    <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
                      <EditableText
                        value={line.text}
                        label={`Edit: ${line.text}`}
                        onSave={edit(line)}
                        className={`text-[17px] ${line.checked ? "text-muted line-through" : "text-ink"}`}
                      />
                      <WasLine line={line} result={result} />
                      <p className="text-sm text-muted">
                        {line.detail} <Sources line={line} />
                      </p>
                    </div>
                    <HideButton line={line} dispatch={dispatch} />
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="To be confirmed" colour="text-unclear-fg" tour="brief-tbc">
            {tbc.length === 0 ? (
              <Empty>Nothing left to confirm.</Empty>
            ) : (
              <ul>
                {tbc.map((line) => {
                  const missing = result.checklist.find((r) => `tbc:${r.decision}` === line.id)?.state === "Missing";
                  const reason = openReason(line, result);
                  return (
                    <li key={line.id} className={rowClass}>
                      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
                        <span className="flex flex-wrap items-baseline gap-x-1">
                          <EditableText
                            value={shownText(line, result)}
                            label={`Edit: ${shownText(line, result)}`}
                            onSave={edit(line)}
                            className="text-[17px] font-medium text-ink"
                          />
                        </span>
                        <p className="text-sm text-muted">
                          {reason} <Sources line={line} />
                        </p>
                        <WasLine line={line} result={result} />
                      </div>
                      <span className="flex items-center gap-1 pt-2">
                        <Pill tone={missing ? "missing" : "unclear"}>To be confirmed</Pill>
                        <HideButton line={line} dispatch={dispatch} />
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          {parkedSections.map((s) => (
            <Section key={s.key} title={s.title} colour="text-muted" helper={s.helper}>
              <ul>
                {s.lines.map((line) => (
                  <li key={line.id} className={rowClass}>
                    <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
                      <EditableText value={line.text} label={`Edit: ${line.text}`} onSave={edit(line)} className="text-[17px] text-ink" />
                      <WasLine line={line} result={result} />
                      <p className="text-sm text-muted">
                        {line.detail} <Sources line={line} />
                      </p>
                    </div>
                    <HideButton line={line} dispatch={dispatch} />
                  </li>
                ))}
              </ul>
            </Section>
          ))}

          <div className="grid gap-9 lg:grid-cols-2">
            <Section title="Out of scope" colour="text-out-fg">
              {outOfScope.length === 0 ? (
                <Empty>Nothing was ruled out.</Empty>
              ) : (
                <ul>
                  {outOfScope.map((line) => (
                    <li key={line.id} className={rowClass}>
                      <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
                        <EditableText
                          value={line.text}
                          label={`Edit: ${line.text}`}
                          onSave={edit(line)}
                          className="text-[17px] text-out-fg line-through decoration-rust"
                        />
                        <WasLine line={line} result={result} />
                        <p className="text-sm text-muted">
                          {line.detail} <Sources line={line} />
                        </p>
                      </div>
                      <HideButton line={line} dispatch={dispatch} />
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Added by you" colour="text-teal" helper="Never shown as client-confirmed." printHidden={added.length === 0}>
              {added.length > 0 && (
                <ul>
                  {added.map((line) => (
                    <li key={line.id} className={rowClass}>
                      <DoneBox line={line} dispatch={dispatch} />
                      <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
                        <EditableText
                          value={line.text}
                          label={`Edit: ${line.text}`}
                          onSave={edit(line)}
                          className={`text-[17px] ${line.checked ? "text-muted line-through" : "text-ink"}`}
                        />
                        <span>
                          <Pill tone="added">Added by you</Pill>
                        </span>
                      </div>
                      <button
                        type="button"
                        className={btnMuted}
                        aria-label={`Delete: ${line.text}`}
                        onClick={() => dispatch({ type: "deleteLine", id: line.id })}
                      >
                        Delete
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <AddForm label="Add item" button="Add" onAdd={(text) => dispatch({ type: "addLine", text })} />
            </Section>
          </div>

          {hidden.length > 0 && (
            <Section title="Hidden by you" colour="text-muted" helper="Left out of the copied brief." printHidden>
              <ul>
                {hidden.map((line) => (
                  <li key={line.id} className={`${rowClass} items-center`}>
                    <span className="min-w-0 flex-1 text-muted line-through">
                      {line.section === "tbc" ? shownText(line, result) : line.text}
                    </span>
                    <button
                      type="button"
                      className={btnQuiet}
                      aria-label={`Restore: ${line.text}`}
                      onClick={() => dispatch({ type: "restoreLine", id: line.id })}
                    >
                      Restore
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </article>

        <aside className="flex min-w-0 flex-col gap-4 print:hidden min-[1100px]:sticky min-[1100px]:top-4 min-[1100px]:w-[340px] min-[1100px]:shrink-0">
          {/* The Brief tour's last step: both ways of sending, together. */}
          <div data-tour="brief-send" className="flex flex-col gap-4">
            <section aria-labelledby="message-heading" className="flex flex-col gap-4 rounded-xl border border-line bg-white p-5">
              <h2 id="message-heading" className={`${monoLabel} text-teal`}>
                Client message · Ready to copy
              </h2>
              {included === 0 ? (
                <p className="text-body">No questions are ticked. Tick some on the Review tab.</p>
              ) : (
                <p className="rounded-lg bg-field p-4 text-[15px] leading-relaxed whitespace-pre-wrap text-ink">{clientMessage(doc)}</p>
              )}
              {unticked > 0 && (
                <p className="text-sm text-muted">
                  {unticked === 1 ? "1 more question is" : `${unticked} more questions are`} unticked on the Review tab.
                </p>
              )}
              <CopyButton primary label="Copy client message" getText={() => clientMessage(doc)} onCopied={onMessageCopied} />
            </section>
            <section aria-labelledby="export-heading" className="flex flex-col gap-3 rounded-xl border border-line bg-white p-5">
              <h2 id="export-heading" className={`${monoLabel} text-teal`}>
                The brief
              </h2>
              <CopyButton label="Copy brief" getText={() => copyText(doc, result, name)} toast={BRIEF_COPIED_TOAST} />
              <p className="text-sm text-muted">{BRIEF_COPY_HINT}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={`${btnSecondary} min-h-11 px-4`} onClick={() => printBrief(name)}>
                  Download PDF
                </button>
                <button
                  type="button"
                  className={`${btnSecondary} min-h-11 px-4`}
                  onClick={() => downloadMarkdown(name, copyText(doc, result, name))}
                >
                  Download .md
                </button>
              </div>
            </section>
          </div>
          {onMatchReply && (
            <section aria-labelledby="reply-card-heading" className="flex flex-col gap-2 rounded-xl border border-line bg-white px-5 py-4">
              <h2 id="reply-card-heading" className="font-display font-bold text-ink">
                Client replied?
              </h2>
              <p className="text-sm text-body">
                Match the reply against the open questions. You accept or reject each proposed update on the Client reply tab.
              </p>
              {pendingReplies > 0 && (
                <p className="text-sm font-medium text-unclear-fg">
                  {pendingReplies === 1 ? "1 proposed update is" : `${pendingReplies} proposed updates are`} waiting for you.
                </p>
              )}
              <button type="button" className={`${btnSecondary} self-start`} onClick={onMatchReply}>
                Match client reply
              </button>
            </section>
          )}
          <section aria-labelledby="saved-heading" className="flex flex-col gap-1 rounded-xl border border-line px-5 py-4">
            <h2 id="saved-heading" className="font-display font-bold text-ink">
              Saved in this browser
            </h2>
            <p className="text-sm text-body">Your edits and matched replies save automatically. New request clears the request, brief, replies and edits.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
