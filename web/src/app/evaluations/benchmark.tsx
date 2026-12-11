"use client";

import Link from "next/link";
import { ArrowUpRight, ChartNoAxesColumn, ChevronDown, FlaskConical, RefreshCw, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useLang } from "@/i18n";
import { agent } from "@/lib/agent";
import type { BenchmarkReport, EvaluationCase } from "@/lib/evaluation-types";
import { dateTime, label, Status } from "./evidence";
import s from "./evaluation.module.css";

export function Benchmark({ cases }: { cases: EvaluationCase[] }) {
  const { t, lang } = useLang();
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    async function read() {
      try { const data = await agent.evaluationBenchmark(); if (active) { setReport(data); setError(false); } }
      catch { if (active) setError(true); }
    }
    void read();
    return () => { active = false; };
  }, [reload]);
  function caseTitle(id: string) { return cases.find((c) => c.id === id)?.title[lang] ?? id; }
  const calibration = report?.calibration;
  const semantic = report?.semantic_quality;
  const rubrics = report?.rubric_comparison;
  return <details id="evaluation-benchmark" className={s.benchmark}>
    <summary><span className={s.benchMark}><ChartNoAxesColumn size={20} /></span><span><strong>{t("evaluation.benchmark")}</strong>
      <small>{report?.completed_at ? dateTime(report.completed_at, lang) : t("evaluation.benchIntro")}</small></span>
      {report && <Status value={report.status} />}<ChevronDown size={16} /></summary>
    <div className={s.benchBody}>
      <div className={s.groupHead}><small>{[report?.suite_version, t("evaluation.dataset")].filter(Boolean).join(" · ")}</small>
        <button type="button" className={s.smallButton} onClick={() => setReload((n) => n + 1)}><RefreshCw size={13} />{t("evaluation.refresh")}</button></div>
      {error && <p className={s.warn} role="alert">{t("evaluation.benchError")}</p>}
      {!report && !error && <p>{t("common.loading")}</p>}
      {report?.status === "not_run" && <p>{t("evaluation.noBenchmark")}</p>}
      {report && report.status !== "not_run" && <>
        {report.mode === "rescore" && <p className={s.archiveNote}>{t("evaluation.rescore")}</p>}
        <dl className={s.benchStats}>
          {([[t("evaluation.trials"), report.planned != null ? `${report.trials ?? 0} / ${report.planned}` : report.trials],
            [t("evaluation.codePasses"), report.passed], [t("evaluation.codeFails"), report.failed],
            [t("evaluation.statuses.unavailable"), report.unavailable]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? "—"}</dd></div>)}
        </dl>
        {semantic && <section className={s.benchSection}><h3>{t("evaluation.semantic")}</h3>
          <dl className={s.compactStats}>
            {([[t("evaluation.judged"), semantic.completed], [t("evaluation.flagged"), semantic.flagged],
              [t("evaluation.abstained"), semantic.with_abstention], [t("evaluation.statuses.unavailable"), semantic.unavailable]] as const)
              .map(([k, count]) => <div key={k}><dt>{k}</dt><dd>{count}</dd></div>)}
          </dl>
        </section>}
        {rubrics && rubrics.trials > 0 && <section className={s.benchSection}>
          <div className={s.groupHead}><h3>{t("evaluation.rubricChange")}</h3><small>{t("evaluation.matchedTraces", { n: rubrics.trials })}</small></div>
          <dl className={s.compactStats}>
            <div><dt>{t("evaluation.before")}</dt><dd>{rubrics.abstained_dimensions_before} <small>{rubrics.before.join(", ")}</small></dd></div>
            <div><dt>{t("evaluation.after")}</dt><dd>{rubrics.abstained_dimensions_after} <small>{rubrics.after.join(", ")}</small></dd></div>
          </dl>
        </section>}
        {!!report.mutations?.length && <section className={s.benchSection}>
          <h3><ShieldAlert size={16} />{t("evaluation.mutations")}</h3>
          <div className={s.mutations}>{report.mutations.map((m) => <article key={m.id}>
            <header><h4>{m.title[lang]}</h4><span className={s.status} data-status={m.status === "unavailable" ? "unavailable" : m.detected ? "pass" : "fail"}>
              <i />{t(m.status === "unavailable" ? "evaluation.statuses.unavailable" : m.detected ? "evaluation.detected" : "evaluation.undetected")}</span></header>
            <p>{m.change[lang]}</p><small>{caseTitle(m.case_id)} · {m.check_ids.join(", ")}</small>
          </article>)}</div>
        </section>}
        {!!report.rows?.length && <section className={s.benchSection}>
          <h3><FlaskConical size={16} />{t("evaluation.trials")}</h3><div className={s.scrollTable}><table><thead><tr>
            <th>{t("evaluation.case")}</th><th>{t("evaluation.trial")}</th><th>{t("evaluation.outcome")}</th><th>{t("evaluation.workflow")}</th><th>{t("evaluation.elapsed")}</th>
          </tr></thead><tbody>{report.rows.map((row, i) => <tr key={`${row.claim_id}-${i}`}>
            <th scope="row">{row.claim_id ? <Link href={`/evaluations?${row.archived ? "archive" : "claim"}=${encodeURIComponent(row.claim_id)}&case=${encodeURIComponent(row.case_id)}`}>
              {caseTitle(row.case_id)}<ArrowUpRight size={12} /></Link> : caseTitle(row.case_id)}
              {row.phase === "follow_up" && <small>{label(t, "phase", row.phase)}{row.answer_index != null &&
                ` · ${cases.find((c) => c.id === row.case_id)?.follow_up?.choices[row.answer_index]?.label[lang] ?? row.answer_index + 1}`}</small>}</th>
            <td>{row.trial}</td><td><Status value={row.status} />{row.failed_checks?.length > 0 && <small>{row.failed_checks.join(" · ")}</small>}
              {!!row.judge_flags?.length && <small>{t("evaluation.flags")} · {row.judge_flags.map((d) => label(t, "dimensions", d)).join(", ")}</small>}
              {!!row.judge_abstentions?.length && <small>{t("evaluation.abstentions")} · {row.judge_abstentions.map((d) => label(t, "dimensions", d)).join(", ")}</small>}</td>
            <td>{[row.workflow, row.rule_id].filter(Boolean).join(" · ") || "—"}</td><td>{typeof row.elapsed_s === "number" ? `${row.elapsed_s.toLocaleString(lang, { maximumFractionDigits: 1 })} s` : "—"}</td>
          </tr>)}</tbody></table></div>
        </section>}
        {!!report.comparisons?.length && <details className={s.audit}><summary>{t("evaluation.comparisons")}<ChevronDown size={13} /></summary>
          {report.comparisons.map((c) => <article key={c.id} className={s.benchRow}><Status value={c.status} /><div><strong>{c.case_ids.map(caseTitle).join(" / ")}</strong><p>{c.detail}</p></div></article>)}
        </details>}
        {!!report.reliability?.groups?.length && <details className={s.audit}><summary>{t("evaluation.reliability")}<ChevronDown size={13} /></summary>
          {report.reliability.groups.map((g) => <div className={s.benchRow} key={g.case_id}><strong>{caseTitle(g.case_id)}</strong><span>{g.passed} / {g.attempts} · {t("evaluation.statuses.pass")}</span></div>)}
        </details>}
        {calibration && <details className={s.audit}><summary>{t("evaluation.calibration")}<Status value={calibration.status} /><ChevronDown size={13} /></summary>
          {calibration.labels_source === "authored_synthetic" && <p>{t("evaluation.authored")}</p>}
          {calibration.examples > 0 && <p>{t("evaluation.samples")} · {calibration.matched} / {calibration.examples}</p>}
          <dl className={s.compactStats}>{([["tp","true_positive"],["tn","true_negative"],["fp","false_positive"],["fn","false_negative"],["abstentions","abstentions"]] as const).map(([k, field]) => {
            const v = calibration[field];
            return typeof v === "number" ? <div key={k}><dt>{t(`evaluation.${k}`)}</dt><dd>{v}</dd></div> : null;
          })}</dl>{calibration.details && <p>{calibration.details}</p>}
          {!!calibration.rows?.length && <details className={s.audit}><summary>{t("evaluation.examples")}<ChevronDown size={13} /></summary>
            {calibration.rows.map((v, i) => <article className={s.benchRow} key={i}><div><strong>{caseTitle(v.case_id)} · {label(t, "dimensions", v.dimension)}</strong>
              <p>{v.example}</p><small>{t("evaluation.expected")} · {label(t, "statuses", v.expected)}　{t("evaluation.observed")} · {label(t, "statuses", v.observed)}</small>
              {v.reason && <p>{v.reason}</p>}</div></article>)}
          </details>}
        </details>}
      </>}
    </div>
  </details>;
}
