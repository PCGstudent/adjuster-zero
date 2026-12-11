"use client";

import { useT } from "@/i18n";
import type { Lang } from "@/i18n/types";
import { isObject } from "@/components/flow/inspection-data";
import { label } from "@/components/claims-team/evidence";
import s from "./evaluation.module.css";

export { CallLinks, EvidenceRefs, label, Payload } from "@/components/claims-team/evidence";
export { refsOf } from "@/components/claims-team/team-data";
export { asText as textOf } from "@/components/flow/inspection-data";

export function objectOf(v: unknown): Record<string, unknown> { return isObject(v) ? v : {}; }
export function dateTime(ts: string | null | undefined, lang: Lang) {
  if (!ts) return "";
  const date = new Date(ts);
  return Number.isNaN(date.getTime()) ? ts : date.toLocaleString(lang === "pt" ? "pt-PT" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
}
export function Status({ value }: { value: string }) {
  const t = useT();
  return <span className={s.status} data-status={value}><i aria-hidden="true" />{label(t, "statuses", value)}</span>;
}
