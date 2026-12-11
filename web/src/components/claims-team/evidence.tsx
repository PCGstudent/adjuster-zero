"use client";

import { Bookmark, Braces, ChevronRight, Database, Link2, X } from "lucide-react";
import { useId, useState } from "react";
import { useLang, useT } from "@/i18n";
import type { TFunc, TKey } from "@/i18n/types";
import { eventLabel, toolLabel } from "@/i18n/domain";
import type { ClaimDetail, ClaimEvent, ToolCall } from "@/lib/types";
import type { CaseEvaluation } from "@/lib/evaluation-types";
import { recordedTime } from "@/components/flow/evidence-data";
import { asText, isObject } from "@/components/flow/inspection-data";
import { ModelRequest } from "@/components/flow/model-request";
import { hasChunk, teamTurns, type Sources, type TeamCall } from "./team-data";
import s from "./team.module.css";

export function label(t: TFunc, group: string, value: string) {
  const key = `evaluation.${group}.${value}` as TKey;
  const localized = t(key);
  return localized === key ? value.replace(/[_-]+/g, " ") : localized;
}

export function Payload({ name, value }: { name: string; value: unknown }) {
  if (value == null || value === "") return null;
  return <div className={s.payload}><strong>{name}</strong>
    <pre tabIndex={0}>{typeof value === "string" ? value : JSON.stringify(value, null, 2)}</pre></div>;
}

function eventFor(id: string, detail: ClaimDetail): ClaimEvent | undefined {
  if (!id.startsWith("row-")) return detail.events.find((e) => String(e.id) === id);
  const n = Number(id.slice(4));
  if (!Number.isSafeInteger(n) || n < 1) return;
  return detail.events.filter((e) => !e.type.startsWith("evaluation.") &&
    e.data.task !== "explain" && e.data.task !== "evaluation_judge")[n - 1];
}

function sourcesForChunk(detail: ClaimDetail, id: string, ids: string[], scope?: Sources): readonly ToolCall[] {
  if (scope) return scope.get(id) ?? [];
  const linked = detail.tool_calls.filter((c) => ids.includes(`tool:${c.id}`) && hasChunk(c, id));
  if (linked.length) return linked;
  const contextual = new Set<ToolCall>();
  const anchorEvents = ids.filter((r) => r.startsWith("event:")).map((r) => eventFor(r.slice(6), detail)).filter((e) => !!e);
  const turnAnchors = anchorEvents.filter((e) => e.type.startsWith("agent."));
  if (turnAnchors.length) {
    for (const turn of teamTurns(detail)) {
      if (turn.events.some((e) => turnAnchors.includes(e))) for (const call of turn.sources.get(id) ?? []) contextual.add(call);
    }
  }
  let decisionSource = false;
  for (const decision of detail.decisions) {
    if (!ids.includes(`decision:${decision.id}`) || decision.guardrails?.retrieval_tool_call_id == null) continue;
    decisionSource = true;
    const source = detail.tool_calls.find((c) => String(c.id) === String(decision.guardrails?.retrieval_tool_call_id) && hasChunk(c, id));
    if (source) contextual.add(source);
  }
  if (turnAnchors.length || decisionSource) return [...contextual];
  // An archive may have no source association. A single observed occurrence
  // is unambiguous; identical chunk IDs from multiple rounds are not.
  const all = detail.tool_calls.filter((c) => hasChunk(c, id));
  return all.length === 1 ? all : [];
}

type ReferenceLabels = CaseEvaluation["references"];
function Reference({ id, ids, detail, references, scope }: {
  id: string; ids: string[]; detail: ClaimDetail; references?: ReferenceLabels; scope?: Sources;
}) {
  const { t, lang } = useLang();
  const [kind, ...pieces] = id.split(":");
  const value = pieces.join(":");
  if (scope && kind !== "tool" && !id.includes("#")) {
    return <><h5>{id}</h5><p>{t("evaluation.missingRef")}</p></>;
  }
  if (kind === "tool") {
    const rows = scope ? scope.get(id) ?? [] : detail.tool_calls.filter((c) => String(c.id) === value);
    const call = rows.length === 1 ? rows[0] : null;
    if (call) return <>
      <h5><Database size={14} />{toolLabel(t, call.tool)}<time dateTime={call.ts}>{recordedTime(call.ts, lang)}</time></h5>
      <Payload name={t("evaluation.args")} value={call.args} /><Payload name={t("evaluation.result")} value={call.result ?? call.error_code} />
    </>;
  } else if (kind === "decision" || kind === "call") {
    const d = detail.decisions.find((v) => kind === "decision" ? String(v.id) === value : v.guardrails?.call_id === value);
    const linkedId = kind === "call" ? value : d?.guardrails?.call_id;
    const start = linkedId ? detail.events.find((e) => e.type === "llm.started" && e.data.call_id === linkedId) : undefined;
    if (d?.model || start) return <ModelRequest decision={d} started={start} events={detail.events} />;
    if (d) return <Payload name={t("evaluation.raw")} value={d.output} />;
  } else if (kind === "event") {
    const e = eventFor(value, detail);
    if (e) return <><h5>{eventLabel(t, e.type)}<time dateTime={e.ts}>{recordedTime(e.ts, lang)}</time></h5><Payload name={t("evaluation.raw")} value={e.data} /></>;
  } else if (kind === "approval") {
    const matches = detail.events.filter((e) => e.data.approval_id === value);
    if (matches.length) return <>{matches.map((e, i) => <Payload key={e.id ?? i} name={eventLabel(t, e.type)} value={e.data} />)}</>;
  } else if (kind === "claim" && value === detail.claim.id) {
    return <Payload name={detail.claim.id} value={detail.claim} />;
  } else if (id.includes("#")) {
    const sources = sourcesForChunk(detail, id, ids, scope);
    if (sources.length) return <>{sources.map((call) => {
      const chunks = call.result?.chunks;
      const chunk = Array.isArray(chunks) && chunks.filter(isObject).find((c) => c.id === id);
      if (!chunk) return null;
      return <section className={s.source} key={call.id}>
        <h5><Bookmark size={14} />{asText(chunk.section) || id}<time dateTime={call.ts}>{recordedTime(call.ts, lang)}</time></h5>
        {asText(chunk.doc) && <small>{asText(chunk.doc)}</small>}
        {asText(chunk.text) && <blockquote>{asText(chunk.text)}</blockquote>}
        <small>{toolLabel(t, call.tool)} · <code>tool:{call.id}</code>{asText(call.args?.query) && ` · ${call.args?.query}`}</small>
      </section>;
    })}</>;
  }
  return <><h5>{references?.[id]?.label || id}</h5><p>{t("evaluation.missingRef")}</p></>;
}

export function EvidenceRefs({ ids, detail, references, scope }: {
  ids: string[]; detail: ClaimDetail; references?: ReferenceLabels; scope?: Sources;
}) {
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const panel = useId();
  const unique = [...new Set(ids)];
  if (!unique.length) return null;
  return <div className={s.references}>
    <div className={s.refLinks} role="group" aria-label={t("evaluation.refs")}>{unique.map((id) =>
      <button type="button" key={id} onClick={() => setOpen(open === id ? null : id)} aria-expanded={open === id} aria-controls={open === id ? panel : undefined}>
        {id.startsWith("tool:") ? <Database size={12} /> : <Link2 size={12} />}<code>{id}</code><ChevronRight size={11} />
      </button>)}</div>
    {open && unique.includes(open) && <div className={s.refBody} id={panel}>
      <button type="button" className={s.closeRef} aria-label={t("evaluation.close")} onClick={() => setOpen(null)}><X size={14} /></button>
      <Reference id={open} ids={unique} detail={detail} references={references} scope={scope} />
    </div>}
  </div>;
}

export function CallLinks({ calls, detail }: {
  calls: { id: string; name: string; request?: TeamCall }[]; detail: ClaimDetail;
}) {
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const panel = useId();
  if (!calls.length) return null;
  const selected = open && calls.find((c) => c.id === open);
  return <div>
    <div className={s.refLinks} role="group" aria-label={t("evaluation.choices")}>{calls.map((c) => <button key={c.id}
      className={s.callChip} type="button" aria-expanded={open === c.id} aria-controls={open === c.id ? panel : undefined} onClick={() => setOpen(open === c.id ? null : c.id)}>
      <Braces size={13} />{c.name}<ChevronRight size={11} />
    </button>)}</div>
    {selected && <div className={s.refBody} id={panel}>{selected.request
      ? <ModelRequest decision={selected.request.decision} started={selected.request.started} events={selected.request.events} />
      : <Reference id={`call:${selected.id}`} ids={[]} detail={detail} />}</div>}
  </div>;
}
