import { Suspense } from "react";
import FreshBriefApp from "@/components/FreshBriefApp";

export default function Home() {
  return (
    <main className="flex w-full flex-1 flex-col">
      <Suspense fallback={<p className="p-6 text-muted">Loading…</p>}>
        <FreshBriefApp />
      </Suspense>
    </main>
  );
}
