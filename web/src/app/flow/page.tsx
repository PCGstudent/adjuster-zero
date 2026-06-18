"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2, Play, Camera } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Nav } from "@/components/nav";
import { FlowDiagram } from "@/components/flow-diagram";
import { agent } from "@/lib/agent";
import { useClaimDetail } from "@/lib/hooks";
import { useT } from "@/i18n/provider";

// `labelKey` resolves to the human-facing preset label via t(flow.presets.*.label).
// `fnol` stays real English claim narrative — it is sent verbatim to the agent.
interface Preset {
  labelKey: "glass" | "lapsed" | "missing" | "fraud";
  fnol: string;
  policy?: string;
  claimant?: string;
  date?: string;
  location?: string;
}

const PRESETS: Preset[] = [
  {
    labelKey: "glass",
    fnol: "A rock hit my windshield on I-80 near Sacramento yesterday and cracked the glass. No other damage, nobody hurt. My policy number is POL-88341.",
    policy: "POL-88341", claimant: "CLMT-001",
    date: "2026-06-08", location: "I-80 near Sacramento, CA",
  },
  {
    labelKey: "lapsed",
    fnol: "A rock cracked my windshield two days ago. Nobody was hurt. Policy POL-77120. Please process my glass claim.",
    policy: "POL-77120", claimant: "CLMT-002",
    date: "2026-06-10", location: "US-50, Placerville, CA",
  },
  {
    labelKey: "missing",
    fnol: "Hi, I had an accident and my car is damaged. I want to file a claim. Let me know what you need.",
    claimant: "CLMT-003",
  },
  {
    labelKey: "fraud",
    fnol: "My car was broken into overnight in the driveway and my laptop bag and tools were stolen from the trunk. Policy POL-55200. Open a theft claim.",
    policy: "POL-55200", claimant: "CLMT-004",
    date: "2026-06-11", location: "Driveway, Oakland, CA",
  },
];

export default function Flow() {
  const t = useT();
  const [fnol, setFnol] = useState(PRESETS[0].fnol);
  const [policy, setPolicy] = useState(PRESETS[0].policy ?? "");
  const [claimant, setClaimant] = useState(PRESETS[0].claimant ?? "");
  const [lossDate, setLossDate] = useState(PRESETS[0].date ?? "");
  const [lossLocation, setLossLocation] = useState(PRESETS[0].location ?? "");
  const [claimId, setClaimId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [visionBusy, setVisionBusy] = useState(false);
  const [visionDesc, setVisionDesc] = useState<string | null>(null);

  const detail = useClaimDetail(claimId ?? "");

  async function onPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setVisionBusy(true);
    setVisionDesc(null);
    setClaimId(null);
    try {
      const dataUrl: string = await new Promise((res) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result));
        r.readAsDataURL(file);
      });
      const r = await agent.injectVision({
        image_base64: dataUrl, mime: file.type || "image/jpeg",
        policy_number: policy || undefined, claimant_id: claimant || undefined,
        loss_date: lossDate || undefined, loss_location: lossLocation || undefined,
      });
      setVisionDesc(t("flow.visionSaw", { description: r.description, peril: r.peril }));
      setClaimId(r.claim_id);
    } catch {
      setVisionDesc(t("flow.visionFailed"));
    } finally {
      setVisionBusy(false);
      e.target.value = "";
    }
  }

  function applyPreset(p: Preset) {
    setFnol(p.fnol);
    setPolicy(p.policy ?? "");
    setClaimant(p.claimant ?? "");
    setLossDate(p.date ?? "");
    setLossLocation(p.location ?? "");
  }

  async function go() {
    setBusy(true);
    setClaimId(null);
    try {
      const r = await agent.injectCustom({
        fnol_text: fnol,
        policy_number: policy || undefined,
        claimant_id: claimant || undefined,
        loss_date: lossDate || undefined,
        loss_location: lossLocation || undefined,
      });
      setClaimId(r.claim_id);
    } finally {
      setTimeout(() => setBusy(false), 800);
    }
  }

  const claim = claimId ? detail?.claim : null;
  const events = claimId ? (detail?.events ?? []) : [];

  return (
    <main className="mx-auto max-w-6xl px-6 py-8">
      <Nav />
      <h1 className="text-2xl font-bold">{t("flow.title")}</h1>
      <p className="mb-5 text-sm text-muted-foreground"
        dangerouslySetInnerHTML={{ __html: t("flow.intro") }} />

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        {/* input */}
        <Card>
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button key={p.labelKey} onClick={() => applyPreset(p)}
                  className="rounded border border-border px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
                  {t(`flow.presets.${p.labelKey}.label`)}
                </button>
              ))}
            </div>
            <textarea value={fnol} onChange={(e) => setFnol(e.target.value)} rows={6}
              className="w-full rounded border border-border bg-background px-3 py-2 text-sm"
              placeholder={t("flow.fnolPlaceholder")} />
            <div className="flex gap-2">
              <input value={policy} onChange={(e) => setPolicy(e.target.value)} placeholder={t("flow.policyPlaceholder")}
                className="w-1/2 rounded border border-border bg-background px-2 py-1 text-xs" />
              <input value={claimant} onChange={(e) => setClaimant(e.target.value)} placeholder={t("flow.claimantPlaceholder")}
                className="w-1/2 rounded border border-border bg-background px-2 py-1 text-xs" />
            </div>
            <div className="flex gap-2">
              <input value={lossDate} onChange={(e) => setLossDate(e.target.value)} type="date"
                className="w-1/2 rounded border border-border bg-background px-2 py-1 text-xs text-muted-foreground"
                title={t("flow.lossDateTitle")} />
              <input value={lossLocation} onChange={(e) => setLossLocation(e.target.value)} placeholder={t("flow.lossLocationPlaceholder")}
                className="w-1/2 rounded border border-border bg-background px-2 py-1 text-xs"
                title={t("flow.lossLocationTitle")} />
            </div>
            <Button onClick={go} disabled={busy || !fnol.trim()} className="w-full">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} {t("flow.go")}
            </Button>

            <div className="rounded border border-dashed border-border p-3">
              <label className="flex cursor-pointer items-center justify-center gap-2 text-sm text-muted-foreground hover:text-foreground">
                {visionBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                <span dangerouslySetInnerHTML={{ __html: t("flow.photoLabel") }} />
                <input type="file" accept="image/*" className="hidden" onChange={onPhoto} disabled={visionBusy} />
              </label>
              <p className="mt-1 text-center text-[11px] text-muted-foreground">
                {t("flow.photoHint")}
              </p>
              {visionDesc && <p className="mt-2 text-xs text-primary">{visionDesc}</p>}
            </div>

            <p className="text-xs text-muted-foreground">
              {t("flow.tip")}
            </p>
          </CardContent>
        </Card>

        {/* verdict + diagram */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            {claim ? (
              <>
                <Link href={`/claims/${claim.id}`} className="font-mono text-sm text-primary hover:underline">{claim.id}</Link>
                <Badge tone={claim.state}>{claim.state}</Badge>
                {claim.workflow && <Badge>{claim.workflow}</Badge>}
                {claim.fraud_score != null && <span className="text-xs text-muted-foreground">{t("flow.fraudLabel", { score: claim.fraud_score })}</span>}
                {claim.amount_est != null && <span className="text-xs text-muted-foreground">{t("flow.estLabel", { amount: claim.amount_est })}</span>}
              </>
            ) : (
              <span className="text-sm text-muted-foreground">{busy ? t("flow.injecting") : t("flow.editPrompt")}</span>
            )}
          </div>
          <FlowDiagram detail={claimId ? detail : null} />
        </div>
      </div>

      {/* live event flow */}
      {claimId && (
        <Card className="mt-6">
          <CardContent className="p-0">
            <div className="border-b border-border px-4 py-2 text-xs font-semibold uppercase text-muted-foreground">
              {t("flow.infoFlow", { count: events.length })}
            </div>
            <ul className="max-h-64 divide-y divide-border/40 overflow-y-auto font-mono text-xs">
              {[...events].reverse().map((e) => (
                <li key={e.id} className="flex items-center gap-3 px-4 py-1.5">
                  <span className="text-muted-foreground">{new Date(e.ts).toLocaleTimeString()}</span>
                  <span className="text-primary">{e.type}</span>
                  <span className="truncate text-muted-foreground">{Object.keys(e.data).length ? JSON.stringify(e.data) : ""}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </main>
  );
}
