"use client";

import { btnPrimary, btnSecondary } from "@/components/ui";

/** The one-time offer after the first analysis: bottom right on desktop, full width on phones. */
export function TourOffer({ onStart, onDecline }: { onStart: () => void; onDecline: () => void }) {
  return (
    <section
      aria-label="Tour offer"
      className="fixed inset-x-3 bottom-3 z-40 print:hidden flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white px-4 py-3 shadow-[0_8px_24px_rgba(32,43,42,0.18)] sm:inset-x-auto sm:right-6 sm:bottom-6 sm:max-w-sm"
    >
      <p className="min-w-0 flex-1 basis-48 text-[15px] font-medium text-ink">New here? Take a 30-second tour</p>
      <span className="flex gap-2">
        <button type="button" className={`${btnPrimary} min-h-11`} onClick={onStart}>
          Start
        </button>
        <button type="button" className={`${btnSecondary} min-h-11`} onClick={onDecline}>
          No thanks
        </button>
      </span>
    </section>
  );
}
