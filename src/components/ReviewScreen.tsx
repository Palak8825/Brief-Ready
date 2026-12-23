"use client";

import { useState, type ReactNode } from "react";
import { CopyButton } from "@/components/CopyButton";
import { ClientMessage, itemRowId, TONE_CLASS } from "@/components/ClientMessage";
import type { Proposal } from "@/lib/reply";
import { SourceButton, SourceProvider, useIsTarget, useOptionalHighlight } from "@/components/SourceHighlight";
import { SpeakerChoice } from "@/components/SpeakerChoice";
import { AddForm, btnMuted, EditableText, EditTag, InfoTip, monoLabel, Pill, type Tone } from "@/components/ui";
import { clientMessage, type BriefDoc, type DocQuestion, type EditAction } from "@/lib/brief-doc";
import type { ChecklistRow } from "@/lib/checklist";
import { decisionName, formatIsoDate, fulfilmentLabel, REVIEW_STATUS_NAMES, reasonLabel, reasonLabels } from "@/lib/copy";
import type { Sentence } from "@/lib/sentences";
import type { BriefItem } from "@/lib/status";
import type { AnalyzeResponse } from "@/lib/types";
import { PRECOMPUTED_LABEL } from "@/lib/example-precomputed";

type Dispatch = (action: EditAction) => void;

const spansOf = (item: BriefItem) => (item.offsets ? [item.offsets] : []);

/** The Confirmed legend's tooltip: the one place this is said. */
export const CONFIRMED_MEANS =
  "Confirmed means stated in the client’s message and passed the evidence checks. It is not yet signed off by the client.";

/** The four statuses in plain words: always visible under the trace title. */
export const STATUS_LEGEND: [Tone, string, string][] = [
  ["confirmed", "Confirmed", "said clearly"],
  ["unclear", "Unclear", "vague or hedged"],
  ["missing", "Missing", "needed, never mentioned"],
  ["out", "Out of scope", "ruled out"],
];

const LEGEND_STYLE: Partial<Record<Tone, string>> = {
  confirmed: TONE_CLASS.confirmed,
  unclear: TONE_CLASS.unclear,
  missing: "border border-dashed border-missing",
  out: TONE_CLASS.out,
};

function StatusLegend() {
  return (
    <ul aria-label="What the statuses mean" data-tour="legend" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-body">
      {STATUS_LEGEND.map(([tone, name, meaning]) => (
        <li key={name} className="flex items-center gap-1">
          {/* The name in its highlight style: the key to the colours and underlines in the message. */}
          <span className={`rounded-sm px-0.5 font-semibold text-ink ${LEGEND_STYLE[tone]}`}>{name}</span>
          <span aria-hidden>·</span>
          {meaning}
          {name === "Confirmed" && (
            <InfoTip label="About Confirmed" align="left">
              {CONFIRMED_MEANS}
            </InfoTip>
          )}
        </li>
      ))}
    </ul>
  );
}

/** One group in the sorted list of what the client said. */
function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="font-display text-[15px] font-bold text-ink">
        {title}
        {note && <span className="font-sans text-sm font-normal text-muted"> · {note}</span>}
      </h3>
      {children}
    </section>
  );
}

/**
 * A group folded by default: "Title (n)" opens it. It opens by itself while a
 * source button or question points at one of its entries, and stays open.
 */
function Folded({ title, count, note, ids, children }: { title: string; count: number; note?: string; ids: string[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pointedAt = useIsTarget(...ids);
  return (
    <details open={open || pointedAt} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex min-h-11 w-fit cursor-pointer items-center font-display text-base font-bold text-ink">
        {title} ({count})
        {note && <span className="ml-1 font-sans text-sm font-normal text-muted">· {note}</span>}
      </summary>
      <div className="pt-1">{children}</div>
    </details>
  );
}

/** Outlined (2px teal) while a source button or question points at it. */
function Card({ ids, className, tour, children }: { ids: string[]; className: string; tour?: string; children: ReactNode }) {
  const active = useIsTarget(...ids);
  return (
    <li
      data-tour={tour}
      className={`flex min-w-0 flex-col gap-1.5 rounded-xl ${className} ${
        active ? "outline-2 outline-offset-0 outline-teal" : ""
      }`}
    >
      {children}
    </li>
  );
}

function Quote({ item, struck = false }: { item: BriefItem; struck?: boolean }) {
  return (
    <p className="flex flex-wrap items-center gap-x-1 text-[15px] text-missing-fg">
      <span className={struck ? "line-through decoration-rust" : undefined}>“{item.quote}”</span>
      <SourceButton
        sourceKey={`item:${item.id}`}
        spans={spansOf(item)}
        targets={[item.id]}
        label={item.offsets ? item.sentenceId : "No source"}
        describe={item.label}
      />
    </p>
  );
}

/** "Visual style: \"modern\"" → "Visual style" when the reasons already name the vague word. */
function unclearTitle(item: BriefItem): string {
  const m = item.label.match(/^(.+): "(.+)"$/);
  return m && item.reasons.includes(`vague: "${m[2]}"`) ? m[1] : item.label;
}

/**
 * One compact row of the sorted list: label, status pill, "quote" and its
 * source on one line; "Why?" opens the checks inline. A click on the row (not
 * on a control) shows its words in the client's message; a click on those
 * words scrolls back here (itemRowId).
 */
function ItemRow({
  ids,
  rowId,
  tour,
  label,
  struck = false,
  tone,
  status,
  item,
  detail,
  why,
}: {
  ids: string[];
  rowId?: string;
  tour?: string;
  label: string;
  struck?: boolean;
  tone: Tone;
  status: string;
  /** The item whose quote and source are shown; none for a Missing decision. */
  item?: BriefItem;
  /** Shown before the quote ("Vague: “ASAP”"). */
  detail?: string;
  why?: ReactNode;
}) {
  const api = useOptionalHighlight();
  const pointed = useIsTarget(...ids);
  const [open, setOpen] = useState(false);
  const show = () => item && api?.toggle({ key: `item:${item.id}`, spans: spansOf(item), targets: [item.id] });
  return (
    <li
      id={rowId}
      data-tour={tour}
      data-source-trigger={item ? true : undefined}
      className={`flex scroll-my-24 flex-wrap items-center gap-x-2 gap-y-0 rounded-lg px-2.5 py-1 ${item ? "cursor-pointer hover:bg-field/60" : ""} ${
        pointed ? "bg-source-active outline-2 outline-offset-0 outline-teal" : ""
      }`}
      onClick={(e) => {
        if (e.target instanceof Element && e.target.closest("button, a, input, summary")) return;
        show();
      }}
    >
      <span className={`text-[15px] font-semibold ${struck ? "text-out-fg line-through decoration-out-fg" : "text-ink"}`}>{label}</span>
      <span className="scale-90 origin-left">
        <Pill tone={tone}>{status}</Pill>
      </span>
      {item?.fromReply && <ReplyTag item={item} />}
      {detail && <span className="text-[13px] text-unclear-fg">{detail}</span>}
      {item && (
        <span className="flex min-w-0 flex-[1_1_12rem] items-center gap-x-0.5">
          {item.quote && !detail?.includes(`“${item.quote}”`) && <span className="min-w-0 truncate text-[14px] text-missing-fg">“{item.quote}”</span>}
          <SourceButton compact sourceKey={`item:${item.id}`} spans={spansOf(item)} targets={[item.id]} label={item.offsets ? item.sentenceId : "No source"} describe={item.label} />
        </span>
      )}
      {why && (
        <button
          type="button"
          aria-expanded={open}
          className="ml-auto inline-flex min-h-11 items-center px-1 text-[13px] font-medium text-teal pointer-fine:min-h-7"
          onClick={() => setOpen(!open)}
        >
          Why?
        </button>
      )}
      {why && (
        <p hidden={!open} className="basis-full pb-1 text-[13px] text-muted">
          {why}
        </p>
      )}
    </li>
  );
}

/** Marks evidence that came from a client reply, not the original request. */
function ReplyTag({ item }: { item: BriefItem }) {
  return (
    <span className="rounded border border-edit-line px-1.5 py-px font-mono text-[11px] font-medium tracking-wide text-teal">
      FROM CLIENT REPLY · {item.sentenceId}
      {item.settledByYou && " · SETTLED BY YOU"}
    </span>
  );
}

/** "1 retry", "2 retries": transient model errors absorbed by an automatic retry. */
function retryCount(n: number): string {
  return `${n} ${n === 1 ? "retry" : "retries"}`;
}

function checksLine(item: BriefItem, review: AnalyzeResponse["meta"]["reviewStatus"]): string {
  const parts = [item.fromReply ? "Exact quote found in the client’s reply" : "Exact quote found"];
  // Settled by you: what made the client's answer unclear is still shown, never "no hedging".
  const unclear = item.settledByYou ? reasonLabels(item.reasons.filter((r) => r !== "settled by you" && !r.startsWith("stated as "))) : [];
  if (unclear.length) parts.push(`client said it loosely: ${unclear.join(", ")}`);
  else parts.push(item.reasons.includes("milestone condition") ? reasonLabel("milestone condition") : "no negation or hedging");
  // The AI review ran on the original request only; reply answers were accepted by you.
  if (item.settledByYou) parts.push("settled by you (the client's answer was not clear)");
  else if (item.fromReply) parts.push("accepted by you");
  else if (review === "done") parts.push("AI check: no doubts");
  else if (review === "disabled") parts.push("AI check: off");
  if (item.parsedDate) parts.push(`date: ${formatIsoDate(item.parsedDate)}`);
  if (item.fulfilment?.length) parts.push(fulfilmentLabel(item.fulfilment));
  if (item.reasons.includes("stated as preferred")) parts.push("a preference");
  return parts.join(" · ");
}

function Trace({ result }: { result: AnalyzeResponse }) {
  const byId = new Map(result.items.map((i) => [i.id, i]));
  const of = (status: BriefItem["status"]) => result.items.filter((i) => i.status === status);
  const rows = (state: ChecklistRow["state"]) => result.checklist.filter((r) => r.state === state);
  const confirmed = of("Confirmed");
  // The tour's "Exact words" step: the first Confirmed card with a source chip.
  const firstSourced = confirmed.findIndex((i) => i.offsets);
  const unclear = of("Unclear");
  const out = of("OutOfScope");
  const corrected = of("Superseded");
  const rejected = of("Rejected");
  const missing = rows("Missing");
  const dormant = rows("Dormant");
  // "Share some sample designs": asked of you, kept apart from sentences with no requirement.
  const askedYou = result.notUsed.filter((n) => n.askedYou);
  const notUsed = result.notUsed.filter((n) => !n.askedYou);
  const nameOf = (row: ChecklistRow) => decisionName(row.decision, byId.get(row.itemIds[0] ?? "")?.label);

  return (
    <section id="client-said" aria-labelledby="trace-heading" className="flex min-w-0 scroll-mt-4 flex-col gap-4 md:scroll-mt-32">
      <h2 id="trace-heading" className={`${monoLabel} text-muted`}>
        02 / What the client said, sorted
      </h2>

      {result.project.length > 0 && (
        <p className="text-[15px] text-body">
          <span className="font-semibold text-ink">Project:</span> {result.project.map((p) => `“${p.clause}”`).join(" ")}
        </p>
      )}

      {confirmed.length > 0 && (
        <Group title="Confirmed">
          <ul className="flex flex-col divide-y divide-line-soft rounded-xl border border-line bg-white py-0.5">
            {confirmed.map((item, index) => (
              <ItemRow
                key={item.id}
                ids={[item.id]}
                rowId={itemRowId(item.id)}
                tour={index === firstSourced ? "confirmed-row" : undefined}
                label={item.label}
                tone="confirmed"
                status="Confirmed"
                item={item}
                why={checksLine(item, result.meta.reviewStatus)}
              />
            ))}
          </ul>
        </Group>
      )}

      {unclear.length > 0 && (
        <Group title="Unclear">
          <ul className="flex flex-col divide-y divide-unclear-line rounded-xl border border-unclear-line bg-unclear-card py-0.5">
            {unclear.map((item) => {
              const reasons = reasonLabels(item.reasons.filter((r) => !r.startsWith("stated as ")));
              return (
                <ItemRow
                  key={item.id}
                  ids={[item.id]}
                  rowId={itemRowId(item.id)}
                  label={unclearTitle(item)}
                  tone="unclear"
                  status="Unclear"
                  item={item}
                  detail={reasons.join(" · ")}
                />
              );
            })}
          </ul>
        </Group>
      )}

      {missing.length > 0 && (
        <Group title="Missing">
          <ul className="flex flex-col divide-y divide-line-soft rounded-xl border border-dashed border-missing bg-white/60 py-0.5">
            {missing.map((row) => (
              <ItemRow key={row.decision} ids={[`decision:${row.decision}`]} label={nameOf(row)} tone="missing" status="Missing" />
            ))}
          </ul>
        </Group>
      )}

      {out.length > 0 && (
        <Group title="Out of scope">
          <ul className="flex flex-col divide-y divide-out-line rounded-xl border border-out-line bg-out-card py-0.5">
            {out.map((item) => (
              <ItemRow
                key={item.id}
                ids={[item.id]}
                rowId={itemRowId(item.id)}
                label={item.label}
                struck
                tone="out"
                status="Out of scope"
                item={item}
                why={reasonLabels(item.reasons).join(" · ")}
              />
            ))}
          </ul>
        </Group>
      )}

      {(result.notes?.length ?? 0) > 0 && (
        <Group title="Notes">
          <ul className="flex flex-col gap-3">
            {result.notes!.map((n) => (
              <Card key={n.id} ids={[`note:${n.id}`]} className="border border-line bg-white px-4 py-2.5">
                <span className="font-semibold text-ink">{n.text}</span>
                <p className="flex flex-wrap items-center gap-x-1 text-[15px] text-body">
                  “{n.quote}”
                  <SourceButton sourceKey={`note:${n.id}`} spans={[n.offsets]} targets={[`note:${n.id}`]} label={n.sentenceId} describe={n.text} />
                </p>
                <p className="text-[13px] text-muted">Context from the client, not a deliverable. Nothing is asked about it.</p>
              </Card>
            ))}
          </ul>
        </Group>
      )}

      {dormant.length > 0 && (
        <Folded title="Not needed yet" count={dormant.length} note="only if the project grows" ids={dormant.map((r) => `decision:${r.decision}`)}>
          <ul className="flex flex-col gap-2">
            {dormant.map((row) => (
              <Card key={row.decision} ids={[`decision:${row.decision}`]} className="border border-dashed border-dormant px-4 py-2">
                <span className="flex flex-wrap items-center justify-between gap-2 text-muted">
                  <span className="font-medium">{nameOf(row)}</span>
                  <span className="text-sm">{row.note && reasonLabel(row.note)}</span>
                </span>
              </Card>
            ))}
          </ul>
        </Folded>
      )}

      {corrected.length > 0 && (
        <Folded
          title={corrected.some((i) => i.reasons.some((r) => r.startsWith("clarified by "))) ? "Corrected or clarified by the client" : "Corrected by the client"}
          count={corrected.length}
          ids={corrected.flatMap((i) => [i.id, ...(i.supersededBy ? [i.supersededBy] : [])])}
        >
          <ul className="flex flex-col gap-3">
            {corrected.map((item) => {
              const later = item.supersededBy ? byId.get(item.supersededBy) : undefined;
              return (
                <Card key={item.id} ids={[item.id, ...(later ? [later.id] : [])]} className="border border-line bg-white px-4 py-2.5">
                  <span className="font-semibold text-ink">{item.label}</span>
                  <Quote item={item} struck />
                  {later && (
                    <p className="flex flex-wrap items-center gap-x-1 text-[15px] text-body">
                      <span aria-hidden>→</span>
                      <span className="sr-only">Replaced by</span>“{later.quote}”
                      <SourceButton
                        sourceKey={`item:${later.id}`}
                        spans={spansOf(later)}
                        targets={[later.id, item.id]}
                        label={later.sentenceId}
                        describe={later.label}
                      />
                    </p>
                  )}
                </Card>
              );
            })}
          </ul>
        </Folded>
      )}

      {askedYou.length > 0 && (
        <Folded title="Client asked you to" count={askedYou.length} ids={askedYou.map((n) => `sentence:${n.sentenceId}`)}>
          <ul className="flex flex-col gap-3">
            {askedYou.map((n) => {
              const sentence = result.sentences.find((s) => s.id === n.sentenceId);
              return (
                <Card key={n.sentenceId} ids={[`sentence:${n.sentenceId}`]} className="border border-line bg-white px-4 py-2.5">
                  <p className="flex flex-wrap items-center gap-x-1 text-[15px] text-ink">
                    “{n.text}”
                    <SourceButton
                      sourceKey={`sentence:${n.sentenceId}`}
                      spans={sentence ? [{ start: sentence.start, end: sentence.end }] : []}
                      targets={[`sentence:${n.sentenceId}`]}
                      label={n.sentenceId}
                    />
                  </p>
                  <p className="text-[13px] text-muted">For you to do, not a requirement for the site.</p>
                </Card>
              );
            })}
          </ul>
        </Folded>
      )}

      {notUsed.length > 0 && (
        <Folded title="Sentences with no requirement" count={notUsed.length} ids={notUsed.map((n) => `sentence:${n.sentenceId}`)}>
          <ul className="flex flex-col gap-3">
            {notUsed.map((n) => {
              const sentence = result.sentences.find((s) => s.id === n.sentenceId);
              return (
                <Card key={n.sentenceId} ids={[`sentence:${n.sentenceId}`]} className="border border-line bg-white px-4 py-2.5">
                  <p className="flex flex-wrap items-center gap-x-1 text-[15px] text-ink">
                    “{n.text}”
                    <SourceButton
                      sourceKey={`sentence:${n.sentenceId}`}
                      spans={sentence ? [{ start: sentence.start, end: sentence.end }] : []}
                      targets={[`sentence:${n.sentenceId}`]}
                      label={n.sentenceId}
                    />
                  </p>
                  <p className="text-[13px] text-muted">No requirement was taken from this sentence. Check it yourself.</p>
                </Card>
              );
            })}
          </ul>
        </Folded>
      )}

      {rejected.length > 0 && (
        <details className="group rounded-xl border border-line bg-white px-5 py-1">
          <summary className="flex min-h-11 cursor-pointer items-center font-display font-bold text-ink">
            Rejected ({rejected.length})
            <span className="ml-1 font-sans text-sm font-normal text-muted">· the model’s quote isn’t in the message</span>
          </summary>
          <ul className="flex flex-col gap-2 pb-3">
            {rejected.map((item) => (
              <li key={item.id} className="text-[15px] text-body">
                <span className="font-medium text-ink">{item.label}</span> · “{item.quote}”{" "}
                <span className="text-muted">· {reasonLabels(item.reasons).join(" · ")}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const TAG_COLOUR = { High: "text-rust", Medium: "text-unclear-fg", Low: "text-muted" } as const;

function QuestionRow({ q, result, dispatch }: { q: DocQuestion; result: AnalyzeResponse; dispatch: Dispatch }) {
  const source = result.questions.find((x) => x.id === q.id);
  const items = (source?.itemIds ?? []).map((id) => result.items.find((i) => i.id === id)).filter((i) => i !== undefined);
  const sentenceIds = [...new Set([...items.map((i) => i.sentenceId), ...(source?.sentenceId ? [source.sentenceId] : [])])].sort(
    (a, b) => Number(a.slice(1)) - Number(b.slice(1)),
  );
  const topic = source?.decision ? decisionName(source.decision, items[0]?.label) : source ? "Unused sentence" : null;
  const tags = [q.priority?.toUpperCase(), topic?.toUpperCase(), q.userAdded ? "ADDED BY YOU" : undefined].filter(Boolean);
  const targets = [
    ...(source?.itemIds ?? []),
    ...(source?.decision ? [`decision:${source.decision}`] : []),
    ...(source?.sentenceId ? [`sentence:${source.sentenceId}`] : []),
  ];
  const colour = q.included && q.priority ? TAG_COLOUR[q.priority] : "text-muted";
  const checkboxId = `include-${q.id}`;

  return (
    <li data-hover-actions className="relative flex gap-1 border-b border-line-soft py-1.5 last:border-b-0">
      <label htmlFor={checkboxId} className="flex size-11 shrink-0 cursor-pointer items-center justify-center pointer-fine:size-8">
        <input
          id={checkboxId}
          type="checkbox"
          className="size-5 accent-teal"
          checked={q.included}
          aria-label={`Include in client message: ${q.text}`}
          onChange={() => dispatch({ type: "toggleQuestion", id: q.id })}
        />
      </label>
      <div className="flex min-w-0 flex-1 flex-col">
        <p className={`flex flex-wrap items-center gap-x-1 font-mono text-xs font-medium tracking-wide ${colour}`}>
          {tags.join(" · ")}
          {/* Only a question about the client's words gets a source button: one with no sentence (a Missing decision) has nothing to show. */}
          {source && targets.length > 0 && sentenceIds.length > 0 && (
            <>
              <span aria-hidden>·</span>
              <SourceButton
                sourceKey={`question:${q.id}`}
                spans={q.spans}
                targets={targets}
                label={sentenceIds.join(", ")}
                describe={`question “${q.text}”`}
                compact
              />
            </>
          )}
        </p>
        <div className={q.included ? "text-[15px] text-ink" : "text-[15px] text-muted"}>
          <EditableText
            value={q.text}
            label={`Edit question: ${q.text}`}
            onSave={(text) => dispatch({ type: "editQuestion", id: q.id, text })}
            actions={
              <button
                type="button"
                className={btnMuted}
                aria-label={`Remove question: ${q.text}`}
                onClick={() => dispatch({ type: "removeQuestion", id: q.id })}
              >
                Remove
              </button>
            }
          />
        </div>
        {q.edited && (
          <div className="flex flex-wrap items-center gap-2">
            <EditTag />
          </div>
        )}
      </div>
    </li>
  );
}

function Questions({
  doc,
  result,
  dispatch,
  onMessageCopied,
}: {
  doc: BriefDoc;
  result: AnalyzeResponse;
  dispatch: Dispatch;
  onMessageCopied?: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const included = doc.questions.filter((q) => q.included).length;
  const open = doc.questions.filter((q) => !q.answeredIn);
  const answered = doc.questions.filter((q) => q.answeredIn);
  return (
    <section
      id="client-questions"
      data-tour="questions"
      aria-labelledby="questions-heading"
      className="flex min-w-0 scroll-mt-4 flex-col gap-3 md:scroll-mt-32"
    >
      <h2 id="questions-heading" className={`${monoLabel} text-muted`}>
        03 / Client questions
      </h2>
      <div className="flex flex-col gap-2 rounded-xl border border-line bg-white p-3">
        <p className="text-sm text-muted">Ticked questions go into the client message. Click a source to see the words it’s about.</p>
        {open.length === 0 ? (
          <p className="text-body">No open questions: the client covered everything.</p>
        ) : (
          <ul className="flex flex-col">
            {open.map((q) => (
              <QuestionRow key={q.id} q={q} result={result} dispatch={dispatch} />
            ))}
          </ul>
        )}
        {answered.length > 0 && (
          <div className="flex flex-col gap-1 border-t border-line-soft pt-3">
            <h3 className="text-sm font-semibold text-ink">
              Answered ({answered.length}) <span className="font-normal text-muted">· not in the client message</span>
            </h3>
            <ul className="flex flex-col gap-1">
              {answered.map((q) => (
                <li key={q.id} className="text-[15px] text-muted">
                  <span className="font-mono text-xs font-medium text-teal">ANSWERED IN {q.answeredIn}</span> {q.text}
                </li>
              ))}
            </ul>
          </div>
        )}
        {adding ? (
          <AddForm
            label="New question"
            button="Add"
            placeholder="Type a question for the client…"
            autoFocus
            onAdd={(text) => {
              dispatch({ type: "addQuestion", text });
              setAdding(false);
            }}
          />
        ) : (
          <button
            type="button"
            className="inline-flex min-h-11 items-center justify-center rounded-lg border border-dashed border-missing font-medium text-ink hover:bg-field"
            onClick={() => setAdding(true)}
          >
            + Add question
          </button>
        )}
        <CopyButton
          primary
          label={`Copy client message (${included})`}
          getText={() => clientMessage(doc)}
          onCopied={onMessageCopied}
        />
      </div>
    </section>
  );
}

/** The (i) text on Addressed and Settled: one sentence, then the real numbers as a worked example. */
export function scoreTip(kind: "addressed" | "settled", { num, den }: { num: number; den: number }): string {
  return kind === "addressed"
    ? `Decisions this project needs that the client mentioned at all, clear or not. ${num} of ${den}: the client mentioned ${num} of the ${den} decisions a site like this needs.`
    : `Decisions stated clearly enough to build from; unclear ones don’t count. ${num} of ${den}: ${num} of the ${den} decisions are settled.`;
}

function Score({ value, caption, tip, tone }: { value: string; caption: string; tip: string; tone: string }) {
  const [name, ...rest] = caption.split(" · ");
  return (
    <div className="flex items-center gap-3">
      <span className={`font-display text-[34px] leading-none font-extrabold ${tone}`}>{value}</span>
      <span className="flex items-center text-sm text-body">
        <span>
          <span className="font-semibold text-ink">{name}</span>
          <br />
          {rest.join(" · ")}
        </span>
        <InfoTip label={`About ${name}`}>{tip}</InfoTip>
      </span>
    </div>
  );
}

/** The Review tab (steps 1–2). The client reply has its own tab (ReplyScreen). */
export function ReviewScreen({
  result,
  doc,
  dispatch,
  replySentences = [],
  onMessageCopied,
  onChooseYou,
  proposals,
  onOpenProposal,
}: {
  result: AnalyzeResponse;
  doc: BriefDoc;
  dispatch: Dispatch;
  /** Reply sentences (R…), so accepted reply evidence in the trace can show its words. */
  replySentences?: readonly Sentence[];
  /** The client message was copied (step 2 done). */
  onMessageCopied?: () => void;
  /** A chat's "Which one is you?" choice: analyses again with that speaker as the freelancer. */
  onChooseYou?: (name: string) => Promise<void>;
  /** The reply's proposals, coloured in the client's message (pending or kept open, confirmations). */
  proposals?: readonly Proposal[];
  /** Opens a proposal on the Client reply tab. */
  onOpenProposal?: (id: string) => void;
}) {
  const count = (status: BriefItem["status"]) => result.items.filter((i) => i.status === status).length;
  const missing = result.checklist.filter((r) => r.state === "Missing").length;
  const review = result.meta.reviewStatus;
  const byId = new Map(result.items.map((i) => [i.id, i]));
  const neverMentioned = result.checklist.filter((r) => r.state === "Missing").map((r) => decisionName(r.decision, byId.get(r.itemIds[0] ?? "")?.label));
  const { coverage, resolution } = result;

  return (
    <SourceProvider>
      <div className="flex flex-col gap-5">
        <section aria-label="Summary" className="flex flex-col gap-3 border-b border-line pb-4">
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <div data-tour="scores" className="flex flex-wrap items-center gap-x-8 gap-y-3">
              <Score
                value={`${coverage.num}/${coverage.den}`}
                caption="Addressed · decisions the client mentioned"
                tip={scoreTip("addressed", coverage)}
                tone="text-teal"
              />
              <Score
                value={`${resolution.num}/${resolution.den}`}
                caption="Settled · decisions clear enough to build"
                tip={scoreTip("settled", resolution)}
                tone="text-ink"
              />
            </div>
            <ul aria-label="Item counts" className="flex flex-wrap gap-2">
              <li><Pill tone="confirmed">{count("Confirmed")} Confirmed</Pill></li>
              <li><Pill tone="unclear">{count("Unclear")} Unclear</Pill></li>
              <li><Pill tone="missing">{missing} Missing</Pill></li>
              <li><Pill tone="out">{count("OutOfScope")} Out of scope</Pill></li>
            </ul>
          </div>
          {review === "disabled" && (
            <p role="status" className="rounded-lg border border-line bg-white px-4 py-3 text-sm text-body">
              AI review is off: Confirmed items haven’t been double-checked.
            </p>
          )}
          {(review === "failed" || review === "skipped_retry") && (
            <p role="status" className="rounded-lg border border-unclear-line bg-unclear-bg px-4 py-3 text-sm text-unclear-fg">
              AI review didn’t run; confirmed items are marked Unclear until you check them.
            </p>
          )}
        </section>

        {/* The client's message on top, full width; then the sorted items and the questions side by side (stacked on phones). */}
        {result.chat && !result.chat.auto && onChooseYou && <SpeakerChoice chat={result.chat} onChoose={onChooseYou} />}
        <ClientMessage
          sentences={result.sentences}
          replySentences={replySentences}
          items={result.items}
          missing={neverMentioned}
          legend={<StatusLegend />}
          proposals={proposals}
          onOpenProposal={onOpenProposal}
        />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-7">
          <Trace result={result} />
          <Questions doc={doc} result={result} dispatch={dispatch} onMessageCopied={onMessageCopied} />
        </div>

        {/* Technical detail, last on the page: small and muted. */}
        <footer className="pt-2 font-mono text-[11px] text-muted">
          {result.meta.precomputed ? (
            // The example's committed result: no request was sent, so no timing to show.
            <>
              Model: {PRECOMPUTED_LABEL} ({result.meta.model}) · AI review: {REVIEW_STATUS_NAMES[review]}
            </>
          ) : (
            <>
              Model: {result.meta.model} · {result.meta.ms} ms{result.meta.retries ? ` (${retryCount(result.meta.retries)})` : ""}
              {result.meta.cached && " · cached"} · AI
              review: {REVIEW_STATUS_NAMES[review]}
              {result.meta.reviewMs !== null &&
                ` (${result.meta.reviewMs} ms${result.meta.reviewRetries ? `, ${retryCount(result.meta.reviewRetries)}` : ""})`}
            </>
          )}
        </footer>
      </div>
    </SourceProvider>
  );
}
