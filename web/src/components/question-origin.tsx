"use client";

import { useT } from "@/i18n";
import type { ClaimDetail } from "@/lib/types";
import { ModelRequest } from "./flow/model-request";

const origins = ["authorship_rule", "narrative_model", "manager_model", "offline"] as const;

export function QuestionOrigin({ value, detail, askedAt }: { value: unknown; detail?: ClaimDetail; askedAt?: string }) {
  const t = useT();
  const source = origins.find((key) => key === value);
  if (!source) return null;
  const all = detail?.events ?? [];
  const end = all.findIndex((e) => e.type === "claim.parked" && e.ts === askedAt);
  const before = end < 0 ? [] : all.slice(0, end);
  const round = before.slice(before.findLastIndex((e) => e.type === "claim.document_received") + 1);
  const start = source !== "offline" && round.findLast((e) => e.type === "llm.started" && e.data.call_id && e.data.model !== "offline" &&
    ((e.data.task === "team_manager" && source !== "narrative_model") || (e.data.task === "narrative" && source !== "manager_model")));
  const decision = start ? detail?.decisions.find((d) => d.guardrails?.call_id === start.data.call_id) : undefined;
  return <div className="space-y-1 text-xs leading-relaxed text-slate-400">
    <small className="text-xs">{t(`claim.questionSources.${source}`)}</small>
    {start && <details><summary className="cursor-pointer text-teal-300">
      {t(start.data.task === "team_manager" ? "claim.managerRequest" : "claim.narrativeRequest")}
    </summary><ModelRequest started={start} events={round} decision={decision} /></details>}
  </div>;
}
