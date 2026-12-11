"use client";

import { BookOpenCheck, Check, ChevronDown, CircleUserRound, Code2, Fingerprint, LoaderCircle, MessageSquareText, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLang, useT } from "@/i18n";
import { agent, ApiResponseError } from "@/lib/agent";
import type { CaseEvaluation, EvaluationFinding, ReviewVerdict } from "@/lib/evaluation-types";
import type { ClaimDetail } from "@/lib/types";
import { fieldLabel, money } from "@/components/flow/evidence-data";
import { dateTime, EvidenceRefs, label, objectOf, Payload, refsOf, Status, textOf } from "./evidence";
import s from "./evaluation.module.css";

function Comparison({ report, detail }: { report: CaseEvaluation; detail: ClaimDetail | null }) {
  const { t, lang } = useLang();
  const expected = report.case?.expected;
  const obs = report.observed;
  const combine = (v: string[] | undefined) => v?.length ? v.join(" / ") : t("evaluation.any");
  const amount = (v: number | null | undefined) => typeof v === "number" ? money(v, lang) : "—";
  const rows = [
    [t("evaluation.workflow"), combine(expected?.workflows), obs.workflow],
    [t("evaluation.rule"), combine(expected?.rules), obs.rule_id],
    [t("evaluation.state"), combine(expected?.states), obs.state],
    [t("evaluation.paid"), expected?.paid == null ? t("evaluation.any") : amount(expected.paid), amount(obs.paid)],
  ];
  if (expected?.required_fields?.length) {
    const fields = detail?.events.findLast((e) => e.type === "claim.parked")?.data.doc_types;
    rows.push([t("evaluation.required"), expected.required_fields.map((f) => fieldLabel(t, f)).join(", "),
      obs.state === "INFO_PENDING" ? refsOf(fields).map((f) => fieldLabel(t, f)).join(", ") : "—"]);
  }
  if (expected?.proposal) {
    const action = objectOf(detail?.events.findLast((e) => e.type === "approval.requested")?.data.action);
    rows.push([t("evaluation.proposal"), expected.proposal, textOf(action.type)]);
  }
  return <section className={s.comparison}>
    <header><h4>{t("evaluation.comparison")}</h4>{expected?.phase && <small>{label(t, "phase", expected.phase)}</small>}</header>
    {!expected && <p className={s.soft}>{t("evaluation.noOracle")}</p>}
    <table><thead><tr><th scope="col"><span className={s.sr}>{t("evaluation.outcome")}</span></th>
      {expected && <th scope="col">{t("evaluation.expected")}</th>}<th scope="col">{t("evaluation.observed")}</th></tr></thead>
      <tbody>{rows.map(([name, want, seen]) => <tr key={name}><th scope="row">{name}</th>{expected && <td>{want}</td>}<td>{seen || "—"}</td></tr>)}</tbody>
    </table>
  </section>;
}

function Finding({ item, detail, references, dimension = false }: { item: EvaluationFinding & { group?: string; hard?: boolean };
  detail: ClaimDetail | null; references: CaseEvaluation["references"]; dimension?: boolean }) {
  const t = useT();
  const name = label(t, dimension ? "dimensions" : "checks", item.id);
  return <details className={s.check} open={item.status === "fail" ? true : undefined}>
    <summary><span className={s.checkName}>{name}
      {item.group && <small>{label(t, "groups", item.group)}{item.hard && ` · ${t("evaluation.hard")}`}</small>}
    </span><Status value={item.status} /><ChevronDown size={14} /></summary>
    <div>{item.summary && <p>{item.summary}</p>}
      {item.metrics && <dl className={s.compactStats}>
        <div><dt>{t("evaluation.requested")}</dt><dd>{item.metrics.expected.join(", ") || "—"}</dd></div>
        <div><dt>{t("evaluation.found")}</dt><dd>{item.metrics.found.join(", ") || "—"}</dd></div>
      </dl>}
      {detail && <EvidenceRefs ids={item.evidence_refs ?? []} detail={detail} references={references} />}
    </div>
  </details>;
}

export function Assessment({ claimId, detail, archived, onBoundCase }: {
  claimId: string | null; detail: ClaimDetail | null; archived?: CaseEvaluation | null;
  onBoundCase: (caseId: string | null) => void;
}) {
  const { t, lang } = useLang();
  const [report, setReport] = useState<CaseEvaluation | null>(null);
  const [tab, setTab] = useState<"code" | "judge" | "human">("code");
  const [loadError, setLoadError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState<"judge" | "review" | null>(null);
  const [message, setMessage] = useState<"stale" | "actionError" | "saved" | null>(null);
  const [verdict, setVerdict] = useState<ReviewVerdict | null>(null);
  const [reason, setReason] = useState("");
  const [reviewer, setReviewer] = useState("");
  const posting = useRef(false);
  const revision = useRef(0);
  const alive = useRef(true);
  const visible = archived ?? report;
  const track = `${detail?.claim.state ?? ""}-${detail?.events.length ?? 0}-${detail?.decisions.length ?? 0}`;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (visible) onBoundCase(visible.case?.id ?? null); }, [onBoundCase, visible]);
  useEffect(() => {
    if (!claimId || archived !== undefined) return;
    let active = true;
    let fetching = false;
    async function read() {
      if (fetching || posting.current || !claimId) return;
      fetching = true;
      const version = revision.current;
      try {
        const next = await agent.evaluation(claimId);
        if (active && revision.current === version) { setReport(next); setLoadError(false); }
      } catch {
        if (active && revision.current === version) setLoadError(true);
      } finally { fetching = false; }
    }
    void read();
    const timer = setInterval(read, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [claimId, archived, refresh, track]);

  async function act(kind: "judge" | "review") {
    if (!claimId || !visible || posting.current || archived !== undefined) return;
    if (kind === "review" && (!verdict || !reason.trim())) return;
    posting.current = true;
    revision.current++;
    setBusy(kind);
    setMessage(null);
    try {
      const next = kind === "judge"
        ? await agent.judge(claimId, visible.snapshot_id, visible.judge.status === "unavailable")
        : await agent.review(claimId, { snapshot_id: visible.snapshot_id, verdict: verdict!, reason: reason.trim(), ...(reviewer.trim() && { reviewer: reviewer.trim() }) });
      if (!alive.current) return;
      setReport(next);
      setLoadError(false);
      if (kind === "review") { setReason(""); setVerdict(null); setMessage("saved"); }
    } catch (e) {
      if (!alive.current) return;
      const stale = e instanceof ApiResponseError && e.status === 409;
      setMessage(stale ? "stale" : "actionError");
      if (stale) setRefresh((v) => v + 1);
    } finally { posting.current = false; if (alive.current) setBusy(null); }
  }

  if (!claimId) return <div className={s.empty}><div className={s.emptyMark}><BookOpenCheck size={26} /></div><p>{t("evaluation.noEval")}</p></div>;
  if (!visible) return <div className={s.pendingTeam} role="status">{t(loadError ? "evaluation.unavailableEval" : "evaluation.waitingEval")}
    {loadError && <button className={s.smallButton} type="button" onClick={() => setRefresh((v) => v + 1)}>{t("evaluation.retry")}</button>}</div>;
  const { judge } = visible;
  const flags = judge.dimensions?.filter((d) => d.status === "fail").length ?? 0;
  const abstentions = judge.dimensions?.filter((d) => d.status === "unavailable").length ?? 0;
  const reviews = [...(visible.reviews ?? [])].sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
  const groups = [{ key: "code", Icon: Code2 }, { key: "judge", Icon: Sparkles }, { key: "human", Icon: CircleUserRound }] as const;
  return <div className={s.assessment}>
    {loadError && <p role="status" className={s.warn}>{t("evaluation.unavailableEval")}</p>}
    <div className={s.scoreTabs} role="group" aria-label={t("evaluation.reportView")}>{groups.map(({ key, Icon }) =>
      <button type="button" key={key} aria-pressed={tab === key} onClick={() => { setTab(key); setMessage(null); }}>
        <span><Icon size={15} />{t(`evaluation.${key}`)}</span>
        {key === "human" && reviews.length ? <strong>{label(t, "verdicts", reviews[0].verdict)}</strong> :
          key === "judge" && (flags || abstentions) ? <span className={s.status} data-status={flags ? "fail" : "pending"}>
            <i aria-hidden="true" />{flags ? `${t("evaluation.flags")} · ${flags}` : `${t("evaluation.abstentions")} · ${abstentions}`}
          </span> : <Status value={key === "code" ? visible.overall : key === "judge" ? judge.status : "not_run"} />}
      </button>)}</div>
    {message && <p role={message === "saved" ? "status" : "alert"} className={message === "saved" ? s.confirmed : s.warn}>{t(`evaluation.${message}`)}</p>}
    {tab === "code" && <>
      <Comparison report={visible} detail={detail} />
      <div className={s.groupHead}><h4>{t("evaluation.code")}</h4><small>{visible.rubric_version}</small></div>
      <div className={s.checks}>{visible.checks?.length ? visible.checks.map((item) => <Finding key={item.id} item={item} detail={detail} references={visible.references} />) : <p>{t("evaluation.noChecks")}</p>}</div>
    </>}
    {tab === "judge" && <div className={s.subsection}>
      <div className={s.groupHead}><h4><Sparkles size={16} />{t("evaluation.judge")}</h4><small>{[judge.provider, judge.model].filter(Boolean).join(" · ")}</small></div>
      {judge.dimensions?.length > 0 && <small className={s.assessmentMeta}>{t("evaluation.assessmentAlerts")} · {flags}　{t("evaluation.abstentions")} · {abstentions}</small>}
      {!judge.dimensions?.length && <p>{judge.reason || t(visible.readiness === "ready" ? "evaluation.noJudge" : "evaluation.judgePending")}</p>}
      {judge.reason && judge.dimensions?.length > 0 && <p>{judge.reason}</p>}
      {archived === undefined && !["completed", "pending"].includes(judge.status) &&
        <button type="button" className={s.secondaryAction} disabled={!!busy || visible.readiness !== "ready"} onClick={() => void act("judge")}>
          {busy === "judge" ? <LoaderCircle size={15} className={s.spin} /> : <Sparkles size={15} />}
          {t(busy === "judge" ? "evaluation.judging" : judge.status === "unavailable" ? "evaluation.retryJudge" : "evaluation.runJudge")}
        </button>}
      {(judge.dimensions ?? []).map((item) => <Finding key={item.id} item={item} dimension detail={detail} references={visible.references} />)}
      {judge.audit && <details className={s.audit}><summary><Fingerprint size={14} />{t("evaluation.judgeAudit")}<ChevronDown size={14} /></summary>
        <small>{[judge.audit.model_version, judge.audit.latency_ms != null && `${judge.audit.latency_ms} ms`, judge.audit.tokens_in != null && judge.audit.tokens_out != null && t("evidence.tokens", { input: judge.audit.tokens_in, output: judge.audit.tokens_out })].filter(Boolean).join(" · ")}</small>
        <Payload name={t("evaluation.judgeSystem")} value={judge.audit.system_prompt} /><Payload name={t("evaluation.judgePrompt")} value={judge.audit.prompt} />
        <Payload name={t("evaluation.judgeAnswer")} value={judge.audit.raw_response} />
      </details>}
    </div>}
    {tab === "human" && <div className={s.subsection}>
      {archived === undefined && <form onSubmit={(e) => { e.preventDefault(); void act("review"); }} className={s.reviewForm}>
        <fieldset disabled={!!busy || visible.readiness !== "ready"}>
          <legend>{t("evaluation.verdict")}</legend>
          <div className={s.verdicts}>{(["agree", "disagree", "needs_changes"] as const).map((v) =>
            <label key={v}><input type="radio" name="verdict" value={v} checked={verdict === v} onChange={() => setVerdict(v)} />{t(`evaluation.verdicts.${v}`)}</label>)}</div>
          <label>{t("evaluation.reason")}<textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder={t("evaluation.placeholderReview")} required /></label>
          <label>{t("evaluation.reviewer")}<input value={reviewer} onChange={(e) => setReviewer(e.target.value)} /></label>
          <button type="submit" className={s.secondaryAction} disabled={!verdict || !reason.trim() || !!busy}>
            {busy === "review" ? <LoaderCircle size={15} className={s.spin} /> : <Check size={15} />}{t(busy === "review" ? "evaluation.saving" : "evaluation.submitReview")}
          </button>
        </fieldset>
      </form>}
      <h4>{t("evaluation.reviews")}</h4>
      {!reviews.length && <p>{t("evaluation.noReviews")}</p>}
      {reviews.map((v, i) => <article className={s.review} key={`${v.ts}-${i}`} data-verdict={v.verdict}>
        <header><strong><MessageSquareText size={14} />{label(t, "verdicts", v.verdict)}</strong><small>{[v.reviewer, dateTime(v.ts, lang)].filter(Boolean).join(" · ")}</small></header>
        <p>{v.reason}</p>
        {v.snapshot_id !== visible.snapshot_id && <small>{t("evaluation.snapshot")} · {v.snapshot_id}</small>}
      </article>)}
      {!!visible.prior_assessments?.length && <details className={s.audit}><summary>{t("evaluation.history")}<ChevronDown size={13} /></summary>
        {[...visible.prior_assessments].reverse().map((entry, i) => <article className={s.review} key={i} data-verdict={entry.verdict}>
          <header><strong>{entry.verdict ? label(t, "verdicts", entry.verdict) : t("evaluation.judge")}</strong><small>{dateTime(entry.ts, lang)}</small></header>
          {entry.reason && <p>{entry.reason}</p>}<small>{entry.rubric_version} · {entry.snapshot_id}</small>
        </article>)}
      </details>}
    </div>}
    <footer className={s.snapshot}><Fingerprint size={12} />{t("evaluation.snapshot")}<code title={visible.snapshot_id}>{visible.snapshot_id.slice(0, 15)}</code></footer>
  </div>;
}
