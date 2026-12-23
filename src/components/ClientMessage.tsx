"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useOptionalHighlight } from "@/components/SourceHighlight";
import { monoLabel } from "@/components/ui";
import { replyToneSpans, segmentToned, toneSpans, type MessageTone, type ToneSpan } from "@/lib/highlight";
import type { Proposal } from "@/lib/reply";
import { isFreelancerLine, type Sentence } from "@/lib/sentences";
import type { BriefItem } from "@/lib/status";

/** Each status has its own colour and underline style, so it reads without colour too. */
export const TONE_CLASS: Record<MessageTone, string> = {
  confirmed: "bg-ok-bg/60 underline decoration-ok-fg decoration-2 underline-offset-4",
  unclear: "bg-unclear-bg/60 underline decoration-unclear-fg decoration-wavy decoration-1 underline-offset-4",
  out: "bg-out-bg/60 underline decoration-out-fg decoration-dashed decoration-2 underline-offset-4",
  /** An original quote a reply replaced: kept visible, greyed and struck. */
  replaced: "bg-transparent text-muted line-through decoration-muted decoration-1",
};
const TONE_NAME: Record<MessageTone, string> = { confirmed: "Confirmed", unclear: "Unclear", out: "Out of scope", replaced: "Replaced" };

/** The id of an item's row on the Review tab: a click on its words scrolls there. */
export const itemRowId = (itemId: string) => `review-item-${itemId}`;

/** The id of a proposal's card on the Client reply tab: a click on its reply words opens it. */
export const proposalCardId = (proposalId: string) => `proposal-${proposalId}`;

const smooth = () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Sentences grouped into blocks: one per chat message (so "You" lines stand apart), one for a plain message. */
function blocks(sentences: readonly Sentence[]): Sentence[][] {
  const out: Sentence[][] = [];
  for (const s of sentences) {
    const last = out.at(-1);
    if (last && last[0].message === s.message && isFreelancerLine(last[0]) === isFreelancerLine(s)) last.push(s);
    else out.push([s]);
  }
  return out;
}

/**
 * The client's message, full width, with every verified quote coloured by its
 * item's status (toneSpans: exact offsets only, never a guess; "You" lines
 * never). On the Review tab a quote is a button that scrolls to its item, and
 * the item (or question) the visitor picked pulses here. Without a
 * SourceProvider (the landing preview) it is static.
 */
export function ClientMessage({
  sentences,
  replySentences = [],
  items,
  missing = [],
  title = "01 / Client's message",
  collapsible = true,
  legend,
  proposals = [],
  onOpenProposal,
}: {
  sentences: readonly Sentence[];
  replySentences?: readonly Sentence[];
  items: readonly BriefItem[];
  /** Missing decisions, by name: "Never mentioned: …". */
  missing?: readonly string[];
  title?: string;
  /** At most ~35vh, scrollable, with "Show full message". */
  collapsible?: boolean;
  /** Beside the heading: the Review tab's one-line status legend. */
  legend?: ReactNode;
  /** The reply's proposals: pending or kept open (amber) and confirmations (green) are coloured in the reply. */
  proposals?: readonly Proposal[];
  /** Opens a proposal on the Client reply tab. */
  onOpenProposal?: (id: string) => void;
}) {
  const api = useOptionalHighlight();
  const active = api?.active ?? null;
  const all = [...sentences, ...replySentences];
  const spans = [...toneSpans(all, items), ...replyToneSpans(all, proposals, items)];
  const lit = active?.spans ?? [];
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const firstLit = useRef<HTMLElement | null>(null);
  const keepFirst = (el: HTMLElement | null) => {
    firstLit.current = el;
  };

  // "Show full message" only when the message is taller than the box.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !collapsible) return;
    const measure = () => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [collapsible]);

  // An item or question was picked: its words scroll into view (inside the box too), unless the click came from here.
  useEffect(() => {
    if (active && active.origin !== "message") firstLit.current?.scrollIntoView({ block: "nearest", behavior: smooth() ? "smooth" : "auto" });
  }, [active]);

  function pick(span: ToneSpan) {
    if (!api) return;
    const link = span.link ?? { kind: "item", id: span.itemId };
    if (link.kind === "proposal") return onOpenProposal?.(link.id);
    // A replaced quote: the line that replaced it lights up and scrolls into view here.
    if (link.kind === "line") return api.toggle({ key: `line:${span.itemId}`, spans: [link.span], targets: [] });
    const key = `item:${link.id}`;
    if (active?.key !== key) api.toggle({ key, spans: [{ start: span.start, end: span.end }], targets: [link.id], origin: "message" });
    document.getElementById(itemRowId(link.id))?.scrollIntoView({ block: "center", behavior: smooth() ? "smooth" : "auto" });
  }

  function describe(span: ToneSpan, text: string) {
    const link = span.link;
    if (link?.kind === "line") return `Replaced by ${link.sentenceId}: “${text}”. Show the replacing line`;
    if (link?.kind === "proposal") return `${TONE_NAME[span.tone]}: “${text}”. Open its proposal on the Client reply tab`;
    return `${TONE_NAME[span.tone]}: “${text}”. Show its item`;
  }

  // The first highlighted words are the ones scrolled into view.
  const firstLitId = all.find((s) => lit.some((x) => x.start < s.end && x.end > s.start))?.id;
  const sentence = (s: Sentence) => {
    const own = isFreelancerLine(s);
    // "You" lines: context only, grey, never coloured.
    const segments = segmentToned(s, own ? [] : spans, lit);
    const firstIdx = s.id === firstLitId ? segments.findIndex((x) => x.active) : -1;
    return (
      <span key={s.id} data-sentence={s.id}>
        <span className="mr-1 font-mono text-[11px] text-muted select-none">{s.id}</span>
        {segments.map((seg, i) => {
          const ref = i === firstIdx ? keepFirst : undefined;
          const glow = seg.active ? `span-pulse bg-mark` : "";
          if (!seg.tone || !seg.itemId) {
            return seg.active ? (
              <mark key={`${i}-${active?.key}`} ref={ref} className={`scroll-my-24 rounded-sm text-ink ${glow}`}>
                {seg.text}
              </mark>
            ) : (
              <span key={i}>{seg.text}</span>
            );
          }
          const span = spans.find((x) => x.itemId === seg.itemId)!;
          const replaced = span.link?.kind === "line" ? span.link : null;
          const cls = `scroll-my-24 rounded-sm box-decoration-clone ${replaced ? "" : "text-ink"} ${TONE_CLASS[seg.tone]} ${glow}`;
          // "replaced by R1" once, after the quote's last piece; inline-block so the strike doesn't run through it.
          const tag =
            replaced && segments[i + 1]?.itemId !== seg.itemId ? (
              <span data-replaced-by={replaced.sentenceId} className="ml-1 inline-block rounded bg-field px-1 font-mono text-[11px] leading-5 text-muted">
                replaced by {replaced.sentenceId}
              </span>
            ) : null;
          return api ? (
            // A span, not a <button>: Chrome lays a button out as inline-block, so a long quote wouldn't wrap with the text.
            <span
              key={`${i}-${seg.active ? active?.key : ""}`}
              ref={ref}
              role="button"
              tabIndex={0}
              data-source-trigger
              data-span-item={seg.itemId}
              data-tone={seg.tone}
              data-link={span.link?.kind}
              aria-label={describe(span, seg.text)}
              className={`cursor-pointer ${cls}`}
              onClick={() => pick(span)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                pick(span);
              }}
            >
              {seg.text}
              {tag}
            </span>
          ) : (
            <mark key={i} data-span-item={seg.itemId} data-tone={seg.tone} className={cls}>
              {seg.text}
              {tag}
            </mark>
          );
        })}{" "}
      </span>
    );
  };

  const list = (group: readonly Sentence[]) =>
    blocks(group).map((b) => {
      const own = isFreelancerLine(b[0]);
      return (
        <p key={b[0].id} data-own={own || undefined} className={own ? "text-muted" : "text-ink"}>
          {own && (
            <span className="mr-1.5 text-[12px] text-muted" title="Your own line: context only, never a requirement">
              You:
            </span>
          )}
          {b.map(sentence)}
        </p>
      );
    });

  return (
    <section data-source-panel data-tour={api ? "source" : undefined} aria-labelledby={api ? "source-heading" : undefined} className="flex min-w-0 flex-col gap-2">
      {api && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
          <h2 id="source-heading" className={`${monoLabel} text-muted`}>
            {title}
          </h2>
          {legend}
        </div>
      )}
      <div className="rounded-xl border border-line bg-white">
        <div
          ref={box}
          data-message-box
          className={`flex flex-col gap-2 px-4 py-3 text-[16px] leading-7 break-words ${collapsible && !expanded ? "max-h-[35vh] overflow-y-auto" : ""}`}
        >
          {api && (
            <p aria-live="polite" className="text-sm text-muted empty:hidden">
              {active && lit.length === 0 ? "No client sentence supports this." : ""}
            </p>
          )}
          {list(sentences)}
          {replySentences.length > 0 && (
            <>
              <h3 className="border-t border-line-soft pt-2 font-mono text-[12px] font-medium tracking-[0.08em] text-teal uppercase">Client reply</h3>
              {list(replySentences)}
            </>
          )}
        </div>
        {collapsible && (overflows || expanded) && (
          <button
            type="button"
            aria-expanded={expanded}
            className="w-full border-t border-line-soft px-4 py-2 text-left text-sm font-medium text-teal hover:bg-field pointer-coarse:min-h-11"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Show less" : "Show full message"}
          </button>
        )}
      </div>
      {missing.length > 0 && (
        <p data-never-mentioned className="text-sm text-body">
          <span className="font-semibold text-ink">Never mentioned:</span> {missing.join(", ")}
        </p>
      )}
    </section>
  );
}
