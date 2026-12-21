"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";

/** Shared look: buttons, pills, labels. All targets are at least 44px tall. */

export const btnPrimary =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-teal px-5 font-semibold text-white hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50";
export const btnSecondary =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border border-line-strong bg-white px-5 font-medium text-ink hover:bg-field disabled:cursor-not-allowed disabled:opacity-50";
/** Small text button for row actions (Edit, Hide, Remove). */
export const btnQuiet =
  "inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-teal underline-offset-4 hover:underline";
/** The same, in the muted colour (Hide, Remove, Delete). */
export const btnMuted =
  "inline-flex min-h-11 items-center rounded-md px-2 text-sm font-medium text-muted underline-offset-4 hover:text-ink hover:underline";
export const monoLabel = "font-mono text-[13px] font-medium tracking-[0.08em] uppercase";

export function Wordmark({ size = "lg", dark = false }: { size?: "lg" | "md"; dark?: boolean }) {
  return (
    <span
      className={`font-display font-extrabold tracking-[-0.02em] ${size === "lg" ? "text-[26px]" : "text-[22px]"} ${
        dark ? "text-paper" : "text-ink"
      }`}
    >
      BriefReady<span className={dark ? "text-rust-light" : "text-rust"}>.</span>
    </span>
  );
}

export type Tone = "confirmed" | "unclear" | "missing" | "out" | "dormant" | "added";

const TONES: Record<Tone, string> = {
  confirmed: "bg-ok-bg text-ok-fg border border-ok-bg",
  unclear: "bg-unclear-bg text-unclear-fg border border-unclear-bg",
  missing: "border border-dashed border-missing text-missing-fg",
  out: "bg-out-bg text-out-fg border border-out-bg",
  dormant: "border border-dashed border-dormant text-muted",
  added: "bg-added-bg text-teal border border-added-bg",
};

export function Pill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full px-3 py-0.5 text-sm font-semibold whitespace-nowrap ${TONES[tone]}`}>
      {children}
    </span>
  );
}

/** "YOUR EDIT": marks text the user changed. */
export function EditTag() {
  return (
    <span className="rounded border border-edit-line px-1.5 py-px font-mono text-xs font-medium tracking-wide text-teal">
      YOUR EDIT
    </span>
  );
}

/** A small (i) button; its text shows on click, hover or focus. */
export function InfoTip({
  label,
  align = "right",
  children,
}: {
  label: string;
  /** Which edge the tooltip lines up with: "left" for a button near the left of the screen. */
  align?: "left" | "right";
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="relative inline-flex" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        className="inline-flex size-11 items-center justify-center rounded-full text-muted hover:text-ink"
        onClick={() => setOpen((o) => !o)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
      >
        <span aria-hidden className="inline-flex size-5 items-center justify-center rounded-full border border-current font-mono text-xs">
          i
        </span>
      </button>
      {open && (
        <span
          role="tooltip"
          id={id}
          className={`absolute top-full ${align === "left" ? "left-0" : "right-0"} z-20 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-lg bg-ink px-3 py-2 text-sm font-normal text-paper shadow-lg`}
        >
          {children}
        </span>
      )}
    </span>
  );
}

/** Text with an Edit button; Enter saves, Escape cancels. */
export function EditableText({
  value,
  label,
  onSave,
  className = "",
  as: Tag = "span",
  actions,
  editValue,
}: {
  value: string;
  label: string;
  onSave: (text: string) => void;
  className?: string;
  /** The element the value is shown in, e.g. h1 for the brief's title. */
  as?: "span" | "h1";
  /** More row actions shown inline after Edit, as "Edit · Remove". */
  actions?: ReactNode;
  /** What the edit box starts with, when it differs from what is shown (empty for "—"). */
  editValue?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  if (draft === null) {
    return (
      <span className="inline-flex flex-wrap items-baseline gap-x-1">
        <Tag className={className}>{value}</Tag>
        <span className="inline-flex flex-wrap items-center" data-row-actions>
          <button type="button" className={btnQuiet} aria-label={`Edit: ${value}`} onClick={() => setDraft(editValue ?? value)}>
            Edit
          </button>
          {actions && (
            <>
              <span aria-hidden className="text-sm text-muted">
                ·
              </span>
              {actions}
            </>
          )}
        </span>
      </span>
    );
  }

  function save(e: FormEvent) {
    e.preventDefault();
    const text = draft?.trim();
    if (text) onSave(text);
    setDraft(null);
  }

  return (
    <form className="flex w-full flex-wrap items-center gap-2" onSubmit={save}>
      <input
        aria-label={label}
        autoFocus
        className="min-h-11 min-w-0 flex-1 basis-56 rounded-lg border border-line-strong bg-field px-3 text-base"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setDraft(null);
        }}
      />
      <button type="submit" className={`${btnSecondary} min-h-11 px-3 text-sm`}>
        Save
      </button>
      <button type="button" className={`${btnQuiet}`} onClick={() => setDraft(null)}>
        Cancel
      </button>
    </form>
  );
}

/** A one-line input with a submit button. */
export function AddForm({
  label,
  button,
  placeholder,
  onAdd,
  autoFocus = false,
}: {
  label: string;
  button: string;
  placeholder?: string;
  onAdd: (text: string) => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        onAdd(text.trim());
        setText("");
      }}
    >
      <input
        aria-label={label}
        autoFocus={autoFocus}
        className="min-h-11 min-w-0 flex-1 basis-48 rounded-lg border border-line-strong bg-field px-3 text-base placeholder:text-missing"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder ?? label}
      />
      <button type="submit" className={`${btnSecondary} min-h-11 px-4`} disabled={!text.trim()}>
        {button}
      </button>
    </form>
  );
}
