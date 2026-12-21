import type { Metadata } from "next";
import { Suspense } from "react";
import MyBriefs from "@/components/MyBriefs";

export const metadata: Metadata = {
  title: "My briefs · BriefReady",
  description: "Your saved briefs, kept only in this browser.",
};

export default function BriefsPage() {
  return (
    <main className="flex w-full flex-1 flex-col">
      <Suspense fallback={<p className="p-6 text-muted">Loading…</p>}>
        <MyBriefs />
      </Suspense>
    </main>
  );
}
