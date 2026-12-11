"use client";

import {
  Activity, Ambulance, CarFront, Check, ChevronDown, CloudHail, Fingerprint, FlaskConical, ListPlus, MapPinOff, ScanEye, ShieldAlert,
} from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { RunEvidence } from "@/components/flow/run-evidence";
import { Nav } from "@/components/nav";
import { useT } from "@/i18n/provider";
import type { TKey } from "@/i18n/types";
import { agent, ApiResponseError, ClaimRequestError } from "@/lib/agent";
import type { EvaluationCase } from "@/lib/evaluation-types";
import { parseTraceStage } from "@/lib/trace-stage";
import { useAgentHealth, useLiveClaim } from "@/lib/hooks";
import { NoticeEditor } from "./notice-editor";
import { outcomeFrom, RunComparison, type ComparedRun } from "./run-comparison";
import {
  additionalCases, inputChanges, isCatalogPreset, newDraft, presetDraft, primaryCases, recordedDraft, selectedPreset, submittedInput,
  type ClaimDraft, type FlowMode, type ScenarioKey, type StudioRun,
} from "./studio-input";
import styles from "./studio.module.css";

const icons = { glass: CarFront, "hail-exposure": CloudHail, lapsed: ShieldAlert, fraud: Fingerprint, missing: MapPinOff, injury: Ambulance };
const stoppedStates = new Set(["INFO_PENDING", "REVIEW_PENDING", "CLOSED", "ESCALATED", "DENIED", "WITHDRAWN", "FAILED"]);

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reader.onabort = () => reject(new Error("Image read failed"));
    reader.readAsDataURL(file);
  });
}

function updateLocation(params: Record<string, string | null>, push = false) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (url.href === window.location.href) return;
  if (push) window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}

function FlowStudio() {
  const t = useT();
  const health = useAgentHealth();
  const search = useSearchParams();
  const claimId = search.get("claim");
  const scenario = search.get("scenario");
  const [catalog, setCatalog] = useState<EvaluationCase[]>([]);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [editor, setEditor] = useState<{ forClaim: string | null; draft: ClaimDraft } | null>(null);
  const [submitted, setSubmitted] = useState<StudioRun | null>(null);
  const [comparison, setPrevious] = useState<(ComparedRun & { nextId: string }) | null>(null);
  const previous = comparison?.nextId === claimId ? comparison : null;
  const [submittingSource, setSubmittingSource] = useState<ClaimDraft["source"] | null>(null);
  const [error, setError] = useState<TKey | null>(null);
  const posting = useRef(false);
  const evidenceArea = useRef<HTMLDivElement>(null);
  const { detail, disconnected, notFound } = useLiveClaim(claimId);
  const { detail: earlierDetail } = useLiveClaim(previous && !previous.outcome ? previous.run.id : null);
  const hasPreset = (key: ScenarioKey) => !isCatalogPreset(key) || catalog.some((c) => c.id === key);
  const receipt = detail?.events.find((event) => event.type === "claim.received")?.data;
  const referenceId = (receipt?.evaluation_case as { id?: string } | undefined)?.id;
  const followUp = catalog.find((c) => c.id === referenceId)?.follow_up;
  const restored = detail ? recordedDraft(detail) : null;
  const recordedMode: FlowMode = receipt?.team_mode === true || detail?.events.some((event) => event.type === "agent.started")
    ? "team" : "classic";
  const run = submitted && submitted.id === claimId ? submitted :
    restored && claimId ? { id: claimId, input: submittedInput(restored, recordedMode), photoDescription: undefined } : null;
  const localDraft = editor && editor.forClaim === claimId ? editor.draft : null;
  const sample = presetDraft(scenario, catalog);
  const waitingForSample = isCatalogPreset(scenario) && !sample && !localDraft && !restored;
  const draft = localDraft ?? sample ?? restored ??
    (waitingForSample || (claimId && !disconnected) ? newDraft("") : newDraft());
  const preset = selectedPreset(draft, catalog);
  const requestedMode = search.get("mode");
  const mode: FlowMode = health === "offline" ? "classic" :
    requestedMode === "team" || requestedMode === "classic" ? requestedMode : run?.input.mode ?? "team";
  const currentInput = submittedInput(draft, mode);
  const submitting = submittingSource !== null;
  const edited = !!run && (run.input.source !== draft.source || inputChanges(run.input, currentInput).length > 0);
  const processing = !!claimId && !disconnected && !stoppedStates.has(detail?.claim.state ?? "");
  const photoRun = run?.input.source === "photo";
  const assessment = photoRun && detail?.decisions.findLast((d) => d.output?.task === "vision")?.output?.description;
  const vision = typeof assessment === "string" ? assessment : run?.photoDescription;
  const visionFailed = photoRun && !vision && !detail?.claim.workflow && ["ESCALATED", "FAILED"].includes(detail?.claim.state ?? "");

  useEffect(() => {
    let active = true;
    agent.evaluationCases().then((data) => {
      if (active) { setCatalog(data.cases); setCatalogError(false); }
    }).catch(() => { if (active) setCatalogError(true); });
    return () => { active = false; };
  }, [catalogAttempt]);

  // An edited report can be run while its predecessor is still being evaluated.
  useEffect(() => {
    if (!earlierDetail || !stoppedStates.has(earlierDetail.claim.state)) return;
    setPrevious((earlier) => earlier?.run.id === earlierDetail.claim.id && !earlier.outcome
      ? { ...earlier, outcome: outcomeFrom(earlierDetail) } : earlier);
  }, [earlierDetail]);

  function choose(key: ScenarioKey) {
    const next = presetDraft(key, catalog);
    if (!next) return;
    setEditor({ forClaim: claimId, draft: next });
    updateLocation({ scenario: key });
    setError(null);
  }

  function edit(patch: Partial<ClaimDraft>) {
    const next = { ...draft, ...patch };
    setEditor({ forClaim: claimId, draft: next });
    updateLocation({ scenario: selectedPreset(next, catalog) });
    setError(null);
  }

  async function submit() {
    if (posting.current || health === "connecting" || health === "unavailable") return;
    posting.current = true;
    setSubmittingSource(draft.source);
    setError(null);
    try {
      let id: string;
      let description = "";
      if (draft.source === "photo") {
        if (!draft.file) return;
        const result = await agent.injectVision({
          image_base64: await readImage(draft.file), mime: draft.file.type, background: true, team_mode: mode === "team",
          claimant_id: currentInput.claimant || undefined, policy_number: currentInput.policy || undefined,
          loss_date: currentInput.date || undefined, loss_location: currentInput.location || undefined,
        }).catch((failure: unknown) => {
          if (failure instanceof ClaimRequestError) return { claim_id: failure.claimId, description: undefined };
          throw failure;
        });
        id = result.claim_id;
        description = result.description ?? "";
      } else {
        const reference = mode === "team" && catalog.find((c) => c.report === currentInput.report &&
          c.claimant_id === (currentInput.claimant || "CLMT-DEMO"));
        const result = reference ? await agent.runEvaluationCase(reference.id) : await agent.injectCustom({
          fnol_text: currentInput.report, claimant_id: currentInput.claimant || undefined, team_mode: mode === "team",
        });
        id = result.claim_id;
      }
      const current = new URL(window.location.href);
      if (current.pathname !== "/flow" || current.searchParams.get("claim") !== claimId) return;
      if (run) {
        setPrevious({ nextId: id, run, outcome: detail && stoppedStates.has(detail.claim.state) ? outcomeFrom(detail) : null });
      }
      setSubmitted({ id, input: currentInput, photoDescription: description || undefined });
      setEditor((latest) => ({ forClaim: id, draft: latest && latest.forClaim === claimId ? latest.draft : draft }));
      updateLocation({ claim: id, stage: null }, true);
      if (window.matchMedia("(max-width: 899px)").matches) {
        requestAnimationFrame(() => evidenceArea.current?.scrollIntoView({
          block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
        }));
      }
    } catch (failure) {
      setError(mode === "team" && failure instanceof ApiResponseError && failure.status === 503
        ? "flow.teamNeedsGemini" : draft.source === "photo" ? "flow.visionFailed" : "flow.failed");
    } finally {
      posting.current = false;
      setSubmittingSource(null);
    }
  }

  return (
    <main className={styles.studio}>
      <Nav claimId={claimId} />
      <header className={styles.hero}>
        <div>
          <h1>{t("flow.title")}</h1>
          <p>{t("flow.intro")}</p>
        </div>
        <div className={styles.runtime}>
          <span className={styles.health} data-mode={health} role="status">
            <Activity size={15} strokeWidth={2} aria-hidden="true" />{t(`flow.health.${health}`)}
          </span>
          <span className={styles.synthetic}><FlaskConical size={13} aria-hidden="true" />{t("flow.synthetic")}</span>
        </div>
      </header>

      <section className={styles.library} aria-labelledby="sample-claims">
        <div className={styles.caseControls}>
          <h2 id="sample-claims">{t("flow.scenarios")}</h2>
          <Link className={styles.evalLink} href="/evaluations"><FlaskConical size={13} />{t("evaluation.catalogLink")}</Link>
          <label className={styles.moreCases}>
            <ListPlus size={14} aria-hidden="true" />
            <select aria-label={t("flow.moreCases")} value={additionalCases.find((key) => key === preset) ?? ""}
              onChange={(e) => {
                const match = additionalCases.find((key) => key === e.target.value);
                if (match) choose(match);
              }}>
              <option value="" disabled>{t("flow.moreCases")}</option>
              {additionalCases.filter(hasPreset).map((key) => <option value={key} key={key}>{t(`flow.presets.${key}`)}</option>)}
            </select>
            <ChevronDown size={12} aria-hidden="true" />
          </label>
        </div>
        <div className={styles.scenarios}>
          {primaryCases.filter(hasPreset).map((key) => {
            const Icon = icons[key];
            return (
              <button type="button" key={key} className={styles.scenario} aria-pressed={preset === key}
                data-case={key} onClick={() => choose(key)}>
                <span className={styles.caseIcon}><Icon size={20} strokeWidth={1.65} aria-hidden="true" /></span>
                <span>{t(`flow.presets.${key}`)}</span>
                {preset === key && <Check size={13} className={styles.selectedCheck} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        {waitingForSample && <div className={styles.sampleStatus} role="status">
          {t(catalogError ? "evaluation.unavailableCases" : "evaluation.loadingCases")}
          {catalogError && <button type="button" onClick={() => setCatalogAttempt((n) => n + 1)}>{t("evaluation.retry")}</button>}
        </div>}
      </section>

      <div className={styles.workspace}>
        <NoticeEditor draft={draft} edit={edit} onSubmit={submit} run={run}
          submitting={submittingSource} processing={processing} edited={edited}
          mode={mode} onMode={(value) => { updateLocation({ mode: value }); setError(null); }}
          health={health}
          error={error ?? (visionFailed && !edited && !submitting ? "flow.photo.stopped" : null)}
          photoAvailable={health !== "offline"} />
        <div className={styles.evidence} ref={evidenceArea}>
          {previous && run && !submitting && <RunComparison previous={previous} run={run} detail={detail} />}
          {vision && !submitting && <section className={styles.vision}>
            <header><h2><ScanEye size={16} aria-hidden="true" />{t("flow.photo.interpretation")}</h2><span>{run?.input.photo}</span></header>
            <p>{vision}</p>
          </section>}
          <RunEvidence detail={submitting ? null : detail} claimId={submitting ? null : claimId}
            submitting={submitting} initialStage={parseTraceStage(search.get("stage")) ?? (photoRun ? "intake" : undefined)}
            teamPreview={claimId && !submitting ? run?.input.mode === "team" : mode === "team"}
            followUp={followUp} loadError={disconnected && !submitting ? t(notFound ? "flow.missingRecord" : "flow.interrupted") : null} />
        </div>
      </div>
    </main>
  );
}

export default function Flow() {
  const t = useT();
  return <Suspense fallback={<main className={styles.studio}><Nav /><header className={styles.hero}><h1>{t("flow.title")}</h1></header></main>}><FlowStudio /></Suspense>;
}
