"use client";

import { useRef, useState } from "react";

/** Copies text; shows "Copied", or a selectable textarea when the clipboard is unavailable. */
export function CopyButton({ label, getText }: { label: string; getText: () => string }) {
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
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <button type="button" className="rounded border px-3 py-1" onClick={copy}>
          {label}
        </button>
        <span aria-live="polite" className="text-sm text-green-700">
          {copied ? "Copied" : ""}
        </span>
      </div>
      {fallback !== null && (
        <div className="flex flex-col gap-1">
          <p role="alert" className="text-sm text-red-700">
            Couldn&apos;t copy automatically. Select the text below and copy it.
          </p>
          <textarea
            readOnly
            aria-label={`${label} text`}
            className="min-h-40 rounded border p-2 font-mono text-sm"
            value={fallback}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button type="button" className="self-start rounded border px-2 py-0.5 text-sm" onClick={() => setFallback(null)}>
            Close
          </button>
        </div>
      )}
    </div>
  );
}
