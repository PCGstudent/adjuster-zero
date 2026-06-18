"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Nav } from "@/components/nav";
import { agent } from "@/lib/agent";
import { useAnalytics } from "@/lib/hooks";
import { useT } from "@/i18n/provider";

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-2xl font-bold">{value}</div>
        <div className="text-xs text-muted-foreground">{label}</div>
      </CardContent>
    </Card>
  );
}

function pct(n: unknown): string {
  return typeof n === "number" ? `${(n * 100).toFixed(0)}%` : "—";
}

export default function Analytics() {
  const t = useT();
  const a = useAnalytics();
  const [evalMsg, setEvalMsg] = useState<string | null>(null);
  const [evalBusy, setEvalBusy] = useState(false);

  async function runEvals() {
    setEvalBusy(true);
    setEvalMsg(t("analytics.evals.running"));
    try {
      const r = (await agent.runEvals()) as Record<string, unknown>;
      setEvalMsg(
        r.refused
          ? t("analytics.evals.refused", { reason: String(r.reason) })
          : t("analytics.evals.result", {
              route: pct(r.route_accuracy),
              terminal: pct(r.terminal_accuracy),
              total: String(r.total),
              model: String(r.model),
            }),
      );
    } finally {
      setEvalBusy(false);
    }
  }

  const kpis = (a?.kpis ?? {}) as Record<string, number>;
  const funnel = (a?.funnel ?? {}) as Record<string, number>;
  const calibration = (a?.calibration ?? []) as { bucket: string; n: number; predicted: number; agreement: number }[];
  const rpd = (a?.rpd ?? []) as { model: string; requests: number; tokens_in: number; tokens_out: number }[];
  const toolFailures = (a?.tool_failures ?? []) as { tool: string; total: number; errors: number; failure_rate: number }[];

  return (
    <main className="mx-auto max-w-5xl px-6 py-8">
      <Nav />
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold">{t("analytics.title")}</h1>
        <Button onClick={runEvals} disabled={evalBusy} variant="outline">{t("analytics.runEvals")}</Button>
      </div>
      {evalMsg && <p className="mb-4 text-sm text-primary">{evalMsg}</p>}

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Tile label={t("analytics.kpi.stpRate")} value={pct(kpis.stp_rate)} />
        <Tile label={t("analytics.kpi.overrideRate")} value={pct(kpis.override_rate)} />
        <Tile label={t("analytics.kpi.costPerClaim")} value={`$${kpis.cost_per_claim_usd ?? 0}`} />
        <Tile label={t("analytics.kpi.schemaViolationRate")} value={pct(kpis.schema_violation_rate)} />
        <Tile label={t("analytics.kpi.tokensToday")} value={String(kpis.tokens_today ?? 0)} />
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>{t("analytics.funnel.title")}</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {Object.entries(funnel).map(([k, v]) => (
              <div key={k} className="flex justify-between border-b border-border/30 py-1 last:border-0">
                <span className="text-muted-foreground">{k}</span><span className="font-mono">{v}</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>{t("analytics.calibration.title")}</CardTitle></CardHeader>
          <CardContent className="text-sm">
            {calibration.length === 0 && <p className="text-muted-foreground">{t("analytics.calibration.empty")}</p>}
            {calibration.map((b) => (
              <div key={b.bucket} className="mb-1">
                <div className="flex justify-between text-xs">
                  <span>{t("analytics.calibration.bucket", { bucket: b.bucket, n: b.n })}</span>
                  <span>{t("analytics.calibration.summary", { predicted: b.predicted, agreement: b.agreement })}</span>
                </div>
                <div className="h-2 w-full rounded bg-muted">
                  <div className="h-2 rounded bg-primary" style={{ width: `${b.agreement * 100}%` }} />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>{t("analytics.rpd.title")}</CardTitle></CardHeader>
          <CardContent className="space-y-1 text-sm">
            {rpd.length === 0 && <p className="text-muted-foreground">{t("analytics.rpd.empty")}</p>}
            {rpd.map((u) => (
              <div key={u.model} className="flex justify-between border-b border-border/30 py-1 last:border-0">
                <span className="text-muted-foreground">{u.model}</span>
                <span className="font-mono">{t("analytics.rpd.usage", { requests: u.requests, tokens: u.tokens_in + u.tokens_out })}</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>{t("analytics.toolFailures.title")}</CardTitle></CardHeader>
          <CardContent className="text-sm">
            {toolFailures.length === 0 && <p className="text-muted-foreground">{t("analytics.toolFailures.empty")}</p>}
            {toolFailures.map((tf) => (
              <div key={tf.tool} className="flex justify-between border-b border-border/30 py-1 last:border-0">
                <span className="text-muted-foreground">{tf.tool}</span>
                <span className="font-mono">{t("analytics.toolFailures.ratio", { errors: tf.errors, total: tf.total, rate: pct(tf.failure_rate) })}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
