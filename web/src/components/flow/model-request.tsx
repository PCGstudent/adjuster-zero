"use client";

import { useState } from "react";
import { ChevronDown, ImageIcon } from "lucide-react";
import { useLang } from "@/i18n";
import type { TKey } from "@/i18n/types";
import type { AgentDecision, ClaimEvent } from "@/lib/types";
import { recordedTime } from "./evidence-data";
import { asText, callEvents, isObject, taskOf } from "./inspection-data";
import styles from "./inspection.module.css";

interface Props {
  decision?: AgentDecision | null;
  events?: ClaimEvent[];
  started?: ClaimEvent;
}

function RecordedText({ label, value }: { label: string; value: string }) {
  return <section className={styles.block}><h4>{label}</h4><pre tabIndex={0} aria-label={label}>{value}</pre></section>;
}

const historyLabels: Record<string, TKey> = {
  "llm.started": "inspection.start", "llm.completed": "inspection.end", "llm.failed": "inspection.failure",
  "llm.rate_limited": "inspection.rate", "llm.schema_repair": "inspection.repairing", "llm.downgraded": "inspection.downgraded",
};

function History({ events, prompt }: { events: ClaimEvent[]; prompt: string }) {
  const { t, lang } = useLang();
  let repairPrompt = "";
  return (
    <ol className={styles.history}>
      {events.map((event, i) => {
        const data = event.data;
        if (event.type === "llm.schema_repair") repairPrompt = asText(data.repair_prompt);
        const attempt = event.type === "llm.attempt_started" || event.type === "llm.attempt_finished";
        const ended = event.type === "llm.attempt_finished";
        const status = ended ? (data.status === "error" ? "inspection.failed" : data.raw_response == null ? "inspection.empty" : "inspection.returned") : "inspection.start";
        const label = attempt && typeof data.attempt === "number" ? t("inspection.attempt", { n: data.attempt }) :
          historyLabels[event.type] ? t(historyLabels[event.type]) : event.type;
        const message = attempt && !ended ? data.request_kind === "repair" ? repairPrompt : prompt : "";
        const raw = asText(data.raw_response);
        const info = [
          attempt && t(data.request_kind === "repair" ? "inspection.repair" : "inspection.initial"),
          attempt && t(status), event.type === "llm.downgraded" && data.from && data.to ?
            `${asText(data.from)} → ${asText(data.to)}` : asText(data.model), asText(data.reason_code),
          typeof data.http_status === "number" && `HTTP ${data.http_status}`,
          event.type === "llm.rate_limited" && typeof data.status === "number" && `HTTP ${data.status}`,
          typeof data.retry_in_s === "number" && t("inspection.retryAfter", { seconds: data.retry_in_s }),
          typeof data.latency_ms === "number" && `${data.latency_ms.toLocaleString(lang)} ms`,
          typeof data.tokens_in === "number" && typeof data.tokens_out === "number" &&
            `${data.tokens_in} ${t("inspection.input")} / ${data.tokens_out} ${t("inspection.output")}`,
        ].filter(Boolean);
        return (
          <li key={`${event.ts}-${i}`}>
            <div className={styles.historyTitle}><strong>{label}</strong><time dateTime={event.ts} title={event.ts}>{recordedTime(event.ts, lang)}</time></div>
            <small>{info.join(" · ")}</small>
            {typeof data.model_version === "string" && <small className={styles.providerId}>{t("inspection.providerVersion")} · {data.model_version}</small>}
            {typeof data.finish_reason === "string" && <small className={styles.providerId}>{t("inspection.finishReason")} · {data.finish_reason}</small>}
            {typeof data.provider_response_id === "string" && <small className={styles.providerId}>{t("inspection.providerId")} · {data.provider_response_id}</small>}
            {(message || raw || (event.type === "llm.schema_repair" && repairPrompt)) && <details className={styles.fold}>
              <summary>{t(raw ? "inspection.raw" : "inspection.attemptText")}<ChevronDown size={12} aria-hidden="true" /></summary>
              <pre tabIndex={0}>{raw || message || repairPrompt}</pre>
            </details>}
          </li>
        );
      })}
    </ol>
  );
}

export function ModelRequest({ decision = null, events = [], started }: Props) {
  const { t, lang } = useLang();
  const [view, setView] = useState<"request" | "response" | "history">("request");
  const trail = callEvents(decision, events, started);
  const start = started ?? trail.find((event) => event.type === "llm.started");
  const finish = trail.findLast((event) => event.type === "llm.completed" || event.type === "llm.failed");
  const lastAttempt = trail.findLast((event) => event.type === "llm.attempt_finished");
  const first = start?.data ?? {};
  const requestedModel = asText(first.model);
  const model = requestedModel || decision?.model || asText(finish?.data.model);
  const offline = model === "offline";
  const prompt = asText(first.prompt) || asText(decision?.prompt);
  const system = asText(first.system_prompt) || asText(decision?.system_prompt);
  const raw = lastAttempt?.data.status === "response" ? asText(lastAttempt.data.raw_response) : "";
  const input = decision?.tokens_in ?? finish?.data.tokens_in;
  const output = decision?.tokens_out ?? finish?.data.tokens_out;
  const latency = decision?.latency_ms ?? finish?.data.latency_ms;
  const assets = Array.isArray(first.attachments) ? first.attachments.filter(isObject) : [];
  const image = !offline && (assets.length > 0 || (decision && taskOf(decision) === "vision"));
  const panes = (["request", "response", "history"] as const).filter((key) =>
    (key !== "history" || Boolean(trail.length)) && (key !== "request" || !offline || Boolean(prompt || system)));
  const current = panes.includes(view) ? view : panes[0];
  return (
    <section className={styles.request} aria-label={t("inspection.inspector")}>
      {!offline && <dl className={styles.meta}>
        {model && <div><dt>{t(requestedModel ? "inspection.requestedModel" : "inspection.model")}</dt><dd>{model}</dd></div>}
        {typeof latency === "number" && <div><dt>{t("inspection.latency")}</dt><dd>{latency.toLocaleString(lang)} ms</dd></div>}
        {typeof input === "number" && typeof output === "number" && <div><dt>{t("inspection.usage")}</dt><dd>{input.toLocaleString(lang)} {t("inspection.input")} / {output.toLocaleString(lang)} {t("inspection.output")}</dd></div>}
        {typeof first.schema_name === "string" && <div><dt>{t("inspection.schema")}</dt><dd>{first.schema_name}{typeof first.response_mime_type === "string" && ` · ${first.response_mime_type}`}</dd></div>}
        {typeof first.temperature === "number" && <div><dt>{t("inspection.temperature")}</dt><dd>{first.temperature.toLocaleString(lang)}</dd></div>}
      </dl>}
      {offline && <p className={styles.note}>{t("inspection.offline")}</p>}
      {finish?.type === "llm.failed" && <p className={styles.failure} role="status">{t("inspection.interrupted")}{asText(finish.data.reason_code) && ` · ${finish.data.reason_code}`}</p>}
      {!decision && start && !finish && <p className={styles.note} role="status">{t("inspection.waiting")}</p>}
      <div className={styles.tabs} role="group" aria-label={t("inspection.inspector")}>
        {panes.map((key) => (
          <button type="button" key={key} aria-pressed={key === current} onClick={() => setView(key)}>{t(`inspection.${key}`)}</button>
        ))}
      </div>
      {current === "request" && <>
        {system && <RecordedText label={t("inspection.system")} value={system} />}
        {prompt && <RecordedText label={t("inspection.message")} value={prompt} />}
        {!prompt && !offline && <p className={styles.note}>{t("inspection.unavailable")}</p>}
        {isObject(first.response_schema) && <details className={styles.fold}>
          <summary>{t("inspection.jsonSchema")}<ChevronDown size={12} aria-hidden="true" /></summary>
          <pre tabIndex={0}>{JSON.stringify(first.response_schema, null, 2)}</pre>
        </details>}
        {image && <section className={styles.block}><h4>{t("inspection.attachments")}</h4>
          <ul className={styles.assets}>{(assets.length ? assets : [{}]).map((asset, i) => (
            <li key={i}><ImageIcon size={15} aria-hidden="true" /><div><strong>{t("inspection.image")}</strong>
              {typeof asset.mime_type === "string" && <small>{asset.mime_type}{typeof asset.byte_length === "number" && ` · ${asset.byte_length.toLocaleString(lang)} B`}</small>}
              {typeof asset.sha256 === "string" && <code>SHA-256 {asset.sha256}</code>}
            </div></li>
          ))}</ul>
        </section>}
      </>}
      {current === "response" && <>
        {raw && <RecordedText label={t("inspection.raw")} value={raw} />}
        {decision?.output && (raw ? <details className={styles.fold}>
          <summary>{t("inspection.saved")}<ChevronDown size={12} aria-hidden="true" /></summary>
          <pre tabIndex={0}>{JSON.stringify(decision.output, null, 2)}</pre>
        </details> : <RecordedText label={t("inspection.saved")} value={JSON.stringify(decision.output, null, 2)} />)}
        {!raw && !decision?.output && (finish || decision) && <p className={styles.note}>{t("inspection.noResponse")}</p>}
      </>}
      {current === "history" && <History events={trail} prompt={prompt} />}
    </section>
  );
}
