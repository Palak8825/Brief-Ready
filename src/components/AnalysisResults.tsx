import type { BriefItem, ItemStatus } from "@/lib/status";
import type { AnalyzeResponse } from "@/lib/types";

const GROUPS: { status: ItemStatus; title: string }[] = [
  { status: "Confirmed", title: "Confirmed" },
  { status: "Unclear", title: "Unclear" },
  { status: "OutOfScope", title: "Out of scope" },
  { status: "Superseded", title: "Corrected by the client" },
  { status: "Rejected", title: "Rejected (quote not found)" },
];

function ItemLine({ item, byId }: { item: BriefItem; byId: Map<string, BriefItem> }) {
  return (
    <li>
      {item.status === "Superseded" ? <s>{item.label}</s> : <strong>{item.label}</strong>} · {item.decision} ·{" "}
      <span className="font-mono text-sm">{item.sentenceId}</span> ·{" "}
      {item.status === "Superseded" ? <s>“{item.quote}”</s> : <>“{item.quote}”</>}
      {item.supersededBy && (
        <span>
          {" "}
          → corrected by “{byId.get(item.supersededBy)?.quote}” ({byId.get(item.supersededBy)?.sentenceId})
        </span>
      )}
      {item.reasons.length > 0 && <em className="text-gray-600"> ({item.reasons.join("; ")})</em>}
      {item.parsedDate && <span> · date {item.parsedDate}</span>}
      {item.conflictsWith?.map((id) => (
        <span key={id} className="text-red-700">
          {" "}
          · conflicts with “{byId.get(id)?.quote}”
        </span>
      ))}
    </li>
  );
}

export function AnalysisResults({ result }: { result: AnalyzeResponse }) {
  const byId = new Map(result.items.map((i) => [i.id, i]));

  return (
    <div className="flex flex-col gap-6">
      <section>
        <h2 className="font-semibold">Project</h2>
        {result.project.length === 0 ? (
          <p className="mt-2 text-gray-500">No project statement found.</p>
        ) : (
          result.project.map((p) => (
            <p key={p.id} className="mt-2">
              <strong>{p.label}</strong> · “{p.clause}”
            </p>
          ))
        )}
        <p className="mt-2">
          Coverage {result.coverage.num}/{result.coverage.den} · Resolution {result.resolution.num}/
          {result.resolution.den}
        </p>
      </section>

      {GROUPS.map(({ status, title }) => {
        const items = result.items.filter((i) => i.status === status);
        if (items.length === 0) return null;
        return (
          <section key={status}>
            <h2 className="font-semibold">
              {title} ({items.length})
            </h2>
            <ul className="mt-2 flex flex-col gap-2">
              {items.map((item) => (
                <ItemLine key={item.id} item={item} byId={byId} />
              ))}
            </ul>
          </section>
        );
      })}

      <section>
        <h2 className="font-semibold">Decision checklist</h2>
        <table className="mt-2 w-full border-collapse text-left text-sm">
          <thead>
            <tr>
              <th className="border p-1">Decision</th>
              <th className="border p-1">State</th>
              <th className="border p-1">Evidence</th>
              <th className="border p-1">Note</th>
            </tr>
          </thead>
          <tbody>
            {result.checklist.map((row) => (
              <tr key={row.decision}>
                <td className="border p-1 font-mono">{row.decision}</td>
                <td className="border p-1">{row.state}</td>
                <td className="border p-1">{row.itemIds.map((id) => byId.get(id)?.label).join(", ")}</td>
                <td className="border p-1">{row.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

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

      <p className="text-sm text-gray-500">
        Model: {result.meta.model} · {result.meta.ms} ms · AI review: {result.meta.reviewStatus}
        {result.meta.reviewMs !== null && ` (${result.meta.reviewMs} ms)`}
      </p>
    </div>
  );
}
