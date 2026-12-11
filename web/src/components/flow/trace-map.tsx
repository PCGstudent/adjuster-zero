"use client";

import { useId, useRef, useState } from "react";
import {
  ArrowDownToLine, Check, ChevronRight, FileSearch, GitBranch, ListFilter,
  MousePointer2, ScanLine, X,
} from "lucide-react";
import { useT } from "@/i18n";
import type { ClaimDetail } from "@/lib/types";
import { STAGES, WORKFLOWS, type Snapshot, type Workflow } from "./evidence-data";
import { StageInspector, type InspectedStage } from "./stage-inspector";
import { retrievalsFor } from "./inspection-data";
import { TeamTraceMap } from "./team-trace-map";
import { hasClaimsTeam, isTraceRole } from "./team-trace-data";
import s from "./run-evidence.module.css";

const icons = [ArrowDownToLine, ScanLine, ListFilter, FileSearch, GitBranch];
type Badge = "llm" | "rag" | "rule" | "offline" | "tool" | "intake";
type StageBadges = Record<(typeof STAGES)[number], Badge[]>;
type Selection = { stage: InspectedStage; workflow?: Workflow };

// Badges describe evidence that has arrived in this claim. A past assessment is
// still inspectable while additional information triggers a fresh investigation.
function stageBadges(detail: ClaimDetail | null): StageBadges {
  const badges: StageBadges = { intake: [], extract: [], classify: [], investigate: [], route: [] };
  if (!detail) return badges;
  const tasks = new Set(detail.events.filter(e => e.type.startsWith("llm.")).map(e => e.data.task));
  const modelFor = (kind: string) => detail.decisions.find(d => d.decision_type === kind)?.model;
  const actualModel = (task: string) => tasks.has(task) || Boolean(modelFor(task) && modelFor(task) !== "offline");
  if (detail.events.some(e => e.type === "claim.received")) badges.intake.push("intake");
  if (tasks.has("vision") || detail.decisions.some(d => d.output?.task === "vision" && d.model && d.model !== "offline")) badges.intake.push("llm");
  for (const phase of ["extract", "classify"] as const) {
    if (actualModel(phase)) badges[phase].push("llm");
    else if (modelFor(phase) === "offline") badges[phase].push("offline");
  }
  const searches = retrievalsFor(detail);
  if (searches.some(search => search.purpose !== "tiebreak")) badges.investigate.push("rag");
  else if (detail.tool_calls.some(call => call.tool === "policy_lookup" || call.tool === "repair_cost_estimator")) badges.investigate.push("tool");
  if (tasks.has("coverage") || tasks.has("narrative") ||
    detail.decisions.some(d => d.model && d.model !== "offline" && d.output && ("covered" in d.output || "plausible" in d.output))) {
    badges.investigate.push("llm");
  }
  if (detail.decisions.some(d => d.decision_type === "route") || detail.events.some(e => e.type === "claim.routed") || actualModel("tiebreak")) badges.route.push("rule");
  if (searches.some(search => search.purpose === "tiebreak")) badges.route.push("rag");
  if (actualModel("tiebreak")) badges.route.push("llm");
  return badges;
}

function branch(index: number) {
  const center = index * 36 + 18;
  return index === 4 ? "M 0 162 H 72" : `M 0 162 H 21 Q 30 162 30 153 V ${center + 9} Q 30 ${center} 39 ${center} H 72`;
}

export function TraceMap({ run, live, detail, initialStage, teamPreview = false }: {
  run: Snapshot; live: boolean; detail: ClaimDetail | null; initialStage?: InspectedStage; teamPreview?: boolean;
}) {
  const t = useT();
  const [selected, setSelected] = useState<Selection | null>(initialStage ? { stage: initialStage } : null);
  const panelId = useId();
  const inspector = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const next = live ? STAGES.findIndex((_, i) => !run.reached.has(i)) : -1;
  const badges = stageBadges(detail);
  const team = detail ? hasClaimsTeam(detail) : teamPreview;
  const canInspectStage = (stage: typeof STAGES[number]) => Boolean(detail) && (run.reached.has(STAGES.indexOf(stage)) || badges[stage].length > 0);
  const inspectable = selected && (isTraceRole(selected.stage) ? team : !!detail);
  const history = new Set(detail?.events.filter(e => e.type === "claim.routed").map(e => e.data.workflow));
  if (run.workflow) history.add(run.workflow);
  function choose(stage: InspectedStage, button: HTMLButtonElement, workflow?: Workflow) {
    if (selected?.stage === stage && selected.workflow === workflow) {
      setSelected(null);
      return;
    }
    trigger.current = button;
    setSelected({ stage, workflow });
    requestAnimationFrame(() => {
      if (inspector.current && inspector.current.getBoundingClientRect().top > window.innerHeight - 230) {
        inspector.current.scrollIntoView({ block: "start", behavior: "instant" });
      }
    });
  }
  function close() {
    setSelected(null);
    trigger.current?.focus({ preventScroll: true });
  }
  return <>
    <div className={s.canvas}>
      {team ? <TeamTraceMap detail={detail} run={run} live={live} panelId={panelId} selected={selected} choose={choose} canInspectStage={canInspectStage} /> : <>
      <div className={s.mapHead}><span>{t("evidence.stages")}</span><span>{t("evidence.routes")}</span></div>
      <div className={s.map}>
        <ol className={s.stages}>
          {STAGES.map((stage, i) => {
            const Icon = icons[i];
            const reached = run.reached.has(i);
            const canInspect = canInspectStage(stage);
            const label = t(`evidence.stage.${stage}`);
            return <li key={stage} data-state={reached ? "recorded" : i === next ? "live" : "pending"} aria-current={i === next ? "step" : undefined}>
              <button type="button" className={s.stageButton} disabled={!canInspect}
                aria-label={canInspect ? t("evidence.inspectStage", { stage: label }) : label}
                aria-controls={canInspect ? panelId : undefined} aria-expanded={canInspect ? selected?.stage === stage : undefined}
                onClick={e => choose(stage, e.currentTarget)}>
                <span className={s.stageIcon}><Icon size={15} strokeWidth={1.7} aria-hidden="true" /></span>
                <span className={s.stageName}>{label}
                  {badges[stage].length > 0 && <span className={s.stageBadges}>{badges[stage].map(b =>
                    <span key={b} data-kind={b}>{t(`evidence.actor.${b}`)}</span>)}</span>}
                </span>
                {canInspect && <ChevronRight className={s.inspectArrow} size={13} aria-hidden="true" />}
              </button>
            </li>;
          })}
        </ol>
        <svg className={s.connections} viewBox="0 0 72 180" preserveAspectRatio="none" aria-hidden="true">
          {WORKFLOWS.map((w, index) => <path key={w} d={branch(index)} />)}
          {run.workflow && <path className={s.selectedPath} d={branch(WORKFLOWS.indexOf(run.workflow))} />}
        </svg>
        <ul className={s.routes}>{WORKFLOWS.map(w => {
          const canInspect = history.has(w);
          const label = `${w} · ${t(`evidence.workflow.${w}`)}`;
          const expanded = selected?.stage === "outcome" && (selected.workflow ?? run.workflow) === w;
          return <li key={w} data-selected={run.workflow === w} data-visited={canInspect}>
            <button type="button" className={s.routeButton} disabled={!canInspect} aria-label={canInspect ? t("evidence.inspectStage", { stage: label }) : label}
              aria-expanded={canInspect ? expanded : undefined} aria-controls={canInspect ? panelId : undefined}
              onClick={e => choose("outcome", e.currentTarget, w)}>
              <span className={s.routeCode}>{w}</span><span className={s.routeLabel}>{t(`evidence.workflow.${w}`)}</span>
              {run.workflow === w && <Check size={12} aria-label={t("evidence.chosen")} />}
              {canInspect && <ChevronRight size={13} aria-hidden="true" />}
            </button>
          </li>;
        })}</ul>
      </div></>}
      {(team || detail) && <p className={s.inspectHint}><MousePointer2 size={12} aria-hidden="true" />{t(team ? (detail ? "evidence.teamMap.hint" : "evidence.teamMap.previewHint") : "evidence.inspectHint")}</p>}
    </div>
    <div id={panelId} ref={inspector} hidden={!inspectable} className={s.inspector}
      onKeyDown={e => { if (e.key === "Escape" && !e.defaultPrevented) { e.stopPropagation(); close(); } }}>
      {selected && inspectable && <>
        <button type="button" className={s.dismiss} aria-label={t("evidence.closeInspector")} onClick={close}><X size={15} /></button>
        <StageInspector key={selected.stage + (selected.workflow ?? "")} stage={selected.stage} workflow={selected.workflow} detail={detail} />
      </>}
    </div>
  </>;
}
