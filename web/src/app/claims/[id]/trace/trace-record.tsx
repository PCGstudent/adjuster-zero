"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Nav } from "@/components/nav";
import { RunEvidence } from "@/components/flow/run-evidence";
import type { InspectedStage } from "@/components/flow/stage-inspector";
import { useT } from "@/i18n";
import { useLiveClaim } from "@/lib/hooks";

export function TraceRecord({ id, initialStage }: { id: string; initialStage?: InspectedStage }) {
  const t = useT();
  const { detail, disconnected } = useLiveClaim(id);
  return <main className="mx-auto max-w-6xl px-4 py-6 sm:px-7">
    <Nav claimId={id} />
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h1 className="font-mono text-lg font-semibold tracking-tight">{id}</h1>
      <Link href={`/claims/${encodeURIComponent(id)}`} className="inline-flex items-center gap-2 text-sm text-primary">
        <ArrowLeft size={14} />{t("evidence.fullClaim")}
      </Link>
    </div>
    <RunEvidence detail={detail} claimId={id} showRecordLink={false} initialStage={initialStage}
      loadError={disconnected ? t("flow.interrupted") : null} />
  </main>;
}
