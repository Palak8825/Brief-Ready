"use client";

import { useState } from "react";
import type { ChatInfo } from "@/lib/speakers";

/**
 * "Which one is you?": shown only for a chat whose speakers don't include
 * "You" or "Me". Picking a name re-runs the analysis with that speaker's
 * lines as context only.
 */
export function SpeakerChoice({ chat, onChoose }: { chat: ChatInfo; onChoose: (name: string) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(name: string) {
    if (busy || name === chat.you) return;
    setBusy(name);
    setError(null);
    try {
      await onChoose(name);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong, try again");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="speaker-choice" className="flex flex-col gap-2 rounded-xl border border-line bg-white px-4 py-3">
      <h2 id="speaker-choice" className="text-[15px] font-medium text-ink">
        Which one is you?
      </h2>
      <p className="text-sm leading-relaxed text-muted">
        This looks like a chat. Your own lines are context only: they never become requirements.
      </p>
      <div role="group" aria-label="Speakers" className="flex flex-wrap gap-2">
        {chat.names.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={chat.you === name}
            disabled={busy !== null}
            onClick={() => void choose(name)}
            className={`min-h-11 rounded-md border px-3 text-[15px] ${
              chat.you === name ? "border-teal bg-teal text-white" : "border-line text-ink hover:bg-source-active"
            } disabled:opacity-60`}
          >
            {name}
          </button>
        ))}
      </div>
      <p aria-live="polite" className="text-sm text-muted empty:hidden">
        {busy ? `Analysing again with ${busy} as you…` : ""}
      </p>
      {error && (
        <p role="alert" className="text-sm text-unclear-fg">
          {error}
        </p>
      )}
    </section>
  );
}
