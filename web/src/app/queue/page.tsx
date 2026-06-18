"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Play, Sparkles, CloudLightning } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Nav } from "@/components/nav";
import { agent } from "@/lib/agent";
import { useClaims } from "@/lib/hooks";
import type { Scenario } from "@/lib/types";
import { useT } from "@/i18n/provider";

function fmtMoney(n: number | null): string {
  return n == null ? "—" : `$${n.toLocaleString()}`;
}

// Guided tour narration — names the concept as each scenario runs. Each note is
// resolved at render via t("queue.tour.<key>") for the active language.
const TOUR: { key: "clean_glass" | "lapsed_policy" | "fraud_suspect" }[] = [
  { key: "clean_glass" },
  { key: "lapsed_policy" },
  { key: "fraud_suspect" },
];

export default function Queue() {
  const t = useT();
  const { claims, refresh } = useClaims();
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [tour, setTour] = useState<string | null>(null);
  const [inFlight, setInFlight] = useState(0);
  const [storming, setStorming] = useState(false);

  useEffect(() => {
    agent.scenarios().then(setScenarios).catch(() => {});
    const poll = setInterval(() => agent.stats().then((s) => setInFlight(s.in_flight)).catch(() => {}), 2000);
    return () => clearInterval(poll);
  }, []);

  async function storm() {
    setStorming(true);
    try {
      await agent.storm(25);
      setTimeout(refresh, 400);
    } finally {
      setTimeout(() => setStorming(false), 1500);
    }
  }

  async function inject(key: string) {
    setBusy(key);
    try {
      await agent.inject(key);
      setTimeout(refresh, 300);
    } finally {
      setTimeout(() => setBusy(null), 600);
    }
  }

  async function runTour() {
    for (const step of TOUR) {
      setTour(t(`queue.tour.${step.key}`));
      await agent.inject(step.key).catch(() => {});
      refresh();
      await new Promise((r) => setTimeout(r, 4000));
    }
    setTour(null);
    refresh();
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <Nav />
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {t("queue.intro")}
        </p>
        <div className="flex items-center gap-3">
          {inFlight > 0 && (
            <span className="rounded-full bg-amber-500/15 px-2 py-1 text-xs text-amber-300">
              {t("queue.inFlight", { n: inFlight })}
            </span>
          )}
          <Button variant="outline" onClick={storm} disabled={storming}>
            {storming ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudLightning className="h-4 w-4" />}
            {t("queue.storm")}
          </Button>
          <Button onClick={runTour} disabled={!!tour}>
            {tour ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {t("queue.watchDemo")}
          </Button>
        </div>
      </header>

      {tour && (
        <div className="mb-6 rounded-lg border border-primary/40 bg-primary/10 px-4 py-3 text-sm">
          {tour}
        </div>
      )}

      <section className="mb-8">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {t("queue.injectHeading")}
        </h2>
        <div className="flex flex-wrap gap-3">
          {scenarios.map((s) => (
            <Button key={s.key} variant="outline" onClick={() => inject(s.key)} disabled={busy === s.key}>
              {busy === s.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {s.title}
            </Button>
          ))}
          {scenarios.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("queue.agentUnreachable", { base: agent.base })}</p>
          )}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {t("queue.queueHeading", { n: claims.length })}
        </h2>
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">{t("queue.table.claim")}</th>
                <th className="px-4 py-2 font-medium">{t("queue.table.state")}</th>
                <th className="px-4 py-2 font-medium">{t("queue.table.workflow")}</th>
                <th className="px-4 py-2 font-medium">{t("queue.table.peril")}</th>
                <th className="px-4 py-2 font-medium">{t("queue.table.amount")}</th>
                <th className="px-4 py-2 font-medium">{t("queue.table.confidence")}</th>
                <th className="px-4 py-2 font-medium">{t("queue.table.paid")}</th>
              </tr>
            </thead>
            <tbody>
              {claims.map((c) => (
                <tr key={c.id} className="border-b border-border/50 hover:bg-muted/20">
                  <td className="px-4 py-2 font-mono">
                    <Link href={`/claims/${c.id}`} className="text-primary hover:underline">{c.id}</Link>
                  </td>
                  <td className="px-4 py-2"><Badge tone={c.state}>{c.state}</Badge></td>
                  <td className="px-4 py-2">{c.workflow ?? "—"}</td>
                  <td className="px-4 py-2">{c.peril ?? "—"}</td>
                  <td className="px-4 py-2">{fmtMoney(c.amount_est)}</td>
                  <td className="px-4 py-2">{c.confidence ?? "—"}</td>
                  <td className="px-4 py-2">{fmtMoney(c.paid)}</td>
                </tr>
              ))}
              {claims.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">{t("queue.empty")}</td></tr>
              )}
            </tbody>
          </table>
        </Card>
      </section>
    </main>
  );
}
