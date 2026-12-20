"use client";

import { useState, type FormEvent } from "react";
import { CopyButton } from "@/components/CopyButton";
import { SourceButton } from "@/components/SourceHighlight";
import {
  briefToMarkdown,
  clientMessage,
  SECTION_TITLES,
  type BriefDoc,
  type DocLine,
  type EditAction,
  type Section,
} from "@/lib/brief-doc";

type Dispatch = (action: EditAction) => void;

function Tag({ children }: { children: string }) {
  return <span className="ml-1 rounded border px-1 text-xs text-gray-600">{children}</span>;
}

/** Text with an Edit button; Enter saves, Escape cancels. */
function EditableText({ value, label, onSave }: { value: string; label: string; onSave: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);

  if (draft === null) {
    return (
      <>
        <span>{value}</span>{" "}
        <button type="button" className="text-sm underline" onClick={() => setDraft(value)}>
          Edit
        </button>
      </>
    );
  }

  function save(e: FormEvent) {
    e.preventDefault();
    const text = draft?.trim();
    if (text) onSave(text);
    setDraft(null);
  }

  return (
    <form className="inline-flex flex-wrap gap-1" onSubmit={save}>
      <input
        aria-label={label}
        className="min-w-64 rounded border px-1"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setDraft(null);
        }}
      />
      <button type="submit" className="rounded border px-2 text-sm">
        Save
      </button>
      <button type="button" className="rounded border px-2 text-sm" onClick={() => setDraft(null)}>
        Cancel
      </button>
    </form>
  );
}

function AddForm({ label, onAdd }: { label: string; onAdd: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <form
      className="mt-2 flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        onAdd(text.trim());
        setText("");
      }}
    >
      <input
        aria-label={label}
        className="flex-1 rounded border px-2"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={`${label}…`}
      />
      <button type="submit" className="rounded border px-3 py-0.5" disabled={!text.trim()}>
        {label}
      </button>
    </form>
  );
}

function Line({ line, dispatch }: { line: DocLine; dispatch: Dispatch }) {
  return (
    <li className="flex flex-wrap items-baseline gap-1">
      {line.checkable && (
        <input
          type="checkbox"
          aria-label={`Done: ${line.text}`}
          checked={line.checked}
          onChange={() => dispatch({ type: "toggleLine", id: line.id })}
        />
      )}
      <EditableText
        value={line.text}
        label={`Edit "${line.text}"`}
        onSave={(text) => dispatch({ type: "editLine", id: line.id, text })}
      />
      {line.detail && <span className="text-gray-600">— {line.detail}</span>}
      <SourceButton
        sourceKey={`line:${line.id}`}
        spans={line.spans}
        label={line.spans.length ? line.sources.join(", ") : "No source"}
      />
      {line.section === "tbc" && <Tag>To be confirmed</Tag>}
      {line.edited && <Tag>edited</Tag>}
      {line.userAdded && <Tag>Added by you</Tag>}
      {line.userAdded ? (
        <button type="button" className="text-sm underline" onClick={() => dispatch({ type: "deleteLine", id: line.id })}>
          Delete
        </button>
      ) : (
        <button type="button" className="text-sm underline" onClick={() => dispatch({ type: "hideLine", id: line.id })}>
          Hide
        </button>
      )}
    </li>
  );
}

const SECTIONS = Object.keys(SECTION_TITLES) as Section[];

export function BriefEditor({ doc, dispatch }: { doc: BriefDoc; dispatch: Dispatch }) {
  const hidden = doc.lines.filter((l) => l.hidden);

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="text-xl font-bold">Brief</h2>
          <CopyButton label="Copy brief" getText={() => briefToMarkdown(doc)} />
        </div>

        {SECTIONS.map((section) => {
          const lines = doc.lines.filter((l) => l.section === section && !l.hidden);
          return (
            <div key={section}>
              <h3 className="font-semibold">{SECTION_TITLES[section]}</h3>
              {lines.length === 0 ? (
                <p className="mt-1 text-gray-500">{section === "added" ? "Nothing added yet." : "None."}</p>
              ) : (
                <ul className="mt-1 flex flex-col gap-1">
                  {lines.map((line) => (
                    <Line key={line.id} line={line} dispatch={dispatch} />
                  ))}
                </ul>
              )}
              {section === "added" && <AddForm label="Add item" onAdd={(text) => dispatch({ type: "addLine", text })} />}
            </div>
          );
        })}

        {doc.notUsed.length > 0 && (
          <div>
            <h3 className="font-semibold">Not used in the brief</h3>
            <ul className="mt-1 flex flex-col gap-1">
              {doc.notUsed.map((n) => (
                <li key={n.sentenceId}>
                  <span className="font-mono text-sm text-gray-500">{n.sentenceId}</span> “{n.text}”{" "}
                  <em className="text-gray-600">— {n.note}</em>
                </li>
              ))}
            </ul>
          </div>
        )}

        {hidden.length > 0 && (
          <div>
            <h3 className="font-semibold text-gray-600">Hidden by you</h3>
            <ul className="mt-1 flex flex-col gap-1 text-gray-600">
              {hidden.map((line) => (
                <li key={line.id}>
                  <s>{line.text}</s> <Tag>hidden by you</Tag>{" "}
                  <button
                    type="button"
                    className="text-sm underline"
                    onClick={() => dispatch({ type: "restoreLine", id: line.id })}
                  >
                    Restore
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="text-xl font-bold">Client questions</h2>
          <CopyButton label="Copy client message" getText={() => clientMessage(doc)} />
        </div>
        {doc.questions.length === 0 ? (
          <p className="mt-1 text-gray-500">No questions.</p>
        ) : (
          <ol className="mt-2 flex list-decimal flex-col gap-1 pl-6">
            {doc.questions.map((q) => (
              <li key={q.id} className={q.included ? undefined : "text-gray-500"}>
                <label className="mr-1 inline-flex items-center gap-1 text-sm">
                  <input
                    type="checkbox"
                    checked={q.included}
                    onChange={() => dispatch({ type: "toggleQuestion", id: q.id })}
                  />
                  include in client message
                </label>
                {q.priority && <Tag>{q.priority}</Tag>}{" "}
                <SourceButton sourceKey={`question:${q.id}`} spans={q.spans} label={q.spans.length ? "Source" : "No source"} />{" "}
                <EditableText
                  value={q.text}
                  label={`Edit question "${q.text}"`}
                  onSave={(text) => dispatch({ type: "editQuestion", id: q.id, text })}
                />
                {q.edited && <Tag>edited</Tag>}
                {q.userAdded && <Tag>Added by you</Tag>}{" "}
                <button
                  type="button"
                  className="text-sm underline"
                  onClick={() => dispatch({ type: "removeQuestion", id: q.id })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ol>
        )}
        <AddForm label="Add question" onAdd={(text) => dispatch({ type: "addQuestion", text })} />
      </section>
    </div>
  );
}
