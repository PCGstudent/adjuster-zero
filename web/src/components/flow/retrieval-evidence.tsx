"use client";

import { BookOpen, ChevronDown, Search } from "lucide-react";
import { useLang } from "@/i18n";
import type { ClaimDetail, ToolCall } from "@/lib/types";
import { recordedTime } from "./evidence-data";
import { asText, retrievalsFor, unmatchedCitations, type RetrievalRecord } from "./inspection-data";
import { ModelRequest } from "./model-request";
import styles from "./inspection.module.css";

export { retrievalsFor } from "./inspection-data";

function SearchResult({ group, detail, open, compact }: { group: RetrievalRecord; detail: ClaimDetail; open: boolean; compact: boolean }) {
  const { t, lang } = useLang();
  const { call, chunks, decision, started, purpose } = group;
  const query = asText(call.args?.query);
  return (
    <article className={styles.query}>
      <header className={styles.queryHeader}>
        <h4><BookOpen size={15} aria-hidden="true" />{t(purpose === "coverage" ? "inspection.coverage" : purpose === "tiebreak" ? "inspection.tiebreak" : "inspection.search")}</h4>
        <time dateTime={call.ts} title={call.ts}>{recordedTime(call.ts, lang)}</time>
      </header>
      {query && <div className={styles.queryText}><Search size={13} aria-hidden="true" /><code aria-label={t("inspection.query")}>{query}</code></div>}
      {call.status === "error" && <p className={styles.note}>{t("inspection.searchError")}{call.error_code && ` · ${call.error_code}`}</p>}
      {chunks.length ? (
        <details className={styles.matches} open={open}>
          <summary>
            <span>{chunks.length === 1 ? t("inspection.singleResult") : t("inspection.results", { n: chunks.length })}</span>
            {call.cached && <small>{t("inspection.cached")}</small>}
            {call.result?.low_relevance === true && <small>{t("inspection.lowRelevance")}</small>}
            <ChevronDown size={12} aria-hidden="true" />
          </summary>
          <ul>{chunks.map((chunk, index) => (
            <li key={`${chunk.id}-${index}`}>
              <details className={styles.passage}>
                <summary>
                  <span className={styles.passageTitle}><strong>{chunk.section || chunk.id}</strong>
                    {chunk.score != null && <small>{t("inspection.score")} {chunk.score.toLocaleString(lang, { maximumFractionDigits: 4 })}</small>}
                    <ChevronDown size={12} aria-hidden="true" />
                  </span>
                  <span className={styles.references}><code>{chunk.id}</code>
                    {chunk.sent && <small>{t("inspection.sent")}</small>}
                    {chunk.cited ? <small data-cited="true">{t(chunk.citedBy === "model" ? "inspection.cited" : "inspection.investigation")}</small> :
                      !chunk.sent && <small>{t(chunk.sent === false ? "inspection.onlyRetrieved" : "inspection.retrieved")}</small>}
                  </span>
                  {chunk.text && <span className={styles.preview}>{chunk.text}</span>}
                </summary>
                <blockquote>{chunk.text || t("inspection.excerptUnavailable")}</blockquote>
              </details>
            </li>
          ))}</ul>
        </details>
      ) : call.status !== "error" && <p className={styles.note}>{t("inspection.noChunks")}</p>}
      {(decision || started) && !compact && <details className={styles.consumer}>
        <summary>{t("inspection.openRequest")}<ChevronDown size={13} aria-hidden="true" /></summary>
        <ModelRequest decision={decision} started={started} events={detail.events} />
      </details>}
      {!decision && !started && <p className={styles.note}>{t("inspection.noLink")}</p>}
    </article>
  );
}

export function RetrievalEvidence({ detail, only, compact = false }: { detail: ClaimDetail; only?: ToolCall; compact?: boolean }) {
  const { t } = useLang();
  const groups = retrievalsFor(detail);
  const selected = only ? groups.filter((g) => g.call === only || (only.id != null && g.call.id === only.id)) : groups;
  const missing = only ? [] : unmatchedCitations(detail, groups);
  return (
    <section className={styles.searches} aria-label={t("inspection.searches")}>
      {!selected.length && <p className={styles.note}>{t("inspection.noSearches")}</p>}
      {selected.map((group, i) => <SearchResult key={`${group.call.ts}-${i}`} group={group} detail={detail} open={!compact && i === 0} compact={compact} />)}
      {missing.length > 0 && <div className={styles.orphans}><h4>{t("inspection.historical")}</h4>
        <ul>{missing.map((id) => <li key={id}><code>{id}</code></li>)}</ul>
      </div>}
    </section>
  );
}
