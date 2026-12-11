"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, ChevronRight, Wrench, GitBranch, Brain, CircleDot, Sparkles, Loader2, SearchCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { agent } from "@/lib/agent";
import { useLiveClaim } from "@/lib/hooks";
import { CauseEvidence, ClaimActions } from "@/components/claim-actions";
import { causeDialogue, causeForClaim, causeReferralReason } from "@/lib/cause-verification";
import { ModelRequest } from "@/components/flow/model-request";
import { escalationReason } from "@/components/flow/evidence-data";
import type { AgentDecision, ClaimDetail, ClaimEvent, ToolCall } from "@/lib/types";
import { useT } from "@/i18n/provider";
import type { TFunc } from "@/i18n/types";
import { eventLabel, skipReason, toolLabel } from "@/i18n/domain";

// Tools the planner could have used but didn't — the cheapest, highest-impact
// transparency feature (blueprint Part 4). Labels + reasons come from the shared
// `domain` vocabulary via toolLabel()/skipReason().
const SKIPPABLE_TOOLS = [
  "weather_event_verify",
  "document_request_create",
  "escalate_to_human",
  "payment_execute",
  "reserve_set",
];

const STATES = [
  "RECEIVED", "TRIAGE", "PLANNING", "EXECUTING", "REVIEW_PENDING",
  "INFO_PENDING", "SETTLEMENT", "CLOSED", "DENIED", "ESCALATED",
];

function reachedStates(events: ClaimEvent[], current: string): Set<string> {
  const map: Record<string, string> = {
    "claim.received": "RECEIVED", "claim.extracted": "TRIAGE", "claim.classified": "TRIAGE",
    "claim.investigated": "TRIAGE", "claim.routed": "PLANNING", "claim.executing": "EXECUTING",
    "approval.requested": "REVIEW_PENDING", "claim.parked": "INFO_PENDING",
    "claim.settled": "SETTLEMENT", "claim.closed": "CLOSED", "claim.denied": "DENIED",
    "claim.escalated": "ESCALATED",
  };
  const set = new Set<string>([current]);
  for (const e of events) if (map[e.type]) set.add(map[e.type]);
  return set;
}

function Json({ value }: { value: unknown }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (value == null) return null;
  return (
    <div className="mt-1">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={`h-3 w-3 transition-transform ${open ? "rotate-90" : ""}`} />
        {t("claim.details")}
      </button>
      {open && (
        <pre className="mt-1 overflow-x-auto rounded bg-muted/40 p-2 text-xs">
          {JSON.stringify(value, null, 2)}
        </pre>
      )}
    </div>
  );
}

type Item = { ts: string; icon: React.ReactNode; title: string; subtitle?: string; json?: unknown };

function buildItems(
  t: TFunc,
  events: ClaimEvent[],
  tools: ToolCall[],
  decisions: AgentDecision[],
): Item[] {
  const items: Item[] = [];
  for (const e of events) {
    let subtitle: string | undefined;
    if (e.type === "claim.routed")
      subtitle = t("claim.routedSubtitle", {
        workflow: String(e.data.workflow),
        rule: String(e.data.rule_id),
      });
    if (e.type === "claim.parked") subtitle = String(e.data.reason ?? "");
    items.push({
      ts: e.ts, icon: <CircleDot className="h-4 w-4 text-sky-400" />,
      title: eventLabel(t, e.type), subtitle,
      json: Object.keys(e.data).length ? e.data : undefined,
    });
  }
  for (const tc of tools) {
    items.push({
      ts: tc.ts, icon: <Wrench className="h-4 w-4 text-emerald-400" />,
      title: toolLabel(t, tc.tool),
      subtitle: `${tc.status}${tc.cached ? ` (${t("claim.cached")})` : ""}${tc.latency_ms ? ` · ${tc.latency_ms}ms` : ""} · T${tc.risk_tier}`,
      json: { args: tc.args, result: tc.result, error: tc.error_code },
    });
  }
  for (const d of decisions) {
    const icon = d.decision_type === "route"
      ? <GitBranch className="h-4 w-4 text-amber-400" />
      : <Brain className="h-4 w-4 text-violet-400" />;
    const subtitle = d.decision_type === "route"
      ? t("claim.ruleLabel", { rule: String(d.rule_id) })
      : `${d.model ?? ""}${d.confidence != null ? ` · conf ${d.confidence}` : ""}`;
    items.push({ ts: d.ts, icon, title: `${t("claim.decisionPrefix")} ${d.decision_type}`, subtitle, json: d.output });
  }
  return items.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

type Expl = { summary: string; steps: { label: string; detail: string }[]; citations: string[] };

export default function ClaimPage() {
  const t = useT();
  const params = useParams<{ id: string }>();
  const { detail, disconnected } = useLiveClaim(params.id);
  const [expl, setExpl] = useState<Expl | null>(null);
  const [explBusy, setExplBusy] = useState(false);
  const [explFailed, setExplFailed] = useState(false);

  async function explain() {
    setExplBusy(true);
    setExplFailed(false);
    try {
      setExpl(await agent.explain(params.id));
    } catch {
      setExplFailed(true);
    } finally {
      setExplBusy(false);
    }
  }

  if (!detail) {
    return (
      <main className="mx-auto max-w-5xl px-6 py-10">
        <Link href="/queue" className="flex items-center gap-1 text-sm text-primary">
          <ArrowLeft className="h-4 w-4" /> {t("claim.queueLink")}
        </Link>
        <p className="mt-8 text-muted-foreground" role="status">{disconnected ? t("claim.disconnected") : t("claim.loading", { id: params.id })}</p>
      </main>
    );
  }

  const { claim } = detail;
  const reason = escalationReason(detail);
  const evidenceReferral = reason === "AGENT_EVIDENCE_UNVERIFIED";
  const intentReferral = claim.state === "ESCALATED" && (reason === "INTENT_COVERAGE_REVIEW" || claim.rule_id === "R-INTENT");
  const causeReferral = claim.state === "ESCALATED" && claim.workflow === "W5" &&
    !evidenceReferral && (claim.rule_id === "R-CAUSE" || reason === "CAUSE_VERIFICATION");
  const cause = causeReferral || intentReferral ? causeForClaim(detail) : null;
  const items = buildItems(t, detail.events, detail.tool_calls, detail.decisions);
  const reached = reachedStates(detail.events, claim.state);
  const calledTools = new Set(detail.tool_calls.map((tc) => tc.tool));
  const skipped = SKIPPABLE_TOOLS.filter((tool) => !calledTools.has(tool));

  return (
    <main className="mx-auto max-w-6xl px-6 py-8">
      <Link href="/queue" className="flex items-center gap-1 text-sm text-primary">
        <ArrowLeft className="h-4 w-4" /> {t("claim.queueLink")}
      </Link>

      <header className="my-4 flex flex-wrap items-center gap-3">
        <h1 className="font-mono text-2xl font-bold">{claim.id}</h1>
        <Badge tone={claim.state}>{claim.state}</Badge>
        {claim.workflow && !evidenceReferral && <Badge>{claim.workflow}</Badge>}
        <span className="text-sm text-muted-foreground">
          {t("claim.metaLine", {
            line: claim.line ?? "—",
            peril: claim.peril ?? "—",
            confidence: claim.confidence ?? "—",
            fraud: claim.fraud_score ?? "—",
          })}
        </span>
        <Link href={`/claims/${encodeURIComponent(claim.id)}/trace`}
          className="inline-flex items-center gap-1.5 rounded-md border border-primary/40 px-3 py-1.5 text-sm text-primary hover:bg-primary/10">
          <GitBranch size={15} />{t("evidence.openTrace")}
        </Link>
        <Button size="sm" onClick={explain} disabled={explBusy}>
          {explBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {t("claim.explainWhy")}
        </Button>
      </header>

      {disconnected && <p role="status" className="text-sm text-amber-300">{t("claim.disconnected")}</p>}
      {explFailed && <p role="alert" className="mb-4 text-sm text-amber-300">{t("claim.explainFailed")}</p>}
      {evidenceReferral && <section className="my-4 space-y-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.05] p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-amber-200"><SearchCheck size={16} />{t("evidence.unverifiedReferral")}</h2>
        <p className="text-sm text-slate-200">{t("evidence.unverifiedReason")}</p>
        <code className="text-xs text-muted-foreground">{reason}</code>
      </section>}
      {(causeReferral || intentReferral) && <section className="my-4 space-y-2 rounded-lg border border-amber-400/30 bg-amber-400/[0.05] p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-amber-200"><SearchCheck size={16} />{t(intentReferral ? "claim.intentExclusionTitle" : "claim.verificationReferral")}</h2>
        <p className="text-sm text-slate-200">{intentReferral ? t("claim.intentExclusionReason") : causeReferralReason(t, cause, causeDialogue(detail.events).filter((turn) => turn.answer).length)}</p>
        {cause && <CauseEvidence cause={cause} detail={detail} />}
      </section>}
      <ClaimActions detail={detail} />
      {expl && (
        <Card className="mb-6 border-primary/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Brain className="h-4 w-4 text-violet-400" /> {t("claim.explainTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>{expl.summary}</p>
            <ol className="space-y-1">
              {expl.steps.map((s, i) => (
                <li key={i} className="border-b border-border/30 py-1 last:border-0">
                  <span className="font-medium">{s.label}</span> — <span className="text-muted-foreground">{s.detail}</span>
                </li>
              ))}
            </ol>
            {expl.citations.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {expl.citations.map((c) => (
                  <span key={c} className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-xs text-emerald-300">📎 {c}</span>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">{t("claim.grounded")}</p>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_200px]">
        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>{t("claim.timeline")}</CardTitle></CardHeader>
            <CardContent>
              <ol className="space-y-3">
                {items.map((it, i) => (
                  <li key={i} className="flex gap-3">
                    <div className="mt-0.5">{it.icon}</div>
                    <div className="flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-medium">{it.title}</span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {new Date(it.ts).toLocaleTimeString()}
                        </span>
                      </div>
                      {it.subtitle && <div className="text-xs text-muted-foreground">{it.subtitle}</div>}
                      <Json value={it.json} />
                    </div>
                  </li>
                ))}
                {items.length === 0 && <p className="text-sm text-muted-foreground">{t("claim.waiting")}</p>}
              </ol>
            </CardContent>
          </Card>

          <DecisionLog decisions={detail.decisions} events={detail.events} />
          <Card>
            <CardHeader><CardTitle>{t("claim.choseNotTo")}</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-sm">
              {skipped.length === 0 && <p className="text-muted-foreground">{t("claim.allToolsUsed")}</p>}
              {skipped.map((tool) => (
                <div key={tool} className="flex justify-between border-b border-border/30 py-1 last:border-0">
                  <span className="text-muted-foreground line-through">{toolLabel(t, tool)}</span>
                  <span className="text-xs text-muted-foreground">{skipReason(t, tool)}</span>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card>
            <CardHeader><CardTitle>{t("claim.facts")}</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-sm">
              <Fact label={t("claim.factPolicy")} value={claim.policy_id} />
              <Fact label={t("claim.factClaimant")} value={claim.claimant_id} />
              <Fact label={t("claim.factEstimate")} value={claim.amount_est != null ? `$${claim.amount_est}` : null} />
              <Fact label={t("claim.factReserve")} value={claim.reserve != null ? `$${claim.reserve}` : null} />
              <Fact label={t("claim.factPaid")} value={claim.paid != null ? `$${claim.paid}` : null} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>{t("claim.stateMachine")}</CardTitle></CardHeader>
            <CardContent className="space-y-0.5 text-xs">
              {STATES.map((s) => {
                const here = s === claim.state;
                const seen = reached.has(s);
                return (
                  <div key={s} className={`rounded px-2 py-1 ${here ? "bg-primary/20 font-semibold text-primary" : seen ? "text-foreground" : "text-muted-foreground/40"}`}>
                    {here ? "▶ " : seen ? "✓ " : "· "}{s}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        </aside>
      </div>
    </main>
  );
}

function DecisionLog({ decisions, events }: { decisions: ClaimDetail["decisions"]; events: ClaimEvent[] }) {
  const t = useT();
  return (
    <Card>
      <CardHeader><CardTitle>{t("claim.decisionLog")}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {decisions.length === 0 && <p className="text-muted-foreground">{t("claim.noDecisions")}</p>}
        {decisions.map((d) => (
          <div key={d.id} className="border-b border-border/30 pb-2 last:border-0">
            <div className="flex items-center justify-between">
              <span className="font-medium">{d.decision_type}{d.rule_id ? ` · ${d.rule_id}` : ""}</span>
              <span className="text-xs text-muted-foreground">
                {d.model ?? ""}{d.confidence != null ? ` · conf ${d.confidence}` : ""}
                {d.tokens_in != null ? ` · ${(d.tokens_in ?? 0) + (d.tokens_out ?? 0)} tok` : ""}
                {d.latency_ms != null ? ` · ${d.latency_ms}ms` : ""}
              </span>
            </div>
            {Array.isArray(d.alternatives) && d.alternatives.length > 0 && (
              <div className="mt-1 text-xs text-muted-foreground">
                {t("claim.alternatives")}{" "}
                {d.alternatives.map((a, i) => (
                  <span key={i} className="mr-2">
                    {(a as { label?: string; workflow?: string }).label ??
                      (a as { workflow?: string }).workflow}{" "}
                    {(a as { p?: number }).p}
                  </span>
                ))}
              </div>
            )}
            {Array.isArray(d.citations) && d.citations.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {d.citations.map((c) => (
                  <span key={String(c)} className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-xs text-emerald-300">
                    📎 {String(c)}
                  </span>
                ))}
              </div>
            )}
            {d.model && <details className="mt-2">
              <summary className="w-fit cursor-pointer text-xs font-medium text-primary">{t("evidence.readRequest")}</summary>
              <ModelRequest decision={d} events={events} />
            </details>}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function Fact({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div className="flex justify-between border-b border-border/40 py-1 last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono">{value ?? "—"}</span>
    </div>
  );
}
