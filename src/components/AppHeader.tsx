"use client";

import Link from "next/link";
import { Wordmark } from "@/components/ui";
import { projectName } from "@/lib/brief-doc";

export { projectName };
import type { View } from "@/lib/steps";

export type { View };

/** The three tabs, in step-bar order. */
const TABS: [View, string][] = [
  ["review", "Review"],
  ["reply", "Client reply"],
  ["brief", "Brief"],
];

/** "Client reply · 2" while updates wait for a decision. */
export const tabLabel = (view: View, label: string, pending: number) => (view === "reply" && pending > 0 ? `${label} · ${pending}` : label);

/** Dark top bar: wordmark, project, the three tabs, My briefs, How it works and New request (keeps this brief). */
export function AppHeader({
  project,
  view,
  onView,
  onNewRequest,
  onHowItWorks,
  pendingReplies = 0,
  briefCount = 0,
}: {
  project: string;
  view: View;
  onView: (view: View) => void;
  onNewRequest: () => void;
  /** Replays the guided tour. */
  onHowItWorks?: () => void;
  /** Proposed updates waiting for a decision: the Client reply tab's badge. */
  pendingReplies?: number;
  /** Saved briefs in this browser: the "My briefs" link's count. */
  briefCount?: number;
}) {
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
              data-tour={id === "reply" ? "tab-reply" : undefined}
              className={`min-h-11 flex-1 rounded-md px-2 text-[15px] font-medium whitespace-nowrap sm:flex-none sm:px-[18px] sm:text-base ${
                view === id ? "bg-paper font-semibold text-ink" : "text-header-text hover:text-paper"
              }`}
              onClick={() => onView(id)}
            >
              {tabLabel(id, label, pendingReplies)}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-2 sm:ml-0">
          <Link
            href="/briefs"
            className="inline-flex min-h-11 items-center rounded-lg px-3 font-medium whitespace-nowrap text-header-text hover:bg-header-2 hover:text-paper"
          >
            My briefs{briefCount > 0 && ` (${briefCount})`}
          </Link>
          {onHowItWorks && (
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
          {/* Nothing is lost: the brief stays on My briefs, so no confirmation. Delete there is the only destructive action. */}
          <button
            type="button"
            className="min-h-11 rounded-lg border border-header-line px-4 font-medium whitespace-nowrap hover:bg-header-2"
            onClick={onNewRequest}
          >
            New request
          </button>
        </div>
      </div>
    </header>
  );
}
