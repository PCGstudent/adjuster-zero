"use client";

import Link from "next/link";
import { ArrowRight, GitCompareArrows, Minus, Plus } from "lucide-react";
import { useT } from "@/i18n/provider";
import type { TFunc } from "@/i18n/types";
import type { ClaimDetail } from "@/lib/types";
import { inputChanges, type StudioRun } from "./studio-input";
import styles from "./studio.module.css";

export interface SavedOutcome { workflow: string | null; state: string; rule: string | null }
export interface ComparedRun { run: StudioRun; outcome: SavedOutcome | null }

export function outcomeFrom(detail: ClaimDetail): SavedOutcome {
  const route = detail.events.filter((event) => event.type === "claim.routed").at(-1);
  return {
    workflow: detail.claim.workflow,
    state: detail.claim.state,
    rule: typeof route?.data.rule_id === "string" ? route.data.rule_id : detail.claim.rule_id ?? null,
  };
}

function routeName(workflow: string | null | undefined, t: TFunc) {
  switch (workflow) {
    case "W1": case "W2": case "W3": case "W4": case "W5":
      return t(`flow.compare.routes.${workflow}`);
    default: return t("flow.compare.waiting");
  }
}

function Result({ run, outcome, current }: {
  run: StudioRun; outcome: SavedOutcome | null; current?: boolean;
}) {
  const t = useT();
  return (
    <div className={styles.resultCell} data-current={current || undefined}>
      <span>{t(current ? "flow.compare.after" : "flow.compare.before")}</span>
      <strong>{outcome && !outcome.workflow && ["FAILED", "ESCALATED"].includes(outcome.state)
        ? t("flow.compare.noRoute") : routeName(outcome?.workflow, t)}</strong>
      <div className={styles.resultMeta}>
        {outcome?.workflow && <code>{outcome.workflow}{outcome.rule && ` · ${outcome.rule}`}</code>}
        <Link href={`/claims/${run.id}`} aria-label={run.id}>{run.id}</Link>
      </div>
    </div>
  );
}

export function RunComparison({ previous, run, detail }: {
  previous: ComparedRun; run: StudioRun; detail: ClaimDetail | null;
}) {
  const t = useT();
  const changes = inputChanges(previous.run.input, run.input);
  return (
    <section className={styles.comparison} aria-labelledby="compare-title">
      <h2 id="compare-title"><GitCompareArrows size={17} aria-hidden="true" />{t("flow.compare.title")}</h2>
      <div className={styles.results}>
        <Result run={previous.run} outcome={previous.outcome} />
        <ArrowRight size={17} className={styles.between} aria-hidden="true" />
        <Result run={run} outcome={detail ? outcomeFrom(detail) : null} current />
      </div>
      {changes.length ? (
        <details open className={styles.changeList}>
          <summary>{t("flow.compare.viewEdits")}</summary>
          <dl>{changes.map((change) => (
            <div key={change.field}>
              <dt>{t(`flow.compare.fields.${change.field}`)}</dt>
              <dd>
                {change.before && <span className={styles.removed}>
                  <Minus size={12} aria-label={t("flow.compare.omitted")} /><del>{change.field === "mode" ? t(`flow.modes.${previous.run.input.mode}`) : change.before}</del>
                </span>}
                {change.after && <span className={styles.added}>
                  <Plus size={12} aria-label={t("flow.compare.added")} /><ins>{change.field === "mode" ? t(`flow.modes.${run.input.mode}`) : change.after}</ins>
                </span>}
              </dd>
            </div>
          ))}</dl>
        </details>
      ) : <p className={styles.sameInput}>{t("flow.compare.unchanged")}</p>}
    </section>
  );
}
