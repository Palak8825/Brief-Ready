"use client";

import { useRef, useState } from "react";
import { btnPrimary, btnSecondary } from "@/components/ui";

/** Copies text; shows "Copied", or a selectable textarea when the clipboard is unavailable. */
export function CopyButton({
  label,
  getText,
  primary = false,
  onCopied,
  toast,
}: {
  label: string;
  getText: () => string;
  primary?: boolean;
  /** Called once the text is copied, or shown for copying by hand. */
  onCopied?: () => void;
  /** Shown as a toast at the bottom of the screen instead of "Copied" beside the button. */
  toast?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [fallback, setFallback] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function copy() {
    const text = getText();
    try {
      await navigator.clipboard.writeText(text);
      setFallback(null);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setFallback(text);
    }
    onCopied?.();
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={primary ? `${btnPrimary} min-h-[52px] grow` : btnSecondary} onClick={copy}>
          {label}
        </button>
        {!toast && (
          <span aria-live="polite" className="text-sm font-medium text-teal empty:hidden">
            {copied ? "Copied" : ""}
          </span>
        )}
      </div>
      {toast && (
        // Always in the page, so screen readers announce it when it fills.
        <p
          aria-live="polite"
          data-toast
          className="fixed bottom-6 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-lg bg-ink px-4 py-3 text-[15px] font-medium text-paper shadow-lg empty:hidden print:hidden"
        >
          {copied ? toast : ""}
        </p>
      )}
      {fallback !== null && (
        <div className="flex flex-col gap-1">
          <p role="alert" className="text-sm text-out-fg">
            Couldn&apos;t copy automatically. Select the text below and copy it.
          </p>
          <textarea
            readOnly
            aria-label={`${label} text`}
            className="min-h-40 rounded-lg border border-line-strong bg-field p-3 font-mono text-sm"
            value={fallback}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button type="button" className={`${btnSecondary} min-h-11 self-start`} onClick={() => setFallback(null)}>
            Close
          </button>
        </div>
      )}
    </div>
  );
}
