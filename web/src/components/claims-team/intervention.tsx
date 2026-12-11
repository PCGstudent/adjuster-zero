"use client";

import { ArrowRight, FileSearch, GitPullRequest, MessageCircleQuestion, ScanSearch, ShieldCheck } from "lucide-react";
import { useLang } from "@/i18n";
import type { ClaimDetail } from "@/lib/types";
import { recordedTime } from "@/components/flow/evidence-data";
import { asText } from "@/components/flow/inspection-data";
import { QuestionOrigin } from "@/components/question-origin";
import { CallLinks, EvidenceRefs, label } from "./evidence";
import { refsOf, teamTurns, type TeamFilter, type TeamTurn } from "./team-data";
import s from "./team.module.css";

const icons = { coverage: ShieldCheck, investigation: ScanSearch, manager: GitPullRequest };
const checkpoints = ["FAILED", "WITHDRAWN", "CLOSED", "DENIED", "ESCALATED", "REVIEW_PENDING", "INFO_PENDING"];

export function AgentIntervention({ detail, turn }: { detail: ClaimDetail; turn: TeamTurn }) {
  const { t, lang } = useLang();
  const { role, round, events, calls, sources } = turn;
  if (!events.length) return null;
  const Icon = icons[role];
  const tools = events.filter((e) => e.type === "agent.tool_selected");
  const findings = events.filter((e) => e.type === "agent.finding");
  const handoffs = events.filter((e) => e.type === "agent.handoff" && asText(e.data.to));
  const stopped = checkpoints.includes(detail.claim.state) || calls.some((c) => c.events.some((e) => e.type === "llm.failed"));
  return <li className={s.turn} data-role={role} data-round={round}>
    <div className={s.roleMark}><Icon size={18} strokeWidth={1.7} aria-hidden="true" /></div>
    <div className={s.turnBody}>
      <header><h4>{t(`evaluation.agents.${role}`)}</h4>
        <time dateTime={events[0].ts}>{recordedTime(events[0].ts, lang)}</time></header>
      {tools.map((e, i) => <div key={e.id ?? i} className={s.toolChoice}>
        <div><FileSearch size={14} aria-hidden="true" /><span>{t("evaluation.tool")}</span>
          <strong title={asText(e.data.tool)}>{label(t, "tools", asText(e.data.tool))}</strong></div>
        {asText(e.data.summary) && <p>{asText(e.data.summary)}</p>}
        <EvidenceRefs ids={e.data.tool_call_id != null ? [`tool:${e.data.tool_call_id}`] : refsOf(e.data.evidence_refs)}
          detail={detail} scope={sources} />
      </div>)}
      {findings.map((e, i) => <div key={e.id ?? i} className={s.finding}>
        {asText(e.data.summary) && <p>{asText(e.data.summary)}</p>}
        {asText(e.data.action) && role === "manager" && <span className={s.decision} data-action={asText(e.data.action)}>
          {label(t, "decisions", asText(e.data.action))}{asText(e.data.recommendation) && ` · ${e.data.recommendation}`}
        </span>}
        {asText(e.data.question) && <><blockquote className={s.question}><MessageCircleQuestion size={15} aria-hidden="true" />{asText(e.data.question)}</blockquote>
          <QuestionOrigin value={e.data.question_source} /></>}
        {asText(e.data.exposure_quote) && <blockquote className={s.quote}><small>{t("evaluation.exposure")}</small><q>{asText(e.data.exposure_quote)}</q></blockquote>}
        <EvidenceRefs ids={refsOf(e.data.evidence_refs)} detail={detail} scope={sources} />
      </div>)}
      {!findings.length && <p className={s.soft}>{t(stopped ? "evaluation.statuses.unavailable" : "evaluation.noResult")}</p>}
      <CallLinks calls={calls.map((call) => ({ id: call.id, name: t(`evaluation.stages.${call.kind}`), request: call }))} detail={detail} />
      {handoffs.map((e, i) => <div className={s.handoff} key={e.id ?? i}>
        <ArrowRight size={13} aria-hidden="true" />{t("evaluation.handoff")} <strong>{label(t, "agents", asText(e.data.to))}</strong>
        {!findings.length && <EvidenceRefs ids={refsOf(e.data.evidence_refs)} detail={detail} scope={sources} />}
      </div>)}
    </div>
  </li>;
}

export function TeamInterventions({ detail, ...filter }: { detail: ClaimDetail } & TeamFilter) {
  return <InterventionList detail={detail} turns={teamTurns(detail, filter)} />;
}

export function InterventionList({ detail, turns }: { detail: ClaimDetail; turns: TeamTurn[] }) {
  if (!turns.length) return null;
  return <ol className={s.timeline}>{turns.map((turn) =>
    <AgentIntervention key={`${detail.claim.id}-${turn.round}-${turn.role}`} detail={detail} turn={turn} />)}</ol>;
}
