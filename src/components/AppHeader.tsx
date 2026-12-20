"use client";

import { useState } from "react";
import { Wordmark } from "@/components/ui";
import type { BriefDoc } from "@/lib/brief-doc";

export type View = "review" | "brief";

/** The project's name: the first project overview line, as the user may have edited it. */
export function projectName(doc: BriefDoc): string {
  return doc.lines.find((l) => l.section === "overview" && !l.hidden)?.text ?? "Untitled project";
}

const TABS: [View, string][] = [
  ["review", "Review"],
  ["brief", "Brief"],
];

/** Dark top bar: wordmark, project, Review | Brief, and New request (confirmed when there are edits). */
export function AppHeader({
  project,
  view,
  onView,
  hasEdits,
  onNewRequest,
  onHowItWorks,
}: {
  project: string;
  view: View;
  onView: (view: View) => void;
  hasEdits: boolean;
  onNewRequest: () => void;
  /** Replays the guided tour. */
  onHowItWorks?: () => void;
}) {
  const [confirming, setConfirming] = useState(false);

  return (
    <header className="on-dark bg-header text-paper print:hidden">
      <div className="mx-auto flex w-full max-w-[1360px] flex-wrap items-center gap-x-6 gap-y-2 px-[3%] py-3">
        <Wordmark size="md" dark />
        <span className="hidden min-w-0 flex-1 truncate text-base text-header-text sm:block">{project}</span>
        <nav aria-label="View" className="order-last flex w-full gap-1 rounded-lg bg-header-2 p-1 sm:order-none sm:w-auto">
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              className={`min-h-11 flex-1 rounded-md px-[18px] font-medium sm:flex-none ${
                view === id ? "bg-paper font-semibold text-ink" : "text-header-text hover:text-paper"
              }`}
              onClick={() => onView(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 sm:ml-0">
          {onHowItWorks && !confirming && (
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 font-medium text-header-text hover:bg-header-2 hover:text-paper"
              onClick={onHowItWorks}
            >
              <span aria-hidden className="inline-flex size-6 items-center justify-center rounded-full border border-current font-mono text-sm">
                ?
              </span>
              How it works
            </button>
          )}
          {confirming ? (
            <span role="group" aria-label="Confirm new request" className="flex flex-wrap items-center gap-2 text-sm">
              <span>Clear the request, brief and your edits?</span>
              <button
                type="button"
                className="min-h-11 rounded-lg bg-paper px-3 font-semibold text-ink"
                onClick={() => {
                  setConfirming(false);
                  onNewRequest();
                }}
              >
                Yes, clear
              </button>
              <button
                type="button"
                className="min-h-11 rounded-lg border border-header-line px-3"
                onClick={() => setConfirming(false)}
              >
                Cancel
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="min-h-11 rounded-lg border border-header-line px-4 font-medium hover:bg-header-2"
              onClick={() => (hasEdits ? setConfirming(true) : onNewRequest())}
            >
              New request
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
