"use client";

import { Nav } from "@/components/nav";
import { JourneyReplay } from "@/components/journey-replay";
import { useT } from "@/i18n/provider";

export default function Walkthrough() {
  const t = useT();
  return (
    <main className="mx-auto max-w-6xl px-6 py-8">
      <Nav />
      <h1 className="text-2xl font-bold">{t("replay.heading")}</h1>
      <p className="mb-5 max-w-3xl text-sm text-muted-foreground">{t("replay.intro")}</p>
      <JourneyReplay />
    </main>
  );
}
