"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { monoLabel } from "@/components/ui";
import type { Span } from "@/lib/clause";
import { segmentMarked, sentenceHit } from "@/lib/highlight";
import { isFreelancerLine, type Sentence } from "@/lib/sentences";

/**
 * What is highlighted: quote spans in the Source panel (empty = "nothing
 * supports this") and the trace entries to outline (item ids, "decision:x").
 */
export interface Highlight {
  key: string;
  spans: Span[];
  targets: string[];
  /** Set by a click on the client's message: the message doesn't scroll to itself, the item row is scrolled to instead. */
  origin?: "message";
}

interface HighlightApi {
  active: Highlight | null;
  toggle: (next: Highlight) => void;
}

const HighlightContext = createContext<HighlightApi | null>(null);

function useHighlight(): HighlightApi {
  const api = useContext(HighlightContext);
  if (!api) throw new Error("SourceButton and SourcePanel need a SourceProvider");
  return api;
}

/** The highlight, or null outside a SourceProvider (the landing preview: static, nothing to point at). */
export function useOptionalHighlight(): HighlightApi | null {
  return useContext(HighlightContext);
}

/** True when the active highlight points at this trace entry. */
export function useIsTarget(...ids: string[]): boolean {
  const { active } = useHighlight();
  return !!active && ids.some((id) => active.targets.includes(id));
}

/** True while any source chip or question is highlighted. */
export function useHasHighlight(): boolean {
  return useHighlight().active !== null;
}

export function SourceProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<Highlight | null>(null);

  // Clicking anywhere else, or Escape, clears the highlight.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest("[data-source-trigger], [data-source-panel]")) return;
      setActive(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActive(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const toggle = (next: Highlight) => setActive((cur) => (cur?.key === next.key ? null : next));

  return <HighlightContext.Provider value={{ active, toggle }}>{children}</HighlightContext.Provider>;
}

/** "S2" (or "No source"): shows the client's words in the Source panel and outlines the trace entry. */
export function SourceButton({
  sourceKey,
  spans,
  label,
  targets = [],
  describe,
  compact = false,
}: {
  sourceKey: string;
  spans: Span[];
  label: string;
  targets?: string[];
  /** What the button points at, for screen readers. */
  describe?: string;
  /** The Review tab's compact rows: a smaller target with a fine pointer; still 44px on touch. */
  compact?: boolean;
}) {
  const { active, toggle } = useHighlight();
  const pressed = active?.key === sourceKey;
  const what = describe ? ` for ${describe}` : "";
  return (
    <button
      type="button"
      data-source-trigger
      aria-pressed={pressed}
      aria-label={spans.length ? `Show the client's words${what} (${label})` : `No client sentence${what}`}
      className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2 font-mono text-[13px] font-medium ${compact ? "pointer-fine:min-h-7 pointer-fine:min-w-8 pointer-fine:px-1.5" : ""} ${
        pressed ? "bg-teal text-white" : "text-teal hover:bg-source-active"
      }`}
      onClick={() => toggle({ key: sourceKey, spans, targets })}
    >
      {label}
    </button>
  );
}

export function SourcePanel({
  sentences,
  wavy,
  replySentences = [],
  compact = false,
}: {
  sentences: readonly Sentence[];
  wavy: readonly Span[];
  /** Client replies (R…), in their own offset range after the request. */
  replySentences?: readonly Sentence[];
  /** The Client reply tab's side panel: smaller, no number, not a Review tour anchor. */
  compact?: boolean;
}) {
  const { active } = useHighlight();
  const firstMark = useRef<HTMLElement | null>(null);

  useEffect(() => {
    firstMark.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active]);

  const spans = active?.spans ?? [];
  // The first highlighted quote is the one scrolled into view.
  const firstHitId = [...sentences, ...replySentences].find((s) => sentenceHit(s, spans))?.id;

  const list = (items: readonly Sentence[], label: string) => (
    <ol aria-label={label} className="flex flex-col">
      {items.map((s) => {
        const hit = sentenceHit(s, spans);
        const segments = segmentMarked(s, spans, wavy);
        const firstQuote = s.id === firstHitId ? segments.findIndex((seg) => seg.quote) : -1;
        // A chat's freelancer line: context only, shown muted and labelled "You".
        const own = isFreelancerLine(s);
        return (
          <li
            key={s.id}
            className={`flex gap-3 rounded-lg px-3 leading-relaxed break-words ${compact ? "py-2 text-[15px]" : "py-3.5 text-[16px]"} ${hit ? "bg-source-active" : ""} ${own ? "text-muted" : ""}`}
          >
            <span className={`shrink-0 font-mono text-[13px] leading-7 ${hit ? "font-medium text-teal" : "text-muted"}`}>
              {s.id}
              {own && (
                <span className="ml-1.5 font-sans text-[12px] tracking-normal" title="Your own line: context only, never a requirement">
                  You
                </span>
              )}
            </span>
            <span className="min-w-0">
              {segments.map((seg, i) => {
                const cls = seg.wavy ? "wavy" : undefined;
                return seg.quote ? (
                  <mark
                    key={i}
                    ref={i === firstQuote ? firstMark : undefined}
                    className={`rounded-sm bg-mark px-0.5 text-ink ${cls ?? ""}`}
                  >
                    {seg.text}
                  </mark>
                ) : (
                  <span key={i} className={cls}>
                    {seg.text}
                  </span>
                );
              })}
            </span>
          </li>
        );
      })}
    </ol>
  );

  return (
    <section data-source-panel data-tour={compact ? undefined : "source"} aria-labelledby="source-heading" className="flex min-w-0 flex-col gap-3">
      <h2 id="source-heading" className={`${monoLabel} text-muted`}>
        {compact ? "Client's message · request and replies" : "01 / Client's message"}
      </h2>
      <div className="rounded-xl border border-line bg-white p-2">
        <p aria-live="polite" className="px-3 pt-2 text-sm text-muted empty:hidden">
          {active && spans.length === 0 ? "No client sentence supports this." : ""}
        </p>
        {list(sentences, "Client request")}
        {replySentences.length > 0 && (
          <>
            <h3 className="mt-2 border-t border-line-soft px-3 pt-3 font-mono text-[13px] font-medium tracking-[0.08em] text-teal uppercase">
              Client reply
            </h3>
            {list(replySentences, "Client reply")}
          </>
        )}
      </div>
      <p className="text-sm leading-relaxed text-muted">
        {compact ? "Click a source (S2, R1…) on a card to see its words here." : "Click any item to see the exact words it came from. Wavy lines mark vague or tentative wording."}
      </p>
    </section>
  );
}
