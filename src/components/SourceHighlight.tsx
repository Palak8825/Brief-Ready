"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Span } from "@/lib/clause";
import { segmentSentence, sentenceHit } from "@/lib/highlight";
import type { Sentence } from "@/lib/sentences";

/** What is highlighted in the Source panel; empty spans mean "nothing supports this". */
interface Highlight {
  key: string;
  spans: Span[];
}

interface HighlightApi {
  active: Highlight | null;
  toggle: (key: string, spans: Span[]) => void;
}

const HighlightContext = createContext<HighlightApi | null>(null);

function useHighlight(): HighlightApi {
  const api = useContext(HighlightContext);
  if (!api) throw new Error("SourceButton and SourcePanel need a SourceProvider");
  return api;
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

  const toggle = (key: string, spans: Span[]) => setActive((cur) => (cur?.key === key ? null : { key, spans }));

  return <HighlightContext.Provider value={{ active, toggle }}>{children}</HighlightContext.Provider>;
}

/** "S2" (or "No source"): shows where a line comes from in the Source panel. */
export function SourceButton({ sourceKey, spans, label }: { sourceKey: string; spans: Span[]; label: string }) {
  const { active, toggle } = useHighlight();
  const pressed = active?.key === sourceKey;
  return (
    <button
      type="button"
      data-source-trigger
      aria-pressed={pressed}
      title={spans.length ? "Show the client's words" : "No client sentence supports this"}
      className={`rounded border px-1 font-mono text-xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 ${
        pressed ? "border-yellow-600 bg-yellow-200" : "text-gray-600"
      }`}
      onClick={() => toggle(sourceKey, spans)}
    >
      {label}
    </button>
  );
}

export function SourcePanel({ sentences }: { sentences: readonly Sentence[] }) {
  const { active } = useHighlight();
  const firstMark = useRef<HTMLElement | null>(null);

  useEffect(() => {
    firstMark.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active]);

  const spans = active?.spans ?? [];
  // The first highlighted quote is the one scrolled into view.
  const firstHitId = sentences.find((s) => sentenceHit(s, spans))?.id;

  return (
    <aside
      data-source-panel
      aria-label="Source"
      className="flex flex-col gap-2 self-start rounded border p-3 lg:sticky lg:top-4 lg:max-h-[90vh] lg:overflow-auto"
    >
      <h2 className="font-semibold">Source</h2>
      <p aria-live="polite" className="text-sm text-gray-600">
        {active && spans.length === 0 ? "No client sentence supports this" : ""}
      </p>
      <ol className="flex flex-col gap-1">
        {sentences.map((s) => {
          const hit = sentenceHit(s, spans);
          const segments = segmentSentence(s, spans);
          const firstQuote = s.id === firstHitId ? segments.findIndex((seg) => seg.quote) : -1;
          return (
            <li key={s.id} className={`rounded px-1 ${hit ? "bg-yellow-50" : ""}`}>
              <span className="mr-2 font-mono text-sm text-gray-500">{s.id}</span>
              {segments.map((seg, i) =>
                seg.quote ? (
                  <mark key={i} ref={i === firstQuote ? firstMark : undefined} className="rounded bg-yellow-300 px-0.5">
                    {seg.text}
                  </mark>
                ) : (
                  <span key={i}>{seg.text}</span>
                ),
              )}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
