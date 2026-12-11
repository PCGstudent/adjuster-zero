"use client";

import {
  ArrowDown, ArrowDownToLine, ArrowRight, Check, ChevronRight, Circle, FileSearch, GitPullRequest,
  Layers3, ListFilter, Scale, ScanLine, ScanSearch, ShieldCheck,
} from "lucide-react";
import { useT } from "@/i18n";
import type { TKey } from "@/i18n/types";
import type { ClaimDetail } from "@/lib/types";
import { STAGES, WORKFLOWS, type Snapshot, type Workflow } from "./evidence-data";
import type { InspectedStage } from "./stage-inspector";
import { teamProjection } from "./team-trace-data";
import s from "./team-trace-map.module.css";

const prepIcons = [ArrowDownToLine, ScanLine, ListFilter, FileSearch];
const roleIcons = { coverage: ShieldCheck, investigation: ScanSearch, manager: GitPullRequest };
interface Props {
  detail: ClaimDetail | null; run: Snapshot; live: boolean; panelId: string;
  selected: { stage: InspectedStage; workflow?: Workflow } | null;
  canInspectStage: (stage: (typeof STAGES)[number]) => boolean;
  choose: (stage: InspectedStage, button: HTMLButtonElement, workflow?: Workflow) => void;
}

export function TeamTraceMap({ detail, run, live, panelId, selected, canInspectStage, choose }: Props) {
  const t = useT();
  const team = teamProjection(detail);
  const latest = team.current;
  const visited = new Set(detail?.events.filter((e) => e.type === "claim.routed").map((e) => e.data.workflow));
  if (run.workflow) visited.add(run.workflow);
  const next = live ? STAGES.findIndex((_, i) => !run.reached.has(i)) : -1;
  const latestRoute = latest.findLast((e) => e.type === "claim.routed");
  const ruleLabel = latestRoute && !run.evidenceReferral ? [latestRoute.data.rule_id, latestRoute.data.workflow].filter(Boolean).join(" → ") : "";
  const claimantWaiting = run.state === "INFO_PENDING" && latest.some((e) => e.type === "claim.parked");
  const reviewWaiting = run.state === "REVIEW_PENDING" && latest.some((e) => e.type === "approval.requested");
  const manager = team.roles[2];
  const preparation = STAGES.filter((stage) => stage !== "route");
  function roleNode(turn: typeof manager) {
    const { role, status, finding, handoff, tool } = turn, Icon = roleIcons[role];
    const label = t(`evaluation.agents.${role}`);
    const stageLabel = t("evidence.inspectStage", { stage: label });
    let statusText = t(`evidence.teamMap.progress.${status}` as TKey);
    if (handoff?.data.to === "manager") statusText = t("evidence.teamMap.toManager");
    else if (handoff?.data.to === "claimant") statusText = t("evidence.teamMap.toClaimant");
    else if (handoff?.data.to === "router") statusText = t("evidence.teamMap.toRules");
    else if (role === "manager" && status === "waiting") {
      const coverageReady = team.roles[0].handoff?.data.to === "manager";
      const investigationReady = team.roles[1].handoff?.data.to === "manager";
      statusText = t(coverageReady && investigationReady ? "evidence.teamMap.receivedBoth" : coverageReady ? "evidence.teamMap.awaitInvestigation"
        : investigationReady ? "evidence.teamMap.awaitCoverage" : "evidence.teamMap.awaitSpecialists");
    }
    const action = finding?.data.action;
    const note = role === "manager" && action === "clarify" && typeof finding?.data.field === "string"
      ? t(`evidence.field.${finding.data.field}` as TKey) : role === "manager" && typeof action === "string"
      ? [t(`evaluation.decisions.${action}` as TKey), typeof finding?.data.recommendation === "string" && finding.data.recommendation].filter(Boolean).join(" · ")
      : typeof tool?.data.tool === "string" ? t(`evaluation.tools.${tool.data.tool}` as TKey) : "";
    return <button type="button" className={s.agent} data-role={role} data-progress={status} key={role}
      aria-controls={panelId} aria-expanded={selected?.stage === role} aria-label={`${stageLabel} · ${statusText}`}
      onClick={(event) => choose(role, event.currentTarget)}>
      <Icon className={s.agentIcon} size={19} strokeWidth={1.7} aria-hidden="true" />
      <span className={s.agentText}><strong>{label}</strong>
        <small><i aria-hidden="true" />{statusText}{note && <span> · {note}</span>}</small>
      </span>
      {handoff && <Check className={s.done} size={13} aria-hidden="true" />}<ChevronRight size={14} className={s.chevron} aria-hidden="true" />
    </button>;
  }
  return <section className={s.map} aria-label={t("evidence.teamMap.title")}>
    <ol className={s.prep} aria-label={t("evidence.stages")}>
      {preparation.map((stage, i) => {
        const Icon = prepIcons[i];
        const label = t(`evidence.stage.${stage}`);
        return <li key={stage}><button type="button" disabled={!canInspectStage(stage)}
          aria-expanded={selected?.stage === stage} aria-controls={panelId} aria-label={t("evidence.inspectStage", {stage: label})}
          data-progress={run.reached.has(i) ? "handed" : i === next ? "active" : "waiting"} onClick={(e) => choose(stage, e.currentTarget)}>
          <Icon size={13} aria-hidden="true" /><span>{label}</span>
        </button>{i < preparation.length - 1 && <ChevronRight className={s.prepArrow} size={11} aria-hidden="true" />}</li>;
      })}
    </ol>
    <div className={s.teamHead}>
      <h3><Layers3 size={15} aria-hidden="true" />{t("evidence.teamMap.title")}</h3>
      <span data-preview={!detail}>{!detail ? t("evidence.teamMap.preview") : team.round != null ? t("evaluation.round", { n: team.round }) :
        t(team.resumed ? "evidence.teamMap.newEvidence" : "evidence.teamMap.awaitTeam")}</span>
    </div>
    <div className={s.agents}>
      <div className={s.specialists}>{roleNode(team.roles[0])}{roleNode(team.roles[1])}</div>
      <svg className={s.join} viewBox="0 0 42 100" preserveAspectRatio="none" aria-hidden="true">
        <path data-done={!!team.roles[0].handoff} d="M0 24 H10 Q18 24 18 32 V42 Q18 50 26 50 H42" />
        <path data-done={!!team.roles[1].handoff} d="M0 76 H10 Q18 76 18 68 V58 Q18 50 26 50 H42" />
      </svg>
      {roleNode(manager)}
    </div>
    <div className={s.engine}>
      <button type="button" disabled={!canInspectStage("route")} aria-controls={panelId} aria-expanded={selected?.stage === "route"}
        aria-label={t("evidence.inspectStage", {stage:t("evidence.teamMap.rules")})} onClick={(e) => choose("route", e.currentTarget)}>
        <Scale size={14} aria-hidden="true" /><strong>{t("evidence.teamMap.rules")}</strong>
        {ruleLabel && <code>{ruleLabel}</code>}{canInspectStage("route") && <ChevronRight size={13} aria-hidden="true" />}
      </button>
      {claimantWaiting || reviewWaiting ? <span className={s.waiting}><Circle size={7} fill="currentColor" aria-hidden="true" />
        {t(claimantWaiting ? "evidence.teamMap.waitClaimant" : "evidence.teamMap.waitReviewer")}</span> :
        !ruleLabel && <span className={s.engineStatus}><ArrowDown size={11} aria-hidden="true" />
          {t(run.evidenceReferral ? "evidence.teamMap.stoppedBeforeRoute" : manager.handoff ? "evidence.teamMap.awaitRoute" : "evidence.teamMap.nextRoute")}</span>}
    </div>
    <ul className={s.routes} aria-label={t("evidence.routes")}>{WORKFLOWS.map((w) => {
      const active = run.workflow === w;
      const label = t(`evidence.workflow.${w}`);
      return <li key={w}><button type="button" disabled={!visited.has(w)} aria-controls={panelId}
        aria-expanded={selected?.stage === "outcome" && (selected.workflow ?? run.workflow) === w}
        aria-label={t("evidence.inspectStage", {stage:`${w} · ${label}`})} data-current={active} data-visited={visited.has(w)} data-workflow={w}
        onClick={(e) => choose("outcome", e.currentTarget, w)}>
        <strong>{w}{active ? <Check size={11} aria-hidden="true" /> : visited.has(w) ? <ArrowRight size={10} aria-hidden="true" /> : null}</strong>
        <span>{label}</span>
      </button></li>;
    })}</ul>
  </section>;
}
