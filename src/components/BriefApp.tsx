"use client";

import { use, useEffect, useMemo, useState } from "react";
import { browser } from "react-dom";
import { AppHeader, projectName, type View } from "@/components/AppHeader";
import { BriefScreen } from "@/components/BriefScreen";
import { InputScreen } from "@/components/InputScreen";
import { ReviewScreen } from "@/components/ReviewScreen";
import { applyEdit, buildBriefDoc, EMPTY_EDITS, type BriefEdits, type EditAction } from "@/lib/brief-doc";
import { browserStorage, clearDraft, loadDraft, saveDraft } from "@/lib/draft";
import {
  addMatchResult,
  applyReplyAction,
  EMPTY_REPLIES,
  matchContext,
  withReplies,
  type MatchErrorResponse,
  type MatchQuestion,
  type MatchResult,
  type ReplyAction,
  type ReplyState,
} from "@/lib/reply";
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

async function requestMatch(reply: string, questions: MatchQuestion[], firstSentence: number): Promise<MatchResult> {
  const res = await fetch("/api/match-reply", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reply, questions, firstSentence }),
  });
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (data as MatchErrorResponse | null)?.error;
    throw new Error(message ?? `Request failed (${res.status}), try again`);
  }
  return data as MatchResult;
}

/** Renders only in the browser: it restores the draft from localStorage on first render. */
export default function BriefApp() {
  use(browser("The draft is restored from localStorage."));

  const [initial] = useState(() => loadDraft(browserStorage()));
  const [text, setText] = useState(initial?.request ?? "");
  const [result, setResult] = useState<AnalyzeResponse | null>(initial?.analysis ?? null);
  const [edits, setEdits] = useState<BriefEdits>(initial?.edits ?? EMPTY_EDITS);
  const [replies, setReplies] = useState<ReplyState>(initial?.replies ?? EMPTY_REPLIES);
  const [restored, setRestored] = useState(Boolean(initial && (initial.request || initial.analysis)));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("review");
  const [replyOpen, setReplyOpen] = useState(false);

  // Autosave: localStorage is the external system being synchronised.
  useEffect(() => {
    saveDraft(browserStorage(), { request: text, analysis: result, edits, replies });
  }, [text, result, edits, replies]);

  // The analysis plus accepted reply answers: what both screens and the brief show.
  const effective = useMemo(() => (result ? withReplies(result, replies) : null), [result, replies]);
  const doc = useMemo(() => (effective ? buildBriefDoc(effective, edits) : null), [effective, edits]);

  async function analyze() {
    setLoading(true);
    setError(null);
    try {
      const analysis = await requestAnalysis(text);
      setResult(analysis);
      setEdits(EMPTY_EDITS);
      setReplies(EMPTY_REPLIES);
      setReplyOpen(false);
      setRestored(false);
      setView("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong, try again");
    } finally {
      setLoading(false);
    }
  }

  function dispatch(action: EditAction) {
    if (!effective) return;
    setEdits((prev) => applyEdit(prev, buildBriefDoc(effective, prev), action));
  }

  async function matchClientReply(reply: string) {
    if (!result || !effective || !doc) return;
    const shown = new Map(doc.questions.map((q) => [q.id, q.text]));
    const questions = matchContext(effective, (id) => shown.get(id));
    if (questions.length === 0) throw new Error("There are no open questions to match this reply against.");
    const matched = await requestMatch(reply, questions, replies.sentences.length + 1);
    setReplies((prev) => addMatchResult(prev, effective, reply, matched));
  }

  function replyAction(action: ReplyAction) {
    if (!result) return;
    setReplies((prev) => applyReplyAction(prev, result, action));
  }

  function startOver() {
    clearDraft(browserStorage());
    setText("");
    setResult(null);
    setEdits(EMPTY_EDITS);
    setReplies(EMPTY_REPLIES);
    setReplyOpen(false);
    setError(null);
    setRestored(false);
  }

  const restoredNotice = restored && (
    <p role="status" className="mt-6 flex flex-wrap items-center gap-3 self-start rounded-xl border border-line bg-white px-4 py-2 text-body">
      Restored your last draft from this browser.
      <button type="button" className="min-h-11 px-2 font-medium text-teal underline-offset-4 hover:underline" onClick={() => setRestored(false)}>
        Dismiss
      </button>
    </p>
  );

  if (!result || !effective || !doc) {
    return (
      <InputScreen
        text={text}
        onTextChange={setText}
        onExample={() => setText(EXAMPLE)}
        onAnalyze={analyze}
        loading={loading}
        error={error}
        notice={restoredNotice}
      />
    );
  }

  const hasEdits = JSON.stringify(edits) !== JSON.stringify(EMPTY_EDITS) || replies.texts.length > 0;

  return (
    <div className="flex flex-1 flex-col">
      <AppHeader project={projectName(doc)} view={view} onView={setView} hasEdits={hasEdits} onNewRequest={startOver} />
      <div className="mx-auto flex w-full max-w-[1360px] flex-col px-[3%] pb-16 break-words">
        {restoredNotice}
        <div className="pt-6">
          {view === "review" ? (
            <ReviewScreen
              result={effective}
              doc={doc}
              dispatch={dispatch}
              reply={{
                replies,
                replyOpen,
                onReplyOpenChange: setReplyOpen,
                onMatchReply: matchClientReply,
                onReplyAction: replyAction,
                onOpenBrief: () => setView("brief"),
              }}
            />
          ) : (
            <BriefScreen
              result={effective}
              doc={doc}
              dispatch={dispatch}
              pendingReplies={replies.proposals.filter((p) => p.state === "pending").length}
              onMatchReply={() => {
                setView("review");
                setReplyOpen(true);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
