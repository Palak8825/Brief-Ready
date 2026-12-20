"use client";

import { useEffect, useState, type ReactNode } from "react";
import { btnPrimary, btnSecondary, monoLabel, Wordmark } from "@/components/ui";
import { MAX_REQUEST_CHARS, MIN_REQUEST_CHARS } from "@/lib/limits";

const STAGES = ["Extracting requirements…", "Checking evidence…", "Reviewing…", "Preparing brief…"];
/** When each stage starts, in ms. Time-based: the API reports nothing until it is done. */
const STAGE_AT = [0, 1200, 2200, 3200];

/** Cycles through the stages from the moment it mounts; the last one stays. */
function LoadingStage() {
  const [stage, setStage] = useState(0);
  useEffect(() => {
    const timers = STAGE_AT.slice(1).map((ms, i) => setTimeout(() => setStage(i + 1), ms));
    return () => timers.forEach(clearTimeout);
  }, []);
  return (
    <p role="status" aria-live="polite" className="flex items-center gap-3 text-body">
      <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-teal" />
      {STAGES[stage]}
    </p>
  );
}

const STEPS: [string, string, string][] = [
  ["01", "Paste", "the request exactly as it arrived."],
  ["02", "Review", "Confirmed, Unclear and Missing, each beside its source."],
  ["03", "Send", "the questions, then edit and copy the brief."],
  ["04", "Match their reply", "· paste the client’s answer, accept updates one by one."],
];

const PRINCIPLES: [string, string][] = [
  ["Every claim has a source", "An item is only Confirmed if its exact words are in the message and pass the checks."],
  ["Gaps made visible", "A website checklist lists the decisions the client never mentioned."],
  ["You stay in control", "Edit anything. Your additions are tagged, never shown as the client’s."],
];

export function InputScreen({
  text,
  onTextChange,
  onExample,
  onAnalyze,
  loading,
  error,
  notice,
}: {
  text: string;
  onTextChange: (text: string) => void;
  onExample: () => void;
  onAnalyze: () => void;
  loading: boolean;
  error: string | null;
  notice?: ReactNode;
}) {
  const length = text.trim().length;
  const tooShort = length > 0 && length < MIN_REQUEST_CHARS;
  const canAnalyze = !loading && length >= MIN_REQUEST_CHARS && text.length <= MAX_REQUEST_CHARS;

  return (
    <div className="mx-auto flex w-full max-w-[1180px] flex-col px-[5%] pb-16 break-words">
      <header className="flex flex-wrap items-baseline gap-x-5 gap-y-1 border-b border-line py-6">
        <Wordmark />
        <span className="font-mono text-[13px] tracking-[0.12em] text-muted">EVIDENCE-BACKED PROJECT BRIEFS</span>
      </header>

      {notice}

      <div className="flex flex-wrap gap-x-14 gap-y-10 pt-12">
        <section className="flex min-w-0 flex-[1_1_380px] flex-col gap-6">
          <p className={`${monoLabel} text-teal`}>For freelancers and small studios</p>
          <h1 className="font-display text-[40px] leading-[1.08] font-extrabold tracking-[-0.03em] text-ink sm:text-[52px]">
            Paste the client’s message. Get a brief you can defend.
          </h1>
          <p className="text-[19px] leading-relaxed text-body">
            BriefReady separates what the client actually said from what’s unclear or missing, quotes the source for
            every item, and drafts the questions to send back.
          </p>
          <ol className="flex flex-col gap-3">
            {STEPS.map(([n, verb, rest]) => (
              <li key={n} className="flex gap-4 text-[17px] text-body">
                <span className="font-mono text-sm leading-7 font-medium text-teal">{n}</span>
                <span>
                  <strong className="font-semibold text-ink">{verb}</strong> {rest}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section className="flex min-w-0 flex-[1.25_1_460px] flex-col gap-4">
          <div className="flex flex-col gap-4 rounded-xl border border-line bg-white p-5 shadow-[0_1px_2px_rgba(32,43,42,0.06)] sm:p-7">
            <label htmlFor="request" className={`${monoLabel} text-ink`}>
              Client request
            </label>
            <textarea
              id="request"
              className="min-h-56 w-full resize-y rounded-lg border border-line-strong bg-field p-4 text-[17px] leading-relaxed text-ink placeholder:text-missing disabled:opacity-60"
              value={text}
              maxLength={MAX_REQUEST_CHARS}
              disabled={loading}
              aria-describedby="request-count request-privacy"
              onChange={(e) => onTextChange(e.target.value)}
              placeholder="Paste the client’s WhatsApp message, email or call notes here…"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p id="request-count" className="font-mono text-[13px] text-muted">
                {text.length} / {MAX_REQUEST_CHARS}
                {tooShort && ` · at least ${MIN_REQUEST_CHARS} needed`}
              </p>
              <div className="flex flex-wrap gap-3">
                <button type="button" className={btnSecondary} onClick={onExample} disabled={loading}>
                  Try an example
                </button>
                <button type="button" className={btnPrimary} onClick={onAnalyze} disabled={!canAnalyze}>
                  Analyze request <span aria-hidden>→</span>
                </button>
              </div>
            </div>
            <p className="-mt-2 text-sm text-muted sm:text-right">
              See a real client message turned into a brief in about 3 seconds.
            </p>
            {loading && <LoadingStage />}
            <p id="request-privacy" className="border-t border-line-soft pt-4 text-sm leading-relaxed text-muted">
              Your text is sent to Google Gemini (free tier) for processing and may be used by Google to improve its
              products. Don’t paste confidential details.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-out-line bg-out-card px-5 py-4 text-out-fg"
            >
              <span>{error}</span>
              <button type="button" className={`${btnSecondary} min-h-11`} onClick={onAnalyze} disabled={!canAnalyze}>
                Retry
              </button>
            </div>
          )}
        </section>
      </div>

      <ul className="mt-14 flex flex-wrap gap-x-10 gap-y-6 border-t border-line pt-8">
        {PRINCIPLES.map(([title, body]) => (
          <li key={title} className="flex min-w-0 flex-[1_1_260px] flex-col gap-1.5">
            <h2 className="font-display text-lg font-bold text-ink">{title}</h2>
            <p className="text-[15px] leading-relaxed text-body">{body}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
