import { Suspense } from "react";
import BriefApp from "@/components/BriefApp";

export default function Home() {
  return (
    <main className="flex w-full flex-1 flex-col">
      <Suspense fallback={<p className="p-6 text-muted">Loading…</p>}>
        <BriefApp />
      </Suspense>
    </main>
  );
}
