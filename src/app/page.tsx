"use client";

import { useState } from "react";
import { AnalysisResults } from "@/components/AnalysisResults";
import { MAX_REQUEST_CHARS, MIN_REQUEST_CHARS } from "@/lib/limits";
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

export default function Home() {
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalyzeResponse | null>(null);

  const length = text.trim().length;
  const canAnalyze = !loading && length >= MIN_REQUEST_CHARS && text.length <= MAX_REQUEST_CHARS;

  async function analyze() {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      setResult(await requestAnalysis(text));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong, try again");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">BriefReady</h1>

      <div className="flex flex-col gap-2">
        <label htmlFor="request" className="font-semibold">
          Client request
        </label>
        <textarea
          id="request"
          className="min-h-40 rounded border p-2"
          value={text}
          maxLength={MAX_REQUEST_CHARS}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste the client's message here…"
        />
        <p className="text-sm text-gray-500">
          Text is sent to Google Gemini (free tier) for processing and may be used by Google to
          improve its products. Don&apos;t paste confidential details.
        </p>
        <p className="text-sm text-gray-500">
          {text.length}/{MAX_REQUEST_CHARS} characters
          {length > 0 && length < MIN_REQUEST_CHARS && ` · at least ${MIN_REQUEST_CHARS} needed`}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            className="rounded border px-3 py-1"
            onClick={() => setText(EXAMPLE)}
            disabled={loading}
          >
            Try an example
          </button>
          <button
            type="button"
            className="rounded border bg-black px-3 py-1 text-white disabled:opacity-40"
            onClick={analyze}
            disabled={!canAnalyze}
          >
            Analyze
          </button>
        </div>
      </div>

      {loading && <p aria-live="polite">Extracting requirements…</p>}

      {error && (
        <div role="alert" className="flex items-center gap-3 rounded border border-red-400 p-3 text-red-700">
          <span>{error}</span>
          <button type="button" className="rounded border px-2 py-0.5" onClick={analyze} disabled={!canAnalyze}>
            Retry
          </button>
        </div>
      )}

      {result && <AnalysisResults result={result} />}
    </main>
  );
}
