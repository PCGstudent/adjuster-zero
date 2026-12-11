"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Activity, ArrowUpRight, Boxes, ChartNoAxesColumn, ChevronDown, ClipboardCheck,
  FilePenLine, FileText, FlaskConical, Layers3, LoaderCircle, Play, RotateCcw, UserRound,
} from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { Nav } from "@/components/nav";
import { ClaimActions } from "@/components/claim-actions";
import { useLang, useT } from "@/i18n";
import { agent } from "@/lib/agent";
import { useAgentHealth, useLiveClaim } from "@/lib/hooks";
import type { CaseCatalog, EvaluationCase } from "@/lib/evaluation-types";
import { TeamTimeline } from "./team";
import { Assessment } from "./assessment";
import { Benchmark } from "./benchmark";
import { dateTime, label, objectOf, textOf } from "./evidence";
import s from "./evaluation.module.css";

type Archive = Awaited<ReturnType<typeof agent.evaluationArchive>>;

function Studio() {
  const { lang, t } = useLang();
  const search = useSearchParams();
  const wantedCase = search.get("case");
  const view = search.get("view");
  const archiveId = search.get("archive");
  const claimId = archiveId || search.get("claim");
  const health = useAgentHealth();
  const { detail: live, disconnected } = useLiveClaim(archiveId ? null : claimId);
  const [catalog, setCatalog] = useState<CaseCatalog | null>(null);
  const [catalogError, setCatalogError] = useState(false);
  const [retryCatalog, setRetryCatalog] = useState(0);
  const [archive, setArchive] = useState<Archive | null>(null);
  const [archiveError, setArchiveError] = useState(false);
  const [archiveAttempt, setArchiveAttempt] = useState(0);
  const [edits, setEdits] = useState<{ id: string; report: string; claimant: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(false);
  const [boundCase, setBoundCase] = useState<string | null>(null);
  const tab = view === "assessment" ? "evaluation" : "team";
  const posting = useRef(false);
  const runArea = useRef<HTMLElement>(null);
  const lastFocus = useRef("");
  const archived = archive?.detail.claim.id === archiveId ? archive : null;
  const detail = archiveId ? archived?.detail ?? null : live;
  const receipt = detail?.events.find((e) => e.type === "claim.received");
  const caseMarker = textOf(objectOf(receipt?.data.evaluation_case).id);
  const activeCaseId = archived?.evaluation.case?.id || caseMarker || boundCase;
  const cases = catalog?.cases ?? [];
  const activeCase = cases.find((c) => c.id === activeCaseId);
  const selected = cases.find((c) => c.id === (wantedCase || activeCaseId)) ?? cases[0];
  const draft = selected && edits?.id === selected.id ? edits : { report: selected?.report ?? "", claimant: selected?.claimant_id ?? "" };
  const changed = !!selected && (draft.report !== selected.report || draft.claimant.trim() !== (selected.claimant_id ?? ""));
  const checkpoint = !archiveId && (detail?.claim.state === "INFO_PENDING" ? "evaluation.answerQuestion"
    : detail?.claim.state === "REVIEW_PENDING" ? "evaluation.reviewProposal" : null);

  useEffect(() => {
    let active = true;
    agent.evaluationCases().then((data) => { if (active) { setCatalog(data); setCatalogError(false); } })
      .catch(() => { if (active) setCatalogError(true); });
    return () => { active = false; };
  }, [retryCatalog]);
  useEffect(() => {
    setBoundCase(null);
    setArchiveError(false);
    if (!archiveId) return;
    let active = true;
    agent.evaluationArchive(archiveId).then((data) => { if (active) setArchive(data); })
      .catch(() => { if (active) setArchiveError(true); });
    return () => { active = false; };
  }, [claimId, archiveId, archiveAttempt]);

  const recordReady = !!detail || disconnected || archiveError;
  const catalogReady = !!catalog || catalogError;
  useEffect(() => {
    if (!catalogReady || (claimId && !recordReady)) return;
    const position = `${claimId || ""}/${view || ""}`;
    if (lastFocus.current === position) return;
    lastFocus.current = position;
    if (view === "benchmark") openBenchmark();
    else if (view === "assessment") document.getElementById("run-views")?.scrollIntoView({ block: "start" });
    else if (claimId && window.matchMedia("(max-width: 899px)").matches) runArea.current?.scrollIntoView({ block: "start" });
  }, [claimId, view, catalogReady, recordReady]);

  function navigate(values: Record<string, string | null>) {
    const url = new URL(window.location.href);
    for (const [k, v] of Object.entries(values)) { if (v) url.searchParams.set(k, v); else url.searchParams.delete(k); }
    if (url.href !== location.href) window.history.pushState(null, "", url);
  }
  function choose(c: EvaluationCase) {
    setEdits(null);
    setSubmitError(false);
    navigate({ case: c.id });
  }
  function edit(values: Partial<{ report: string; claimant: string }>) {
    if (!selected) return;
    setEdits({ ...draft, id: selected.id, ...values });
    setSubmitError(false);
  }
  async function submit() {
    if (posting.current || !selected || !draft.report.trim()) return;
    posting.current = true;
    setSubmitting(true); setSubmitError(false);
    try {
      const { claim_id } = changed ? await agent.injectCustom({ fnol_text: draft.report, claimant_id: draft.claimant.trim() || undefined, team_mode: true })
        : await agent.runEvaluationCase(selected.id);
      navigate({ claim: claim_id, archive: null, case: selected.id, view: null });
    } catch { setSubmitError(true); }
    finally { posting.current = false; setSubmitting(false); }
  }

  function openBenchmark() {
    const report = document.getElementById("evaluation-benchmark") as HTMLDetailsElement | null;
    if (report) { report.open = true; report.scrollIntoView({ block: "start" }); report.querySelector("summary")?.focus({ preventScroll: true }); }
  }
  return <main className={s.page}>
    <Nav claimId={archiveId ? null : claimId} />
    <header className={s.hero}><div><h1>{t("evaluation.title")}</h1><p>{t("evaluation.intro")}</p></div>
      <div className={s.heroTools}><span className={s.health} data-mode={health} role="status"><Activity size={14} />{t(`flow.health.${health}`)}</span>
        <button type="button" className={s.benchLink} onClick={() => { navigate({ view: "benchmark" }); openBenchmark(); }}><ChartNoAxesColumn size={14} />{t("evaluation.benchmarkOpen")}</button></div>
    </header>
    <div className={s.columns}>
      <aside className={s.card}>
        <div className={s.panelHead}><span className={s.panelIcon}><FilePenLine size={18} /></span><h2>{t("evaluation.catalog")}</h2><small><FlaskConical size={13} />{t("evaluation.dataset")}</small></div>
        {!selected ? <div className={s.form}>{catalogError ? <><p role="alert" className={s.warn}>{t("evaluation.unavailableCases")}</p>
          <button type="button" className={s.smallButton} onClick={() => setRetryCatalog((v) => v + 1)}>{t("evaluation.retry")}</button></> : <p>{t("evaluation.loadingCases")}</p>}</div> :
          <form className={s.form} onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <label className={s.field}>{t("evaluation.choose")}<select value={selected.id} onChange={(e) => { const c = cases.find((v) => v.id === e.target.value); if (c) choose(c); }}>
              {[...new Set(cases.map((c) => c.group))].map((group) => <optgroup key={group} label={label(t, "caseGroups", group)}>
                {cases.filter((c) => c.group === group).map((c) => <option key={c.id} value={c.id}>{c.title[lang]}</option>)}
              </optgroup>)}
            </select></label>
            <p className={s.caseDescription}>{selected.description[lang]}</p>
            <label className={s.field}>{t("evaluation.report")}<textarea rows={5} value={draft.report} onChange={(e) => edit({ report: e.target.value })} /></label>
            <details className={s.identity}><summary><UserRound size={14} />{t("evaluation.claimant")}<code>{draft.claimant || t("evaluation.optional")}</code><ChevronDown size={13} /></summary>
              <input aria-label={t("evaluation.claimant")} value={draft.claimant} onChange={(e) => edit({ claimant: e.target.value })} />
            </details>
            {changed && <div className={s.editNote}><p>{t("evaluation.editHint")}</p><button className={s.smallButton} type="button" onClick={() => setEdits(null)}><RotateCcw size={12} />{t("evaluation.reset")}</button></div>}
            {submitError && <p className={s.warn} role="alert">{t("evaluation.runError")}</p>}
            {health === "offline" && <p className={s.warn}>{t("evaluation.teamNeedsModel")}</p>}
            <button type="submit" className={s.primary} disabled={submitting || !draft.report.trim() || health === "offline"}>
              {submitting ? <LoaderCircle size={16} className={s.spin} /> : <Play size={16} fill="currentColor" />}
              {t(submitting ? "evaluation.sending" : changed ? "evaluation.runEdited" : "evaluation.run")}
            </button>
          </form>}
      </aside>
      <section ref={runArea} className={s.card} aria-label={t("evaluation.details")}>
        <div className={s.panelHead}><span className={s.panelIcon}><Boxes size={18} /></span>
          <h2>{t(archiveId ? "evaluation.archived" : "evaluation.active")}</h2>
          {claimId && <code>{claimId}</code>}
        </div>
        {archiveId && <p className={s.archiveNote}>{archived ? t("evaluation.archiveHint", { date: dateTime(archived.archived_at, lang) }) :
          t(archiveError ? "evaluation.archiveError" : "common.loading")}
          {archiveError && <button className={s.smallButton} type="button" onClick={() => setArchiveAttempt((n) => n + 1)}>{t("evaluation.retry")}</button>}</p>}
        {detail && <div className={s.runInfo}>
          <div><strong>{activeCase?.title[lang] || (receipt?.data.team_mode ? t("evaluation.editedCase") : t("evaluation.details"))}</strong>
            <small>{[detail.claim.workflow, detail.claim.rule_id, detail.claim.state].filter(Boolean).join(" · ")}</small></div>
          {!archiveId && <div className={s.runLinks}>{checkpoint && <button type="button" onClick={() => {
            navigate({ view: null });
            requestAnimationFrame(() => { const field = document.querySelector<HTMLElement>("#team-checkpoint :is(input, textarea, button)");
              field?.focus({ preventScroll: true }); document.getElementById("team-checkpoint")?.scrollIntoView({ block: "start" }); });
          }}>{t(checkpoint)}<ChevronDown size={12} /></button>}
            <Link href={`/claims/${encodeURIComponent(detail.claim.id)}/trace`}>{t("evaluation.openClaim")}<ArrowUpRight size={13} /></Link>
          </div>}
        </div>}
        {textOf(receipt?.data.fnol_text) && <details className={s.receipt}><summary><FileText size={13} />{t("evaluation.recordedInput")}<ChevronDown size={12} /></summary><blockquote>{textOf(receipt?.data.fnol_text)}</blockquote></details>}
        <div id="run-views" className={s.tabs} role="group" aria-label={t("evaluation.tabs")}>
          <button type="button" aria-pressed={tab === "team"} onClick={() => navigate({ view: null })}><Layers3 size={15} />{t("evaluation.team")}</button>
          <button type="button" aria-pressed={tab === "evaluation"} onClick={() => navigate({ view: "assessment" })}><ClipboardCheck size={15} />{t("evaluation.evaluation")}</button>
        </div>
        <div hidden={tab !== "team"}>
          <TeamTimeline key={claimId} detail={detail} claimId={claimId} disconnected={disconnected && !archiveId}
            expectTeam={!!activeCase || receipt?.data.team_mode === true} />
          {detail && !archiveId && <div id="team-checkpoint" className={s.claimActions}><ClaimActions detail={detail} followUp={activeCase?.follow_up} /></div>}
        </div>
        <div hidden={tab !== "evaluation"}><Assessment key={`${archiveId ? "archive" : "claim"}-${claimId}`} detail={detail} claimId={claimId}
          archived={archiveId ? archived?.evaluation ?? null : undefined} onBoundCase={setBoundCase} /></div>
      </section>
    </div>
    <Benchmark cases={cases} />
  </main>;
}

function Loading() {
  const t = useT();
  return <main className={s.page}><Nav /><h1>{t("evaluation.title")}</h1><p>{t("evaluation.loadingCases")}</p></main>;
}
export default function Evaluations() {
  return <Suspense fallback={<Loading />}><Studio /></Suspense>;
}
