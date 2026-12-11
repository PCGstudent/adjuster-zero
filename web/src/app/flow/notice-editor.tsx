"use client";

import {
  ArrowUpRight, Camera, Check, ChevronDown, CloudHail, FilePenLine, FileText, Info, LoaderCircle,
  MapPin, PencilLine, Play, Route, ShieldCheck, Siren, UserRound, UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useT } from "@/i18n/provider";
import type { TKey } from "@/i18n/types";
import { availableChanges, type ClaimDraft, type FlowMode, type StudioRun } from "./studio-input";
import { PhotoInput } from "./photo-input";
import { PolicyDirectory } from "./policy-directory";
import styles from "./studio.module.css";

interface EditorProps {
  draft: ClaimDraft;
  edit: (patch: Partial<ClaimDraft>) => void;
  onSubmit: () => void;
  run: StudioRun | null;
  submitting: ClaimDraft["source"] | null;
  processing: boolean;
  edited: boolean;
  mode: FlowMode;
  onMode: (mode: FlowMode) => void;
  health: "connecting" | "gemini" | "offline" | "unavailable";
  photoAvailable: boolean;
  error: TKey | null;
}

export function NoticeEditor({ draft, edit, onSubmit, run, submitting, processing, edited, mode, onMode, health, photoAvailable, error }: EditorProps) {
  const t = useT();
  const text = draft.source === "text";
  const claimant = text ? draft.claimant : draft.photoClaimant;
  const changes = text ? availableChanges(draft.report) : [];
  const waiting = processing && !edited;
  const disabled = Boolean(submitting) || waiting || health === "connecting" || health === "unavailable" ||
    (text ? !draft.report.trim() : !draft.file || !photoAvailable);
  let action: TKey = mode === "team" ? "flow.runTeam" : "flow.run";
  if (submitting) action = submitting === "text" ? "flow.sending" : "flow.photo.sending";
  else if (waiting) action = "flow.processing";
  else if (error) action = "flow.retry";
  else if (edited) action = "flow.runEdit";

  return (
    <section className={styles.editor} aria-labelledby="intake-title">
      <header className={styles.editorHead}>
        <div className={styles.editorMark}><FilePenLine size={20} strokeWidth={1.7} aria-hidden="true" /></div>
        <h2 id="intake-title">{t("flow.intake")}</h2>
        <span className={styles.draftTag} data-changed={edited || undefined}>
          <PencilLine size={11} aria-hidden="true" />{t(edited ? "flow.edited" : "flow.currentDraft")}
        </span>
      </header>
      <form className={styles.editBody} onSubmit={(e) => { e.preventDefault(); if (!disabled) onSubmit(); }}>
        <div className={styles.sourceTabs} role="group" aria-label={t("flow.source")}>
          <button type="button" aria-pressed={text} onClick={() => edit({ source: "text" })}>
            <FileText size={15} aria-hidden="true" />{t("flow.textMode")}
          </button>
          <button type="button" aria-pressed={!text} onClick={() => edit({ source: "photo" })}>
            <Camera size={15} aria-hidden="true" />{t("flow.photoMode")}
          </button>
        </div>
        {text ? (
          <>
            <div className={styles.reportGroup}>
              <label htmlFor="loss-report">{t("flow.narrative")}</label>
              <textarea id="loss-report" rows={4} value={draft.report} placeholder={t("flow.placeholder")}
                onChange={(e) => edit({ report: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
                }} />
            </div>
            {changes.length > 0 && (
              <fieldset className={styles.variations}>
                <legend>{t("flow.changeOne")}</legend>
                <div>
                  {changes.map((change) => {
                    const Icon = change.key.includes("Location") ? MapPin :
                      change.key.includes("Injury") ? Siren : change.key.startsWith("move") ? CloudHail : ShieldCheck;
                    return (
                      <button type="button" key={change.key}
                        onClick={() => edit({ report: draft.report.replace(change.before, change.after) })}>
                        <Icon size={13} aria-hidden="true" />{t(`flow.changes.${change.key}`)}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </>
        ) : (
          <>
            <PhotoInput draft={draft} edit={edit} />
            {!photoAvailable && <p className={styles.notice}><Info size={15} />{t("flow.photo.disabled")}</p>}
          </>
        )}
        <PolicyDirectory key={draft.source} draft={draft} edit={edit} />
        <details className={styles.claimant}>
          <summary>
            <UserRound size={14} aria-hidden="true" /><span>{t("flow.claimant")}</span>
            <small>{claimant || t("flow.optional")}</small><ChevronDown size={14} aria-hidden="true" />
          </summary>
          <label>
            <span>{t("flow.claimantHelp")}</span>
            <input aria-label={t("flow.claimant")} value={claimant} placeholder={t("flow.claimantPlaceholder")}
              onChange={(e) => edit(text ? { claimant: e.target.value } : { photoClaimant: e.target.value })} />
          </label>
        </details>
        <fieldset className={styles.modePicker} disabled={Boolean(submitting)}>
          <legend>{t("flow.processingMode")}</legend>
          <div className={styles.sourceTabs}>
            {(["team", "classic"] as const).map((value) => {
              const Icon = value === "team" ? UsersRound : Route;
              return <button type="button" key={value} aria-pressed={mode === value}
                disabled={value === "team" && health === "offline"} onClick={() => onMode(value)}>
                <Icon size={15} aria-hidden="true" />{t(`flow.modes.${value}`)}
              </button>;
            })}
          </div>
          {health === "offline" && <p className={styles.modeHint}>{t("flow.teamNeedsGemini")}</p>}
        </fieldset>
        {error && <p role="alert" className={styles.error}>{t(error)}</p>}
        <button type="submit" className={styles.submit} disabled={disabled}>
          {submitting || waiting ? <LoaderCircle size={16} className={styles.spin} aria-hidden="true" />
            : <Play size={16} fill="currentColor" aria-hidden="true" />}
          {t(action)}
        </button>
      </form>
      {run && (
        <details className={styles.receipt} key={run.id}>
          <summary>
            <Check size={14} aria-hidden="true" /><span>{t("flow.receipt")}</span>
            <code>{run.id.slice(-5)}</code><ChevronDown size={14} aria-hidden="true" />
          </summary>
          <div className={styles.receiptBody}>
            <p>{t("flow.processingMode")} · {t(`flow.modes.${run.input.mode}`)}</p>
            {run.input.source === "text" ? <blockquote>{run.input.report}</blockquote> :
              <dl>{(["photo", "policy", "date", "location"] as const).map((field) => (
                <div key={field}><dt>{t(`flow.compare.fields.${field}`)}</dt><dd>{run.input[field] || "—"}</dd></div>
              ))}</dl>}
            {run.input.claimant && <p>{t("flow.claimant")} · {run.input.claimant}</p>}
            <Link href={`/claims/${run.id}`}>{run.id}<ArrowUpRight size={12} aria-hidden="true" /></Link>
          </div>
        </details>
      )}
    </section>
  );
}
