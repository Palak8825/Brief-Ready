"use client";

import { useState } from "react";
import { ReplyMatcher } from "@/components/ReplyMatcher";
import { SourcePanel, SourceProvider, useHasHighlight } from "@/components/SourceHighlight";
import { btnSecondary } from "@/components/ui";
import { wavySpans } from "@/lib/highlight";
import type { ReplyTourCommand } from "@/lib/guided-tour";
import type { ReplyAction, ReplyState } from "@/lib/reply";
import type { AnalyzeResponse } from "@/lib/types";

export interface ReplyProps {
  replies: ReplyState;
  /** "Match client reply" was pressed on the Brief tab: focus the reply box. */
  replyOpen: boolean;
  onReplyOpenChange: (open: boolean) => void;
  onMatchReply: (reply: string) => Promise<void>;
  onReplyAction: (action: ReplyAction) => void;
  /** Switches to the Brief tab. */
  onOpenBrief?: () => void;
  /** Set only while the request is exactly the example: offered as "Try a sample reply". */
  sampleReply?: string;
  /** The guided tour: the sample reply went into the box (clicked, or filled by the tour). */
  onSampleFilled?: () => void;
  /** The guided tour asks the box to fill in the sample reply, or to match it (a new `n` each time). */
  tourCommand?: ReplyTourCommand | null;
}

/**
 * The compact Source panel: beside the proposals from lg up, behind a toggle
 * on phones. A source chip clicked while it is closed opens it.
 */
function ReplySource({ result, replies }: { result: AnalyzeResponse; replies: ReplyState }) {
  const [open, setOpen] = useState(false);
  const pointedAt = useHasHighlight();
  const shown = open || pointedAt;
  return (
    <aside
      aria-label="The client’s words"
      className="min-w-0 lg:sticky lg:top-32 lg:max-h-[calc(100vh-9rem)] lg:self-start lg:overflow-auto"
    >
      <button
        type="button"
        className={`${btnSecondary} min-h-11 w-full lg:hidden`}
        aria-expanded={shown}
        aria-controls="reply-source"
        onClick={() => setOpen(!shown)}
      >
        {shown ? "Hide the client’s words" : "Show the client’s words (S and R)"}
      </button>
      <div id="reply-source" className={shown ? "mt-3 lg:mt-0" : "hidden lg:block"}>
        <SourcePanel
          compact
          sentences={result.sentences}
          wavy={wavySpans(result.sentences, result.vagueTerms, result.items)}
          replySentences={replies.sentences}
        />
      </div>
    </aside>
  );
}

/** Step 3 of the bar: paste the reply, decide on each proposed update, with the client's words beside them. */
export function ReplyScreen({ result, reply }: { result: AnalyzeResponse; reply: ReplyProps }) {
  return (
    <SourceProvider>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:gap-8">
        <ReplyMatcher
          effective={result}
          replies={reply.replies}
          focusRequested={reply.replyOpen}
          onFocusHandled={() => reply.onReplyOpenChange(false)}
          onMatch={reply.onMatchReply}
          onAction={reply.onReplyAction}
          onOpenBrief={reply.onOpenBrief}
          sampleReply={reply.sampleReply}
          onSampleFilled={reply.onSampleFilled}
          tourCommand={reply.tourCommand ?? null}
        />
        <ReplySource result={result} replies={reply.replies} />
      </div>
    </SourceProvider>
  );
}
