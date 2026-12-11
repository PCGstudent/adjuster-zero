"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import { CheckpointForm } from "@/components/claim-actions";
import { Nav } from "@/components/nav";
import { useApprovals } from "@/lib/hooks";
import { useT } from "@/i18n/provider";
import { agent } from "@/lib/agent";
import { paymentCause, readPaymentHold, type CauseAssessment } from "@/lib/cause-verification";
import type { Approval } from "@/lib/types";

function InboxReview({ item, refresh, disconnected }: { item: Approval; refresh: () => void; disconnected: boolean }) {
  const t = useT();
  const [verification, setVerification] = useState<{ cause: CauseAssessment | null; paid: number | null; allowed?: Approval["allowed_resolutions"] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [stale, setStale] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { claim_id: claimId, id, status, payment_hold: itemHold, allowed_resolutions: permitted } = item;
  const legacy = item.requested_action.type === "pay" && (!Array.isArray(permitted) || itemHold === undefined);
  const flaggedReference = item.evidence_refs?.includes("NARRATIVE_IMPLAUSIBLE") ?? false;
  // Services predating allowed_resolutions expose the model finding only on the claim.
  useEffect(() => {
    if (!legacy) return;
    let active = true;
    agent.claim(claimId, { id, claim_id: claimId, status, payment_hold: itemHold, allowed_resolutions: permitted }).then((detail) => {
      if (!active) return;
      const last = detail.events.findLast((e) => e.type === "approval.requested" || e.type === "approval.resolved");
      if (detail.claim.state !== "REVIEW_PENDING" || (last && (last.type !== "approval.requested" || last.data.approval_id !== id))) {
        setStale(true);
        refresh();
        return;
      }
      if (detail.approval_check_failed) {
        setVerification(null);
        setFailed(true);
        return;
      }
      setVerification({ cause: paymentCause(detail, flaggedReference ? ["NARRATIVE_IMPLAUSIBLE"] : undefined), paid: detail.claim.paid,
        allowed: detail.allowed_resolutions });
      setFailed(false);
    }).catch(() => { if (active) { setFailed(true); setVerification(null); } });
    return () => { active = false; };
  }, [legacy, claimId, id, status, itemHold, permitted, flaggedReference, attempt, refresh]);
  if (legacy && stale) return <p className="py-3 text-sm text-muted-foreground" role="status">{t("claim.reviewClosed")}</p>;
  return <>
    <CheckpointForm claimId={item.claim_id} action={item.requested_action} approvalId={item.id} onResolved={refresh}
      allowedResolutions={disconnected ? [] : legacy ? verification?.allowed : item.allowed_resolutions} cause={legacy ? verification?.cause : readPaymentHold(item.payment_hold)} paid={legacy ? verification?.paid : undefined}
      checkingEvidence={disconnected ? "error" : legacy && !verification ? (failed ? "error" : "pending") : undefined} />
    {legacy && failed && <button type="button" className="mb-3 text-xs text-primary hover:underline"
      onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>{t("claim.retryVerification")}</button>}
  </>;
}

export default function Inbox() {
  const t = useT();
  const { approvals, disconnected, refresh } = useApprovals();
  return (
    <main className="mx-auto max-w-5xl px-4 py-6 sm:px-7">
      <Nav />
      <h1 className="mb-1 text-3xl font-semibold tracking-tight">{t("inbox.title")}</h1>
      <p className="mb-6 text-sm text-muted-foreground">{t("inbox.pending", { n: approvals.length })}</p>
      {disconnected && <p role="status" className="mb-4 text-sm text-amber-300">{t("claim.verificationError")} <button type="button" className="underline" onClick={refresh}>{t("claim.retryVerification")}</button></p>}
      <div className="grid gap-3">
        {approvals.map(a => <article key={a.id} className="rounded-xl border border-border bg-card px-4 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link href={`/claims/${a.claim_id}`} className="flex items-center gap-1 font-mono text-sm text-primary hover:underline">
              {a.claim_id}<ArrowUpRight size={14} />
            </Link>
            <span className="text-xs text-muted-foreground">{t("inbox.meta", { confidence: a.confidence ?? "—", tier: a.risk_tier })}</span>
          </div>
          <InboxReview item={a} refresh={refresh} disconnected={disconnected} />
        </article>)}
        {!disconnected && approvals.length === 0 && <p className="text-sm text-muted-foreground">{t("inbox.empty")}</p>}
      </div>
    </main>
  );
}
