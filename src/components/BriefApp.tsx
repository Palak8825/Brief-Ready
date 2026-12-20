"use client";

import { use, useEffect, useMemo, useState } from "react";
import { browser } from "react-dom";
import { AnalysisResults } from "@/components/AnalysisResults";
import { BriefEditor } from "@/components/BriefEditor";
import { InputScreen } from "@/components/InputScreen";
import { SourcePanel, SourceProvider } from "@/components/SourceHighlight";
import { applyEdit, buildBriefDoc, EMPTY_EDITS, type BriefEdits, type EditAction } from "@/lib/brief-doc";
import { browserStorage, clearDraft, loadDraft, saveDraft } from "@/lib/draft";
import type { AnalyzeErrorResponse, AnalyzeResponse } from "@/lib/types";

const EXAMPLE =
  "We need a modern website for our bakery ASAP. Customers should be able to order cakes online for pickup. Maybe a blog later. We don't want online payments, we'll take cash at the counter.";

async function requestAnalysis(text: string): Promise<AnalyzeResponse> {
  const res = await fetch("/api/analyze", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (data as AnalyzeErrorResponse | null)?.error;
    throw new Error(message ?? `Request failed (${res.status}), try again`);
  }
  return data as AnalyzeResponse;
}

/** Renders only in the browser: it restores the draft from localStorage on first render. */
export default function BriefApp() {
  use(browser("The draft is restored from localStorage."));

  const [initial] = useState(() => loadDraft(browserStorage()));
  const [text, setText] = useState(initial?.request ?? "");
  const [result, setResult] = useState<AnalyzeResponse | null>(initial?.analysis ?? null);
  const [edits, setEdits] = useState<BriefEdits>(initial?.edits ?? EMPTY_EDITS);
  const [restored, setRestored] = useState(Boolean(initial && (initial.request || initial.analysis)));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);

  // Autosave: localStorage is the external system being synchronised.
  useEffect(() => {
    saveDraft(browserStorage(), { request: text, analysis: result, edits });
  }, [text, result, edits]);

  const doc = useMemo(() => (result ? buildBriefDoc(result, edits) : null), [result, edits]);

  async function analyze() {
    setLoading(true);
    setError(null);
    try {
      const analysis = await requestAnalysis(text);
      setResult(analysis);
      setEdits(EMPTY_EDITS);
      setRestored(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong, try again");
    } finally {
      setLoading(false);
    }
  }

  function dispatch(action: EditAction) {
    if (!result) return;
    setEdits((prev) => applyEdit(prev, buildBriefDoc(result, prev), action));
  }

  function startOver() {
    clearDraft(browserStorage());
    setText("");
    setResult(null);
    setEdits(EMPTY_EDITS);
    setError(null);
    setRestored(false);
    setConfirmingReset(false);
  }

  const restoredNotice = restored && (
    <p role="status" className="mt-6 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white px-4 py-2 text-body">
      Restored your last draft from this browser.
      <button type="button" className="min-h-11 px-2 font-medium text-teal underline-offset-4 hover:underline" onClick={() => setRestored(false)}>
        Dismiss
      </button>
    </p>
  );

  if (!result || !doc) {
    return (
      <InputScreen
        text={text}
        onTextChange={setText}
        onExample={() => setText(EXAMPLE)}
        onAnalyze={analyze}
        loading={loading}
        error={error}
        notice={restoredNotice}
      />
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-6">
      {restoredNotice}
      {!confirmingReset ? (
        <button type="button" className="self-start rounded border px-3 py-1" onClick={() => setConfirmingReset(true)}>
          Start over
        </button>
      ) : (
        <span role="group" aria-label="Confirm start over" className="flex items-center gap-2">
          Clear the request, brief and your edits?
          <button type="button" className="rounded border border-red-500 px-2 py-0.5 text-red-700" onClick={startOver}>
            Yes, clear
          </button>
          <button type="button" className="rounded border px-2 py-0.5" onClick={() => setConfirmingReset(false)}>
            Cancel
          </button>
        </span>
      )}

      {(result.meta.reviewStatus === "failed" || result.meta.reviewStatus === "skipped_retry") && (
        <p role="status" className="rounded border border-amber-400 p-2 text-amber-800">
          AI review didn&apos;t run; confirmed items are marked Unclear until you check them.
        </p>
      )}

      <SourceProvider>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex min-w-0 flex-col gap-6">
            <BriefEditor doc={doc} dispatch={dispatch} />
            <section className="flex flex-col gap-4 border-t pt-4">
              <h2 className="text-xl font-bold">How this was decided</h2>
              <AnalysisResults result={result} />
            </section>
          </div>
          <SourcePanel sentences={result.sentences} />
        </div>
      </SourceProvider>
    </div>
  );
}
