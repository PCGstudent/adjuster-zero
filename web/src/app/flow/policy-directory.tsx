"use client";

import { BookOpen, Check, ChevronDown } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import policies from "../../../../db/seeds/policies.json";
import { money } from "@/components/flow/evidence-data";
import { useLang } from "@/i18n/provider";
import type { ClaimDraft } from "./studio-input";
import styles from "./studio.module.css";

// seed.run exports the same registry used by the policy_lookup tool.
const register = Object.entries(policies).sort(([a, first], [b, second]) =>
  first.status.localeCompare(second.status) || a.localeCompare(b));
const policyNumber = /\bPOL-\d+\b(?!-)/gi;

export function PolicyDirectory({ draft, edit }: {
  draft: ClaimDraft;
  edit: (patch: Partial<ClaimDraft>) => void;
}) {
  const { lang, t } = useLang();
  const params = useSearchParams();
  const [lookupDate, setLookupDate] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ key: "applied" | "copied" | "manualCopy"; number: string } | null>(null);
  const photo = draft.source === "photo";
  const date = lookupDate ?? (photo ? draft.photoDate : "");
  const numbers = new Set((draft.report.match(policyNumber) ?? []).map((n) => n.toUpperCase()));
  const copyOnly = !photo && numbers.size > 1;
  const selected = photo ? draft.photoPolicy.trim().toUpperCase() : numbers.size === 1 ? [...numbers][0] : "";
  const formatDate = new Intl.DateTimeFormat(lang === "pt" ? "pt-PT" : "en-US", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });

  async function applyNumber(number: string) {
    if (copyOnly) {
      try {
        await navigator.clipboard.writeText(number);
        setNotice({ key: "copied", number });
      } catch {
        setNotice({ key: "manualCopy", number });
      }
      return;
    }
    if (photo) {
      edit({ photoPolicy: number });
    } else {
      const report = numbers.size ? draft.report.replace(policyNumber, number)
        : [draft.report.trimEnd(), number].filter(Boolean).join("\n");
      edit({ report });
    }
    setNotice({ key: "applied", number });
  }

  return <details id="demo-policies" className={styles.policyDirectory} open={params.get("policies") === "1" || undefined}>
    <summary><BookOpen size={15} aria-hidden="true" /><span>{t("flow.policies.title")}</span><ChevronDown size={15} aria-hidden="true" /></summary>
    <div className={styles.policyBody}>
      <label className={styles.policyDate}>
        <span>{t("flow.policies.checkDate")}</span>
        <input type="date" value={date} onChange={(e) => setLookupDate(e.target.value)} />
      </label>
      <ul className={styles.policyList}>
        {register.map(([number, policy]) => {
          const current = date ? policy.effective_from <= date && date <= policy.effective_to : policy.status === "active";
          const status = date ? (current ? "inForce" : "outsideTerm") : (current ? "active" : "lapsed");
          const used = number === selected;
          const action = t(used ? "flow.policies.inDraft" : copyOnly ? "flow.policies.copy" : "flow.policies.use");
          return <li key={number}>
            <header><code>{number}</code><span data-current={current}>{t(`flow.policies.${status}`)}</span></header>
            <p><time dateTime={policy.effective_from}>{formatDate.format(new Date(policy.effective_from))}</time>
              {" – "}<time dateTime={policy.effective_to}>{formatDate.format(new Date(policy.effective_to))}</time></p>
            <p>{t("flow.policies.deductibles")} · {policy.coverages.map((c) => {
              const label = c.code === "AUTO-COMP" ? t("flow.policies.comprehensive") :
                c.code === "AUTO-COLL" ? t("flow.policies.collision") : c.code;
              return `${label} ${money(c.deductible, lang)}`;
            }).join(" · ")}</p>
            <button type="button" className={styles.policyAction} disabled={used} aria-label={`${action} ${number}`}
              onClick={() => void applyNumber(number)}>
              {used && <Check size={12} aria-hidden="true" />}{action}
            </button>
          </li>;
        })}
      </ul>
      <p className={styles.policyStatus} role="status">{notice && t(`flow.policies.${notice.key}`, { number: notice.number })}</p>
    </div>
  </details>;
}
