"use client";

import { useEffect, useState } from "react";
import { Loader2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Nav } from "@/components/nav";
import { agent } from "@/lib/agent";
import { useT } from "@/i18n/provider";

interface SimResult {
  total: number;
  route_accuracy: number;
  stp_rate: number;
  by_workflow: Record<string, number>;
  confusion: Record<string, Record<string, number>>;
}

// label/description resolved at render via t("simulate.knobs.<key>.label"); numeric config stays here.
const KNOBS: {
  key: "auto_pay_ceiling" | "fraud_low" | "fraud_high" | "severity_stp_max" | "coverage_conf_min";
  min: number;
  max: number;
  step: number;
  def: number;
}[] = [
  { key: "auto_pay_ceiling", min: 250, max: 10000, step: 250, def: 2500 },
  { key: "fraud_low", min: 0.1, max: 0.5, step: 0.05, def: 0.3 },
  { key: "fraud_high", min: 0.4, max: 0.95, step: 0.05, def: 0.7 },
  { key: "severity_stp_max", min: 1, max: 4, step: 1, def: 2 },
  { key: "coverage_conf_min", min: 0.5, max: 0.95, step: 0.05, def: 0.85 },
];
const WF = ["W1", "W2", "W3", "W4", "W5"];

export default function Simulate() {
  const t = useT();
  const [cfg, setCfg] = useState<Record<string, number>>(Object.fromEntries(KNOBS.map((k) => [k.key, k.def])));
  const [res, setRes] = useState<SimResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      setRes(await agent.simulate(cfg));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => { run(); /* run once with defaults */ }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const maxWf = res ? Math.max(1, ...WF.map((w) => res.by_workflow[w] ?? 0)) : 1;

  return (
    <main className="mx-auto max-w-5xl px-6 py-8">
      <Nav />
      <h1 className="text-2xl font-bold">{t("simulate.title")}</h1>
      <p className="mb-6 max-w-3xl text-sm text-muted-foreground">
        {t("simulate.intro.pre")}<strong>{t("simulate.intro.pure")}</strong>{t("simulate.intro.mid")}
        <em>{t("simulate.intro.em")}</em>{t("simulate.intro.post")}
      </p>

      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <Card>
          <CardContent className="space-y-4 p-4">
            {KNOBS.map((k) => (
              <label key={k.key} className="block text-sm">
                <div className="mb-1 flex justify-between">
                  <span>{t(`simulate.knobs.${k.key}.label`)}</span>
                  <span className="font-mono text-primary">{cfg[k.key]}</span>
                </div>
                <input type="range" min={k.min} max={k.max} step={k.step} value={cfg[k.key]}
                  onChange={(e) => setCfg({ ...cfg, [k.key]: Number(e.target.value) })}
                  className="w-full accent-sky-400" />
              </label>
            ))}
            <Button onClick={run} disabled={busy} className="w-full">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} {t("simulate.simulate")}
            </Button>
            <button onClick={() => setCfg(Object.fromEntries(KNOBS.map((k) => [k.key, k.def])))}
              className="w-full text-xs text-muted-foreground hover:text-foreground">{t("simulate.resetDefaults")}</button>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <Card><CardContent className="p-4"><div className="text-2xl font-bold">{res ? `${(res.stp_rate * 100).toFixed(0)}%` : "—"}</div><div className="text-xs text-muted-foreground">{t("simulate.stpRate")}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-2xl font-bold">{res ? `${(res.route_accuracy * 100).toFixed(0)}%` : "—"}</div><div className="text-xs text-muted-foreground">{t("simulate.routeAccuracy")}</div></CardContent></Card>
            <Card><CardContent className="p-4"><div className="text-2xl font-bold">{res?.total ?? "—"}</div><div className="text-xs text-muted-foreground">{t("simulate.goldenClaims")}</div></CardContent></Card>
          </div>

          <Card>
            <CardHeader><CardTitle>{t("simulate.workflowMix")}</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {WF.map((w) => {
                const v = res?.by_workflow[w] ?? 0;
                return (
                  <div key={w} className="flex items-center gap-2 text-sm">
                    <span className="w-8 font-mono">{w}</span>
                    <div className="h-4 flex-1 rounded bg-muted">
                      <div className="h-4 rounded bg-primary" style={{ width: `${(v / maxWf) * 100}%` }} />
                    </div>
                    <span className="w-8 text-right font-mono">{v}</span>
                  </div>
                );
              })}
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground">
            {t("simulate.tip.pre")}<span className="font-mono">{t("simulate.tip.amount")}</span>{t("simulate.tip.post")}
          </p>
        </div>
      </div>
    </main>
  );
}
