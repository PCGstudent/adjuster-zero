"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Activity, ArrowUpRight, ChevronDown, Circle,
  CircleCheck, CirclePause, FileText, GitBranch, Route,
  ScanLine, ShieldAlert, Sparkles, Wrench,
} from "lucide-react";
import { CauseEvidence, ClaimActions } from "@/components/claim-actions";
import { checkingIntent, reviewingExclusion } from "@/lib/cause-verification";
import { useLang, useT } from "@/i18n";
import type { AgentDecision, ClaimDetail, ClaimEvent } from "@/lib/types";
import type { EvaluationCase } from "@/lib/evaluation-types";
import type { TKey } from "@/i18n/types";
import {
  activityRows, decisionLabel, decisionSummary, fieldLabel, modelLabel, money,
  reasonText, recordedTime, runSnapshot, runTitle, score,
  type RunStatus, type Snapshot,
} from "./evidence-data";
import { TraceMap } from "./trace-map";
import type { InspectedStage } from "./stage-inspector";
import { ModelRequest } from "./model-request";
import { RetrievalEvidence, retrievalsFor } from "./retrieval-evidence";
import { callEvents } from "./inspection-data";
import styles from "./run-evidence.module.css";

interface Props {
  detail: ClaimDetail | null;
  claimId: string | null;
  submitting?: boolean;
  initialStage?: InspectedStage;
  showRecordLink?: boolean;
  teamPreview?: boolean;
  followUp?: EvaluationCase["follow_up"];
  loadError?: string | null;
}

function DecisionFacts({ detail, run }: { detail: ClaimDetail; run: Snapshot }) {
  const { lang, t } = useLang();
  const claim = detail.claim;
  if (!run.investigation && !run.workflow) return null;
  const covered = run.investigation?.covered;
  const payout = run.payout;
  const capped = payout?.limit != null && payout.net + 0.005 < Math.max(0, payout.gross - payout.deductible);
  const showCalculation = payout && (payout.deductible > 0 || capped);
  const pendingCircumstances = checkingIntent(run.cause) || reviewingExclusion(run.cause);
  const facts = [
    { label: t(run.heldProposal && covered != null ? "claim.recordedCoverage" : "evidence.coverage"),
      value: covered == null ? pendingCircumstances ? t("claim.coveragePending") : "—" : t(covered ? "evidence.covered" : "evidence.uncovered") },
    ...(!showCalculation ? [{ label: t("evidence.estimate"), value: claim.amount_est == null ? "—" : money(claim.amount_est, lang) }] : []),
    { label: t("evidence.fraud"), value: claim.fraud_score == null ? "—" : score(claim.fraud_score, lang) },
    { label: t("evidence.paid"), value: claim.paid == null ? "—" : money(claim.paid, lang) },
  ];
  return (
    <>
      {showCalculation && (
        <div className={styles.calculation}>
          <dl aria-label={t("evidence.calculation")}>
            <div><dt>{t("evidence.estimate")}</dt><dd>{money(payout.gross, lang)}</dd></div>
            <div><dt><span aria-hidden="true">−</span>{t("evidence.deductible")}</dt><dd>{money(payout.deductible, lang)}</dd></div>
            <div><dt><span aria-hidden="true">→</span>{t(run.heldProposal || run.authorityUnavailable ? "claim.recordedProposal" : run.requestedAction.type === "pay" ? "evidence.proposedPayment" : "evidence.netEstimate")}</dt>
              <dd>{money(run.heldProposal && typeof run.requestedAction.amount === "number" ? run.requestedAction.amount : payout.net, lang)}</dd></div>
          </dl>
          {capped && payout.limit != null && <small>{t("evidence.capped", { limit: money(payout.limit, lang) })}</small>}
          {payout.net === 0 && payout.deductible >= payout.gross && payout.gross > 0 && <small>{t("evidence.withinDeductible")}</small>}
        </div>
      )}
      <dl className={styles.facts} data-compact={Boolean(showCalculation)} aria-label={t("evidence.facts")}>
        {facts.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
    </>
  );
}

function IntakeFacts({ run }: { run: Snapshot }) {
  const t = useT();
  if (!run.hasExtraction) return null;
  const facts = (
    <dl className={styles.intakeFacts} aria-label={t("evidence.intakeFacts")}>
      {["policy_number", "loss_date", "loss_location"].map((key) => {
        const missing = run.missingIntake.includes(key);
        const value = run.intake[key];
        const quote = run.intakeQuotes[key];
        return (
          <div key={key} data-missing={missing}>
            <dt>{fieldLabel(t, key)}</dt>
            <dd>{missing ? t("evidence.incomplete") : typeof value === "string" && value ? value : "—"}
              {!missing && (run.supplied.has(key) ? <small>{t("evidence.provided")}</small> : quote && <small><q>{quote}</q></small>)}
            </dd>
          </div>
        );
      })}
    </dl>
  );
  if (!run.workflow || run.state === "INFO_PENDING") return facts;
  return <details className={styles.intakeFold}><summary><ScanLine size={13} aria-hidden="true" />{t("evidence.intakeFacts")}<ChevronDown size={12} aria-hidden="true" /></summary>{facts}</details>;
}

interface ModelCall {
  key: string; ts: string; decision?: AgentDecision; started?: ClaimEvent; trail: ClaimEvent[];
}

function modelCalls(detail: ClaimDetail): ModelCall[] {
  const matched = new Set<ClaimEvent>();
  const calls: ModelCall[] = [];
  for (const decision of detail.decisions.filter(d => d.model)) {
    const trail = callEvents(decision, detail.events);
    const started = trail.find(e => e.type === "llm.started");
    if (started) matched.add(started);
    calls.push({ decision, trail, started, ts: started?.ts ?? decision.ts,
      key: started ? `event-${started.id}` : `decision-${decision.id}-${decision.ts}` });
  }
  for (const started of detail.events.filter(e => e.type === "llm.started" && !matched.has(e))) {
    calls.push({ started, ts: started.ts, key: `event-${started.id}`, trail: callEvents(null, detail.events, started) });
  }
  return calls.sort((a, b) => b.ts.localeCompare(a.ts));
}

function RunRecords({ detail }: { detail: ClaimDetail }) {
  const { lang, t } = useLang();
  const [view, setView] = useState<"activity" | "models" | "sources">("activity");
  const [expanded, setExpanded] = useState(false);
  const activity = activityRows(t, lang, detail);
  const models = modelCalls(detail);
  const searches = retrievalsFor(detail);
  const counts = { activity: activity.length, models: models.length, sources: searches.length };

  return (
    <section className={styles.records} aria-label={t("evidence.recorded")}>
      <div className={styles.selectView} role="group" aria-label={t("evidence.recorded")}>
        {(["activity", "models", "sources"] as const).map((key) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}>
            {t(`evidence.${key}`)}<span>{counts[key]}</span>
          </button>
        ))}
      </div>
      {view === "activity" && (
        <>
          {activity.length === 0 && <p className={styles.empty}>{t("evidence.noActivity")}</p>}
          <ol className={styles.log}>
            {(expanded ? activity : activity.slice(0, 4)).map((row) => {
              const Icon = row.error ? ShieldAlert : row.source === "tool" ? Wrench : row.code.startsWith("llm.") ? Sparkles : Activity;
              const call = row.source === "event" && row.code.startsWith("llm.") ? models.find(m => m.trail.includes(row.event)) : undefined;
              return (
                <li key={row.key}>
                  <details className={styles.entry}>
                    <summary>
                      <Icon className={styles.recordIcon} size={14} aria-hidden="true" />
                      <span className={styles.entryTitle}>{row.title}</span>
                      <time dateTime={row.ts} title={row.ts}>{recordedTime(row.ts, lang)}</time>
                      <ChevronDown size={12} aria-hidden="true" />
                    </summary>
                    <div className={styles.entryBody}>
                      <code>{row.code}</code>
                      {row.text && <p>{row.text}</p>}
                      {call ? <ModelRequest decision={call.decision} started={call.started} events={detail.events} />
                        : row.source === "tool" && row.code === "guideline_search" ? <RetrievalEvidence detail={detail} only={row.call} />
                        : Object.keys(row.data).length > 0 && <pre>{JSON.stringify(row.data, null, 2)}</pre>}
                    </div>
                  </details>
                </li>
              );
            })}
          </ol>
          {activity.length > 4 && <button className={styles.more} type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? t("evidence.seeLess") : t("evidence.seeAll", { n: activity.length })}
          </button>}
        </>
      )}
      {view === "models" && (
        <div className={styles.modelList}>
          {!models.length && <p className={styles.empty}>{t("evidence.noModels")}</p>}
          {models.map(({ key, decision: d, started, ts, trail }) => {
            const summary = d && decisionSummary(t, d);
            const measure = d?.decision_type === "extract" ? "evidence.completeness" :
              d?.output && ("plausible" in d.output || d.output.task === "narrative") ? "evidence.coherence" : "evidence.confidence";
            const label = d ? decisionLabel(t, d) : t(`evidence.task.${String(started?.data.task)}` as TKey);
            return (
              <details key={key} className={styles.model}>
                <summary>
                  <span className={styles.modelIcon}><Sparkles size={14} aria-hidden="true" /></span>
                  <span><strong>{label}</strong><small>{modelLabel(d?.model ?? String(started?.data.model ?? ""), t)}</small></span>
                  {d?.latency_ms != null ? <span className={styles.duration}>{d.latency_ms.toLocaleString(lang)} ms</span>
                    : !d && <span className={styles.duration}>{t(trail.some(e => e.type === "llm.failed") ? "evidence.eventKind.failed" :
                      trail.some(e => e.type === "llm.completed") ? "evidence.eventKind.finished" : "evidence.active")}</span>}
                  <ChevronDown size={12} aria-hidden="true" />
                </summary>
                <div className={styles.modelBody}>
                  {summary && <p>{summary}</p>}
                  <code>
                    {recordedTime(ts, lang)}{d?.confidence != null && ` · ${Math.round(d.confidence * 100)}% ${t(measure)}`}
                    {d?.model !== "offline" && d?.tokens_in != null && d.tokens_out != null && ` · ${t("evidence.tokens", { input: d.tokens_in, output: d.tokens_out })}`}
                  </code>
                  <ModelRequest decision={d} started={started} events={detail.events} />
                </div>
              </details>
            );
          })}
        </div>
      )}
      {view === "sources" && <RetrievalEvidence detail={detail} />}
    </section>
  );
}

export function RunEvidence({ detail, claimId, submitting = false, loadError, initialStage, showRecordLink = true, teamPreview = false, followUp }: Props) {
  const { t, lang } = useLang();
  const current = detail?.claim?.id === claimId ? detail : null;
  const run = runSnapshot(current);
  const askingCause = run.state === "INFO_PENDING" && run.workflow === "W4" && run.missing.includes("loss_cause");
  const intentReferral = run.state === "ESCALATED" && (run.rule === "R-INTENT" || run.reasonCode === "INTENT_COVERAGE_REVIEW");
  const showOutcomeFirst = run.evidenceReferral || run.heldProposal || run.authorityUnavailable || intentReferral || (askingCause && checkingIntent(run.cause));
  const status: RunStatus = loadError ? "error" : current ? run.status : submitting ? "sending" : claimId ? "live" : "idle";
  const title = loadError ? t("evidence.loadingError") : runTitle(t, run, Boolean(current), submitting, claimId);
  const liveModel = status === "live" && run.pendingModel ? String(run.pendingModel.data.model ?? "") : "";
  const heading = reasonText(t, run, lang) || (status === "idle" ? t("evidence.idleHint") : "");
  const modelTag = run.models.some((name) => name.startsWith("gemini-")) ? "Gemini" : modelLabel(run.models[0], t);
  const StatusIcon = status === "done" ? CircleCheck : status === "paused" ? CirclePause :
    status === "escalated" || status === "error" ? ShieldAlert : status === "idle" ? Circle : Activity;
  const map = <TraceMap key={claimId ?? "waiting"} detail={current} run={run} live={Boolean(current) && status === "live"}
    initialStage={initialStage} teamPreview={teamPreview} />;
  return (
    <section className={styles.panel} data-status={status} aria-label={t("evidence.title")}>
      <header className={styles.header}>
        <div className={styles.sectionTitle}><span className={styles.headerIcon}><Route size={19} aria-hidden="true" /></span><h2>{t("evidence.title")}</h2></div>
        <div className={styles.indicators}>
          {modelTag && <span className={styles.modelTag} title={run.models.join(", ")}><Sparkles size={12} aria-hidden="true" />{modelTag}</span>}
          <span className={styles.status}><StatusIcon size={12} aria-hidden="true" />{t(`evidence.status.${status}`)}</span>
        </div>
      </header>
      {!showOutcomeFirst && map}
      <div className={styles.verdict}>
        <div className={styles.verdictLine}>
          <h3 aria-live="polite" aria-atomic="true">{title}</h3>
          {run.rule && <span className={styles.rule}>{t("evidence.rule", { code: run.rule })}</span>}
          {run.evidenceReferral && <code className={styles.rule}>{run.reasonCode}</code>}
        </div>
        {liveModel && <span className={styles.modelName}><Sparkles size={12} aria-hidden="true" />{liveModel}</span>}
        {heading && <p className={styles.reason}>{heading}</p>}
        {intentReferral && run.cause && current && <CauseEvidence cause={run.cause} detail={current} />}
        {loadError && <p role="alert" className={styles.reason}>{loadError}</p>}
        {run.missing.some((name) => !run.missingIntake.includes(name)) && !askingCause && <p className={styles.reason}>{t("evidence.missing")} · {run.missing.map((field) => fieldLabel(t, field)).join(", ")}</p>}
        {askingCause && current && <ClaimActions detail={current} followUp={followUp} />}
        <IntakeFacts run={run} />
        {current && <DecisionFacts detail={current} run={run} />}
      </div>
      {showOutcomeFirst && map}
      {current && (
        <>
          <Link href={`/evaluations?claim=${encodeURIComponent(current.claim.id)}&view=assessment`} className={styles.teamLink}>
            <GitBranch size={14} />{t("evidence.teamMap.openEvaluation")}<ArrowUpRight size={13} /></Link>
          {!askingCause && <div className={styles.actions}><ClaimActions detail={current} followUp={followUp} /></div>}
          <RunRecords key={current.claim.id} detail={current} />
          <footer className={styles.footer}>
            {showRecordLink ? <Link href={`/claims/${encodeURIComponent(current.claim.id)}/trace`}
              aria-label={`${t("evidence.openTrace")} · ${current.claim.id}`} title={t("evidence.openTrace")}>
              <FileText size={13} aria-hidden="true" /><code>{current.claim.id}</code>
            </Link> : <span><FileText size={13} aria-hidden="true" /><code>{current.claim.id}</code></span>}
            {showRecordLink && <Link href={`/claims/${current.claim.id}`}>{t("evidence.fullClaim")}<ArrowUpRight size={13} aria-hidden="true" /></Link>}
          </footer>
        </>
      )}
    </section>
  );
}
