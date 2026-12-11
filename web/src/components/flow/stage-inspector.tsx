"use client";

import {
  ArrowDownToLine, ArrowUpRight, Check, ChevronDown, FileSearch, GitBranch, GitPullRequest, ListFilter, Repeat2, ScanLine, ScanSearch, ShieldCheck, TriangleAlert, Workflow as WorkflowIcon,
} from "lucide-react";
import { Fragment, useId, useState, type ReactNode } from "react";
import { useLang, useT } from "@/i18n";
import { eventLabel, toolLabel } from "@/i18n/domain";
import type { Lang, TFunc, TKey } from "@/i18n/types";
import type { AgentDecision, ClaimDetail, ClaimEvent, ToolCall } from "@/lib/types";
import { causeForClaim, checkingIntent, holdReason, needsCauseVerification, paymentCause } from "@/lib/cause-verification";
import { CauseEvidence } from "@/components/claim-actions";
import { QuestionOrigin } from "@/components/question-origin";
import { decisionLabel, fieldLabel, modelLabel, money, recordedTime, STAGES, WORKFLOWS, type Workflow } from "./evidence-data";
import { ModelRequest } from "./model-request";
import { RetrievalEvidence, retrievalsFor } from "./retrieval-evidence";
import { asText as str, callEvents, isObject, taskOf as decisionTask, timeOrder } from "./inspection-data";
import { TeamInterventions } from "@/components/claims-team/intervention";
import { hasRoleRecord, isTraceRole, teamProjection, type TraceRole } from "./team-trace-data";
import styles from "./stage-inspector.module.css";

type ProcessStage = typeof STAGES[number] | "outcome";
export type InspectedStage = ProcessStage | TraceRole;
type Data = Record<string, unknown>;
type Search = ReturnType<typeof retrievalsFor>[number];

interface Pass {
  index: number;
  document?: ClaimEvent;
  nextDocument?: ClaimEvent;
  events: ClaimEvent[];
  tools: ToolCall[];
  decisions: AgentDecision[];
  searches: Search[];
}

const icons = { intake: ArrowDownToLine, extract: ScanLine, classify: ListFilter, investigate: FileSearch, route: GitBranch, outcome: WorkflowIcon,
  coverage: ShieldCheck, investigation: ScanSearch, manager: GitPullRequest };
const required = ["policy_number", "loss_date", "loss_location"];
const reading = new Set(["policy_lookup", "coverage_check", "repair_cost_estimator", "weather_event_verify", "claim_history", "duplicate_claim_check", "fraud_signal_scan"]);
const finalEvents = ["claim.settled", "claim.closed", "claim.denied", "claim.escalated", "claim.compensated", "claim.failed", "claim.replan_limit"];
const actionCalls = ["payment_execute", "document_request_create", "escalate_to_human"];
const tasks: Record<ProcessStage, string[]> = {
  intake: ["vision"], extract: ["extract"], classify: ["classify"], investigate: ["coverage", "narrative"],
  route: ["tiebreak"], outcome: ["letter", "explain"],
};

function obj(value: unknown): Data {
  return isObject(value) ? value : {};
}
function list(value: unknown) { return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []; }
function percent(v: unknown, lang: Lang) { return typeof v === "number" ? v.toLocaleString(lang, { style: "percent", maximumFractionDigits: 1 }) : ""; }
function currency(v: unknown, lang: Lang) { return typeof v === "number" ? money(v, lang) : ""; }
function bool(v: unknown, t: TFunc) { return typeof v === "boolean" ? t(v ? "inspector.yes" : "inspector.no") : ""; }
function translated(t: TFunc, group: string, value: unknown) {
  if (!str(value)) return "";
  const key = `${group}.${value}` as TKey;
  const result = t(key);
  return result === key ? str(value) : result;
}

const fraudSearch = (s: Search) => s.purpose === "tiebreak";

// Separate each document resumption before joining the other recorded streams.
// The stores emit ISO timestamps with microseconds. Date.parse alone drops those.
function tracePasses(detail: ClaimDetail): Pass[] {
  const make = (index: number, document?: ClaimEvent): Pass => ({ index, document, events: [], tools: [], decisions: [], searches: [] });
  const passes = [make(0)];
  for (const e of detail.events) {
    if (e.type === "claim.document_received") {
      passes[passes.length - 1].nextDocument = e;
      passes.push(make(passes.length, e));
    }
    passes[passes.length - 1].events.push(e);
  }
  const at = (ts: string) => passes.findLast((p) => p.document && timeOrder(ts, p.document.ts) >= 0) ?? passes[0];
  for (const d of detail.decisions) at(d.ts).decisions.push(d);
  for (const c of detail.tool_calls) at(c.ts).tools.push(c);
  for (const s of retrievalsFor(detail)) at(s.call.ts).searches.push(s);
  return passes;
}

function lastEvent(p: Pass, type: string) { return p.events.findLast((e) => e.type === type); }
function routeFor(p: Pass) {
  const d = p.decisions.findLast((v) => v.decision_type === "route");
  return { ...d?.output, ...lastEvent(p, "claim.routed")?.data };
}
function routeLabel(w: unknown, t: TFunc) {
  const route = WORKFLOWS.find((v) => v === w);
  return route ? `${route} · ${t(`evidence.workflow.${route}`)}` : str(w);
}
function hasStage(p: Pass, stage: ProcessStage) {
  if (p.decisions.some((d) => tasks[stage].includes(decisionTask(d)))) return true;
  if (p.events.some((e) => e.type.startsWith("llm.") && tasks[stage].includes(str(e.data.task)))) return true;
  switch (stage) {
    case "intake": return !!lastEvent(p, "claim.received");
    case "extract": return !!p.document || !!lastEvent(p, "claim.extracted");
    case "classify": return !!lastEvent(p, "claim.classified");
    case "investigate": return !!p.document || !!lastEvent(p, "claim.investigated") ||
      p.tools.some((c) => reading.has(c.tool)) || p.searches.some((s) => !fraudSearch(s));
    case "route": return !!routeFor(p).workflow || p.searches.some(fraudSearch);
    case "outcome": return !!routeFor(p).workflow || p.tools.some((c) => actionCalls.includes(c.tool)) ||
      p.events.some((e) => finalEvents.includes(e.type) || e.type.startsWith("approval.") || e.type === "claim.parked");
  }
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, value]) => value != null && value !== "" && value !== false);
  if (!shown.length) return null;
  return <dl className={styles.facts}>{shown.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}
function Stamp({ ts }: { ts?: string }) {
  const { lang } = useLang();
  return ts ? <time className={styles.stamp} dateTime={ts} title={ts}>{recordedTime(ts, lang)}</time> : null;
}
function Block({ title, ts, children }: { title: string; ts?: string; children?: ReactNode }) {
  return <div className={styles.block}><h4>{title}<Stamp ts={ts} /></h4>{children}</div>;
}
function Supplied({ event }: { event: ClaimEvent }) {
  const t = useT();
  const values = obj(event.data.fields);
  return <Block title={t("inspector.newEvidence")} ts={event.ts}>
    <Facts rows={Object.entries(values).map(([field, value]) => [fieldLabel(t, field), str(value)])} />
    {!Object.keys(values).length && <p>{list(event.data.provided).map((f) => fieldLabel(t, f)).join(" · ")}</p>}
  </Block>;
}
function RequestDetails({ decision, start, events, activePhoto }: {
  decision?: AgentDecision; start?: ClaimEvent; events: ClaimEvent[]; activePhoto: boolean;
}) {
  const t = useT();
  const [initiallyOpen] = useState(activePhoto);
  return <details className={styles.reads} open={initiallyOpen || undefined}>
    <summary>{t("inspector.call")}</summary><ModelRequest decision={decision} started={start} events={events} />
  </details>;
}
function ModelRecords({ stage, pass, detail }: { stage: ProcessStage; pass: Pass; detail: ClaimDetail }) {
  const { lang, t } = useLang();
  const matches = pass.decisions.filter((d) => d.model && tasks[stage].includes(decisionTask(d)));
  const entries: { decision?: AgentDecision; start?: ClaimEvent; ts: string }[] = matches.map((decision) => {
    const start = callEvents(decision, pass.events).find((e) => e.type === "llm.started");
    return { decision, start, ts: start?.ts ?? decision.ts };
  });
  for (const start of pass.events) {
    if (start.type === "llm.started" && tasks[stage].includes(str(start.data.task)) && !entries.some((m) => m.start === start))
      entries.push({ start, ts: start.ts });
  }
  return <>{entries.sort((a, b) => timeOrder(a.ts, b.ts)).map(({ decision: d, start, ts }, i) => {
    const task = d ? decisionTask(d) : str(start?.data.task);
    const alternatives: unknown = d?.alternatives ?? d?.output?.alternatives;
    const names = Array.isArray(alternatives) ? alternatives.map(obj).filter((a) => str(a.label ?? a.workflow))
      .map((a) => [str(a.label ?? a.workflow), percent(a.p, lang)].filter(Boolean).join(" · ")) : [];
    const finish = start && callEvents(d ?? null, pass.events, start).find((e) => ["llm.completed", "llm.failed"].includes(e.type));
    const summary = task === "explain" ? str(d?.output?.summary) : ["coverage", "narrative", "vision", "letter"].includes(task)
      && str(d?.output?.rationale ?? d?.output?.reason ?? d?.output?.description ?? d?.output?.subject);
    return <div key={str(start?.data.call_id) || `${ts}-${task}-${i}`} className={styles.model}>
      <header><strong>{d ? decisionLabel(t, d) : translated(t, "evidence.task", task)}</strong>
        <span>{modelLabel(d?.model ?? str(start?.data.model), t)}</span><Stamp ts={ts} /></header>
      {summary && <p>{summary}</p>}
      {task === "tiebreak" && d && <>
        <Facts rows={[[t("inspector.chosen"), routeLabel(d.output?.workflow, t)], [t("inspector.confidence"), percent(d.confidence, lang)]]} />
        {str(d.output?.rationale) && <p>{str(d.output?.rationale)}</p>}
      </>}
      {(stage === "route" || stage === "classify") && names.length > 0 && <Facts rows={[[t("inspector.alternative"), names.join(" / ")]]} />}
      {!d && !finish && <p className={styles.pending} role="status">{t("inspector.modelPending")}</p>}
      {finish?.type === "llm.failed" && <p className={styles.pending}>{t("evidence.eventKind.failed")} · {str(finish.data.reason_code)}</p>}
      <Searches queries={pass.searches.filter(s => (d && s.decision === d) || (start && s.started === start))}
        detail={detail} />
      <RequestDetails decision={d} start={start} events={pass.events} activePhoto={stage === "intake" && !d && !finish} />
    </div>;
  })}</>;
}

function Intake({ p }: { p: Pass }) {
  const t = useT();
  return <>{p.events.filter((e) => e.type === "claim.received").map((e, i) => {
    const text = str(e.data.fnol_text);
    const fields = obj(e.data.intake_fields);
    return <Block title={t(e.data.vision ? "inspector.photograph" : "inspector.service")} ts={e.ts} key={i}>
      {text ? <blockquote>{text}</blockquote> : !e.data.vision && <p>{typeof e.data.fnol_chars === "number" ? t("inspector.chars", { n: e.data.fnol_chars }) : t("inspector.fallbackSources")}</p>}
      <Facts rows={Object.entries(fields).map(([k, v]) => [fieldLabel(t, k), str(v)])} />
    </Block>;
  })}</>;
}

function Extraction({ p }: { p: Pass }) {
  const { t, lang } = useLang();
  const event = lastEvent(p, "claim.extracted");
  const out = p.decisions.findLast((d) => d.decision_type === "extract")?.output;
  if (!event && !out) return p.document ? <Supplied event={p.document} /> : null;
  const accepted = obj(event?.data.fields ?? out?.accepted_fields);
  const supplied = obj(event?.data.supplied_fields ?? out?.supplied_fields);
  const candidates = Array.isArray(out?.fields) ? out.fields.map(obj) : [];
  const missing = list(event?.data.missing ?? out?.deterministic_missing);
  return <>
    <div className={styles.intakeFacts}>{required.map((name) => {
      const model = candidates.find((r) => r.name === name);
      const direct = name in supplied;
      const absent = missing.includes(name);
      const value = absent ? "" : str(accepted[name] ?? supplied[name] ?? model?.value);
      const quote = !absent && !direct && str(accepted[name] ?? model?.value) === str(model?.value) ? str(model?.source_quote) : "";
      if (!value && !absent) return null;
      return <div key={name} data-missing={absent}><span>{fieldLabel(t, name)}</span>
        <strong>{absent ? t("evidence.incomplete") : value}</strong>
        {direct && <small>{t("inspector.direct")}</small>}
        {quote && <q title={t("inspector.quoted")}>{quote}</q>}
      </div>;
    })}</div>
    <Facts rows={[[t("inspector.completeness"), percent(event?.data.completeness ?? out?.deterministic_completeness, lang)]]} />
    {p.document && <Supplied event={p.document} />}
  </>;
}

function Classification({ p }: { p: Pass }) {
  const { t, lang } = useLang();
  const d = { ...p.decisions.findLast((r) => r.decision_type === "classify")?.output, ...lastEvent(p, "claim.classified")?.data };
  return <Facts rows={[[t("inspector.kind"), str(d.peril)], [t("inspector.severity"), typeof d.severity === "number" ? `${d.severity}/5` : ""],
    [t("inspector.injury"), bool(d.injury_flag, t)], [t("inspector.attorney"), bool(d.attorney_flag, t)], [t("inspector.confidence"), percent(d.confidence, lang)]]} />;
}

function Searches({ queries, detail }: { queries: Search[]; detail: ClaimDetail }) {
  return <>{queries.map((q, i) => <RetrievalEvidence key={`${q.call.ts}-${i}`} detail={detail} only={q.call} compact />)}</>;
}

function Investigation({ p, detail }: { p: Pass; detail: ClaimDetail | null }) {
  const { t, lang } = useLang();
  const e = lastEvent(p, "claim.investigated");
  const v = e?.data ?? {};
  const cause = causeForClaim(p);
  const tools = p.tools.filter((c) => reading.has(c.tool));
  return <>
    {p.document && <p className={styles.note}><Repeat2 size={13} />{t("inspector.afterDocument")}</p>}
    {cause && <Block title={t("claim.cause")}>
      <CauseEvidence cause={cause} detail={detail ?? undefined} />
    </Block>}
    <Facts rows={[[t("inspector.coverage"), bool(v.covered, t)], [t("inspector.atLoss"), bool(v.active_at_loss, t)],
      [t("inspector.estimated"), currency(v.amount_est, lang)], [t("inspector.fraud"), typeof v.fraud_score === "number" ? v.fraud_score.toLocaleString(lang) : ""],
      [t("inspector.duplicates"), list(v.duplicates).join(" · ")], [t("inspector.signals"), Array.isArray(v.fraud_signals) ? v.fraud_signals.map(obj).map((s) => str(s.code)).filter(Boolean).join(" · ") : ""]]} />
    {!!tools.length && <details className={styles.reads}><summary>{t("inspector.tools")} <span>{tools.length}</span></summary>
      <ul>{tools.map((c, i) => <li key={i}><span>{toolLabel(t, c.tool)}</span><code>{c.error_code || c.status}</code><Stamp ts={c.ts} /></li>)}</ul>
    </details>}
  </>;
}

function Routing({ p }: { p: Pass }) {
  const { t } = useLang();
  const route = routeFor(p);
  const rule = str(route.rule_id);
  const tie = p.decisions.some((d) => d.decision_type === "tiebreak");
  const parked = lastEvent(p, "claim.parked");
  const missing = list(parked?.data.doc_types ?? p.document?.data.missing ?? lastEvent(p, "claim.extracted")?.data.missing);
  const doc = p.tools.findLast((c) => c.tool === "document_request_create");
  const manager = p.events.findLast((e) => e.type === "agent.finding" && e.data.agent === "manager" && e.data.call_id === route.manager_call_id);
  const tieReason = manager ? "inspector.teamTie" : tie ? "inspector.tieRule" : str(route.rationale).includes("conservative W2") ? "inspector.tieFallback" : "inspector.tieBand";
  const awaitingDocuments = parked && !p.events.some((e) => finalEvents.includes(e.type));
  return <>
    {rule && <div className={styles.choice}><code>{rule}</code><strong>{routeLabel(route.workflow, t)}</strong><Stamp ts={lastEvent(p, "claim.routed")?.ts} /></div>}
    {rule && <p>{t(rule === "R-CAUSE-ASK" ? checkingIntent(causeForClaim(p)) ? "claim.intentWhy" : "claim.causeQuestionWhy" :
      rule === "R-INTENT" ? "claim.intentExclusionReason" : rule === "R-CAUSE" ? "claim.referralReason" : rule === "R-06" ? tieReason : rule === "R-01" ? "inspector.completenessRule" : rule === "R-TEAM-CLARIFY" ? "inspector.teamClarify"
      : rule === "R-TEAM-REVIEW" ? "inspector.teamReview" : "inspector.directRule")}</p>}
    {str(route.rationale) && !tie && <blockquote>{str(route.rationale)}</blockquote>}
    {(rule === "R-01" || rule === "R-TEAM-CLARIFY" || rule === "R-CAUSE-ASK") && <>
      {str(parked?.data.question) && <><blockquote>{str(parked?.data.question)}</blockquote><QuestionOrigin value={parked?.data.question_source} /></>}
      <Facts rows={[[t("inspector.requestFields"), missing.map((f) => fieldLabel(t, f)).join(" · ")], [t("inspector.request"), str(doc?.result?.request_id)]]} />
      {p.nextDocument ? <Supplied event={p.nextDocument} /> : awaitingDocuments && <p>{t("inspector.documentCheck")}</p>}
    </>}
    {manager && <Facts rows={[[t("inspector.governing"), str(route.governing_rule_id)],
      [t("inspector.managerChoice"), routeLabel(manager.data.recommendation, t)]]} />}
    {!!Object.keys(obj(route.inputs)).length && <details className={styles.reads}><summary>{t("inspector.inputs")}</summary><pre>{JSON.stringify(route.inputs, null, 2)}</pre></details>}
  </>;
}

function Actions({ p, detail }: { p: Pass; detail: ClaimDetail | null }) {
  const { t, lang } = useLang();
  const request = lastEvent(p, "approval.requested");
  const resolved = lastEvent(p, "approval.resolved");
  const parked = lastEvent(p, "claim.parked");
  const action = obj(request?.data.action);
  const routed = routeFor(p);
  const endings = p.events.filter((e) => finalEvents.includes(e.type));
  const currentApproval = request && detail?.claim.state === "REVIEW_PENDING" &&
    detail.events.findLast((event) => event.type === "approval.requested" || event.type === "approval.resolved") === request;
  const cause = currentApproval ? paymentCause(detail) : causeForClaim(p);
  const held = action.type === "pay" && needsCauseVerification(cause);
  return <>
    {routed.workflow && <div className={styles.choice}><code>{str(routed.rule_id)}</code><strong>{routeLabel(routed.workflow, t)}</strong></div>}
    {request && <Block title={t("inspector.review")} ts={request.ts}>
      <Facts rows={[[t("inspector.action"), held ? t("claim.recordedProposal") : translated(t, "inspector.proposed", action.type)], [t("inspector.amount"), currency(action.amount, lang)],
        [t("inspector.approval"), str(request.data.approval_id)], [t("inspector.reason"), str(action.reason)]]} />
      {!resolved && !endings.length && <p>{currentApproval && detail.approval_check_failed ? t("claim.verificationError") : held ? holdReason(t, cause) : t("inspector.humanWait")}</p>}
    </Block>}
    {resolved && <Block title={t("inspector.resolution")} ts={resolved.ts}>
      <Facts rows={[[t("inspector.state"), translated(t, "inspector.resolutions", resolved.data.resolution)],
        [t("inspector.reviewer"), str(resolved.data.resolved_by)], [t("inspector.changedAmount"), currency(obj(resolved.data.delta).amount, lang)],
        [t("inspector.reason"), str(resolved.data.reason_code)]]} />
    </Block>}
    {p.tools.filter((c) => actionCalls.includes(c.tool)).map((c, i) => {
      const args = c.args ?? {}, r = c.result ?? {};
      const auth = obj(args.authorization);
      const rows: [string, ReactNode][] = c.tool === "document_request_create" ? [
        [t("inspector.requestFields"), list(args.doc_types).map((f) => fieldLabel(t, f)).join(" · ")], [t("inspector.reference"), str(r.request_id)],
      ] : c.tool === "payment_execute" ? [
        [t("inspector.amount"), currency(args.amount, lang)], [t("inspector.gate"), str(auth.policy_gate_ref)], [t("inspector.approval"), str(auth.approval_ref)],
        [t("inspector.state"), str(r.status)], [t("inspector.reference"), str(r.payment_id)],
      ] : [
        [t("inspector.queue"), translated(t, "inspector.queues", r.queue)], [t("inspector.reference"), str(r.task_id)],
        [t("inspector.refs"), list(args.evidence_refs).join(" · ")], [t("inspector.reason"), str(args.summary)],
      ];
      return <Block key={i} title={t(c.tool === "document_request_create" ? "inspector.request" : c.tool === "payment_execute" ? "inspector.payment" : "inspector.assigned")} ts={c.ts}>
        <Facts rows={[...rows, [t("inspector.toolError"), c.error_code]]} />
      </Block>;
    })}
    {parked && <>
      {str(parked.data.question) && <><blockquote>{str(parked.data.question)}</blockquote><QuestionOrigin value={parked.data.question_source} /></>}
      {!p.tools.some((c) => c.tool === "document_request_create") && <Facts rows={[[t("inspector.requestFields"), list(parked.data.doc_types).map((f) => fieldLabel(t, f)).join(" · ")]]} />}
      {p.nextDocument ? <Supplied event={p.nextDocument} /> : !endings.length && <p>{t("inspector.documentCheck")}</p>}
    </>}
    {!!endings.length && <Block title={t("inspector.outcome")}>
      <ul className={styles.ends}>{endings.map((e, i) => {
        const closed = ["claim.settled", "claim.closed"].includes(e.type);
        const Icon = closed ? Check : e.type === "claim.escalated" ? ArrowUpRight : TriangleAlert;
        return <li key={i} data-closed={closed}><Icon size={12} aria-hidden="true" /><strong>{eventLabel(t, e.type)}</strong>
          <span>{[str(e.data.reason ?? e.data.reason_code), translated(t, "inspector.queues", e.data.queue), currency(e.data.paid, lang)].filter(Boolean).join(" · ")}</span><Stamp ts={e.ts} /></li>;
      })}</ul>
    </Block>}
  </>;
}

function TeamStage({ role, detail }: { role: TraceRole; detail: ClaimDetail | null }) {
  const t = useT();
  const titleId = useId();
  const Icon = icons[role];
  const passes = detail ? tracePasses(detail) : [];
  const recorded = passes.filter((p) => hasRoleRecord(p.events, role));
  const latest = teamProjection(detail).roles.find((r) => r.role === role)!;
  const currentPass = passes.at(-1);
  return <section id="stage-inspector" aria-labelledby={titleId} className={styles.panel} data-agent={role}>
    <header className={styles.head}><Icon size={16} aria-hidden="true" /><h3 id={titleId}>{t(`evaluation.agents.${role}`)}</h3></header>
    {!recorded.length && <div className={styles.body}>
      <small className={styles.stageStatus}>{t(detail ? `evidence.teamMap.progress.${latest.status}` as TKey : "evidence.teamMap.preview")}</small>
      <p>{t(`inspector.roles.${role}`)}</p>
    </div>}
    {recorded.length > 0 && currentPass && !hasRoleRecord(currentPass.events, role) && <div className={styles.body}>
      <small className={styles.stageStatus}>{t("evidence.teamMap.newEvidence")} · {t(`evidence.teamMap.progress.${latest.status}` as TKey)}</small>
      {role === "manager" && currentPass.document && <Supplied event={currentPass.document} />}
    </div>}
    {detail && recorded.map((p, index) => {
      const observedRound = p.events.find((e) => e.data.agent === role && typeof e.data.round === "number")?.data.round;
      const route = routeFor(p);
      const body = <div className={styles.body}>
        {role === "manager" && p.document && <Supplied event={p.document} />}
        <TeamInterventions detail={detail} events={p.events} roles={[role]} />
        {role === "manager" && str(route.rule_id) && <Facts rows={[[t("evidence.teamMap.rules"), [str(route.rule_id), routeLabel(route.workflow, t)].filter(Boolean).join(" → ")]]} />}
      </div>;
      if (passes.length === 1) return <Fragment key={p.index}>{body}</Fragment>;
      return <details key={p.index} className={styles.pass} open={index === recorded.length - 1}>
        <summary><Repeat2 size={13} aria-hidden="true" /><strong>{typeof observedRound === "number" ? t("evaluation.round", { n: observedRound }) :
          p.index ? t("inspector.later", { n:p.index }) : t("inspector.first")}</strong><span>{[str(route.workflow), str(route.rule_id)].filter(Boolean).join(" · ")}</span>
          <ChevronDown size={13} aria-hidden="true" /></summary>{body}
      </details>;
    })}
  </section>;
}

export function StageInspector({ stage, detail, workflow }: { stage: InspectedStage; detail: ClaimDetail | null; workflow?: Workflow }) {
  const t = useT();
  const titleId = useId();
  if (isTraceRole(stage)) return <TeamStage role={stage} detail={detail} />;
  const Icon = icons[stage];
  const all = detail ? tracePasses(detail) : [];
  const passes = all.filter((p) => hasStage(p, stage) && (stage !== "outcome" || !workflow || routeFor(p).workflow === workflow));
  return <section id="stage-inspector" aria-labelledby={titleId} className={styles.panel}>
    <header className={styles.head}><Icon size={16} aria-hidden="true" /><h3 id={titleId}>{t(`inspector.stage.${stage}`)}</h3></header>
    {!passes.length && <p className={styles.wait}>{t(detail ? "inspector.waiting" : "inspector.noClaim")}</p>}
    {passes.map((p, index) => {
      const inner = <div className={styles.body}>
        {stage === "intake" && <Intake p={p} />}
        {stage === "extract" && <Extraction p={p} />}
        {stage === "classify" && <Classification p={p} />}
        {stage === "investigate" && <Investigation p={p} detail={detail} />}
        {stage === "route" && <Routing p={p} />}
        {stage === "outcome" && <Actions p={p} detail={detail} />}
        {detail && (stage === "investigate" || stage === "route") && <Searches
          queries={p.searches.filter(s => !s.decision && !s.started && (stage === "route" ? fraudSearch(s) : !fraudSearch(s)))} detail={detail} />}
        {detail && <ModelRecords stage={stage} pass={p} detail={detail} />}
      </div>;
      if (all.length === 1) return <Fragment key={p.index}>{inner}</Fragment>;
      const r = routeFor(p);
      return <details className={styles.pass} key={p.index} open={index === passes.length - 1}>
        <summary><Repeat2 size={13} aria-hidden="true" /><strong>{p.index ? t("inspector.later", { n: p.index }) : t("inspector.first")}</strong>
          <span>{[r.workflow, r.rule_id].filter(Boolean).join(" · ")}</span><ChevronDown size={13} aria-hidden="true" /></summary>{inner}
      </details>;
    })}
  </section>;
}
