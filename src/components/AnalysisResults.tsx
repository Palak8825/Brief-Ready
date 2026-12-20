import type { AnalyzeResponse } from "@/lib/types";

const REASON_TEXT: Record<AnalyzeResponse["rejected"][number]["reason"], string> = {
  sentence_not_found: "sentence not found",
  quote_not_in_sentence: "quote not in sentence",
};

export function AnalysisResults({ result }: { result: AnalyzeResponse }) {
  return (
    <div className="flex flex-col gap-6">
      <section>
        <h2 className="font-semibold">Request</h2>
        <ol className="mt-2 flex flex-col gap-1">
          {result.sentences.map((s) => (
            <li key={s.id}>
              <span className="mr-2 font-mono text-sm text-gray-500">{s.id}</span>
              {s.text}
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2 className="font-semibold">Requirement candidates ({result.verified.length})</h2>
        {result.verified.length === 0 ? (
          <p className="mt-2 text-gray-500">No verified candidates.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {result.verified.map((c, i) => (
              <li key={`${c.sentenceId}-${c.start}-${i}`}>
                <strong>{c.label}</strong> · {c.modality} · {c.decision} ·{" "}
                <span className="font-mono text-sm">{c.sentenceId}</span> · “{c.matchedText}”
              </li>
            ))}
          </ul>
        )}
      </section>

      {result.rejected.length > 0 && (
        <section>
          <h2 className="font-semibold">Rejected (quote not found) ({result.rejected.length})</h2>
          <ul className="mt-2 flex flex-col gap-2 text-gray-600">
            {result.rejected.map((c, i) => (
              <li key={`${c.sentenceId}-${i}`}>
                <s>{c.label}</s> · <span className="font-mono text-sm">{c.sentenceId}</span> · “
                {c.quote}” <em>({REASON_TEXT[c.reason]})</em>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="font-semibold">Vague terms</h2>
        {result.vagueTerms.length === 0 ? (
          <p className="mt-2 text-gray-500">None found.</p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-2">
            {result.vagueTerms.map((t, i) => (
              <li key={`${t.sentenceId}-${t.term}-${i}`} className="rounded border px-2 py-0.5">
                “{t.term}” <span className="font-mono text-sm text-gray-500">{t.sentenceId}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="text-sm text-gray-500">
        Model: {result.meta.model} · {result.meta.ms} ms
      </p>
    </div>
  );
}
