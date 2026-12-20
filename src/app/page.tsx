import { Suspense } from "react";
import BriefApp from "@/components/BriefApp";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-6">
      <h1 className="text-2xl font-bold">BriefReady</h1>
      <Suspense fallback={<p>Loading…</p>}>
        <BriefApp />
      </Suspense>
    </main>
  );
}
