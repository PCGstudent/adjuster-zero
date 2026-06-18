"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft, ChevronRight, Loader2, Play, Pause, RotateCcw, Send, Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { agent } from "@/lib/agent";
import type { Journey, JourneyStep, Scenario } from "@/lib/types";
import { useT } from "@/i18n/provider";
import type { TFunc } from "@/i18n/types";

const TERMINAL = ["CLOSED", "DENIED", "ESCALATED", "REVIEW_PENDING", "INFO_PENDING", "SETTLEMENT"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Actor pill colours (not copy); labels come from the replay.actor namespace.
const ACTOR_CLS: Record<string, string> = {
  orchestrator: "bg-sky-500/15 text-sky-300 border-sky-500/40",
  llm: "bg-violet-500/15 text-violet-300 border-violet-500/40",
  tool: "bg-amber-500/15 text-amber-300 border-amber-500/40",
  human: "bg-pink-500/15 text-pink-300 border-pink-500/40",
};
const KNOWN_ACTORS = ["orchestrator", "llm", "tool", "human"] as const;

function actorMeta(t: TFunc, actor: string): { label: string; cls: string } {
  const known = KNOWN_ACTORS.find((a) => a === actor);
  return {
    label: known ? t(`replay.actor.${known}`) : actor,
    cls: ACTOR_CLS[actor] ?? "bg-muted text-foreground border-border",
  };
}

// Runs a scenario end-to-end (inject → poll to terminal → fetch the journey) and
// exposes the resulting journey. Shared by the full replay and the Academy launchers.
export function useJourney() {
  const [journey, setJourney] = useState<Journey | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const run = useCallback(async (key: string) => {
    setBusyKey(key);
    setLoading(true);
    setJourney(null);
    try {
      const { claim_id } = await agent.inject(key);
      for (let i = 0; i < 45; i++) {
        await sleep(700);
        const d = await agent.claim(claim_id).catch(() => null);
        if (d && TERMINAL.includes(d.claim.state)) break;
      }
      setJourney(await agent.journey(claim_id));
    } catch {
      // leave journey null; the caller's empty state explains the agent must be reachable
    } finally {
      setLoading(false);
      setBusyKey(null);
    }
  }, []);

  return { journey, loading, busyKey, run };
}

function ValueView({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === "")
    return <span className="text-xs text-muted-foreground">—</span>;
  if (typeof value === "string")
    return <p className="whitespace-pre-wrap text-sm leading-relaxed">{value}</p>;
  if (typeof value === "number" || typeof value === "boolean")
    return <p className="font-mono text-sm">{String(value)}</p>;
  return (
    <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground/90">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

function PhaseRail({ phases, current }: { phases: Journey["phases"]; current: string }) {
  const order = phases.map((p) => p.key);
  const curIdx = order.indexOf(current);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {phases.map((p, i) => {
        const isCur = p.key === current;
        const done = p.active && i < curIdx;
        const tone = !p.active
          ? "border-border/40 text-muted-foreground/40"
          : isCur
            ? "border-primary bg-primary/20 text-foreground"
            : done
              ? "border-primary/50 bg-primary/5 text-foreground/70"
              : "border-border text-muted-foreground";
        return (
          <div key={p.key} className="flex items-center gap-1.5">
            <span className={`rounded-full border px-2.5 py-1 text-xs font-medium ${tone} ${isCur ? "shadow-[0_0_0_3px_hsl(var(--primary)/0.15)]" : ""}`}>
              {p.label}
            </span>
            {i < phases.length - 1 && <span className="text-muted-foreground/40">→</span>}
          </div>
        );
      })}
    </div>
  );
}

// Presentational stepper for one journey. Manages its own step/play state and resets
// when the journey changes. Keyboard nav is opt-in (off by default) so multiple
// viewers on one page (the Academy launchers) don't all respond to the arrow keys.
export function JourneyViewer({
  journey,
  loading,
  keyboard = false,
}: {
  journey: Journey | null;
  loading: boolean;
  keyboard?: boolean;
}) {
  const t = useT();
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);

  const steps = journey?.steps ?? [];
  const cur: JourneyStep | null = steps[step] ?? null;
  const atEnd = step >= steps.length - 1;

  const next = useCallback(() => setStep((s) => Math.min(s + 1, steps.length - 1)), [steps.length]);
  const prev = useCallback(() => setStep((s) => Math.max(s - 1, 0)), []);

  useEffect(() => {
    setStep(0);
    setPlaying(false);
  }, [journey]);

  const playRef = useRef(playing);
  playRef.current = playing;
  useEffect(() => {
    if (!playing) return;
    if (atEnd) { setPlaying(false); return; }
    const timer = setTimeout(() => { if (playRef.current) next(); }, 2400);
    return () => clearTimeout(timer);
  }, [playing, step, atEnd, next]);

  useEffect(() => {
    if (!keyboard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") prev();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keyboard, next, prev]);

  if (loading && !journey) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-border bg-card/40 px-4 py-6 text-sm text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" /> {t("replay.running")}
      </div>
    );
  }
  if (!journey || !cur) return null;

  const actor = actorMeta(t, cur.actor);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <PhaseRail phases={journey.phases} current={cur.phase} />
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${((step + 1) / steps.length) * 100}%` }} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono text-muted-foreground">
                {t("replay.stepCounter", { n: step + 1, total: steps.length })}
              </span>
              <span className={`rounded border px-2 py-0.5 text-xs font-medium ${actor.cls}`}>{actor.label}</span>
              <h2 className="text-lg font-semibold">{cur.title}</h2>
            </div>
            {cur.subtitle && <span className="font-mono text-xs text-muted-foreground">{cur.subtitle}</span>}
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-border bg-background/60 p-3">
              <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t("replay.inputPrefix")} · {cur.input.label}
              </div>
              <ValueView value={cur.input.value} />
            </div>
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
              <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-primary/80">
                {t("replay.outputPrefix")} · {cur.output.label}
              </div>
              <ValueView value={cur.output.value} />
            </div>
          </div>

          {cur.prompt && (cur.prompt.system || cur.prompt.user) && (
            <div className="rounded-lg border border-violet-500/40 bg-violet-500/5 p-3">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-violet-300">
                <Send className="h-3.5 w-3.5" /> {t("replay.promptSent")}
              </div>
              {cur.prompt.system && (
                <div className="mb-2">
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("replay.systemInstruction")}</div>
                  <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words rounded bg-background/70 p-2 font-mono text-xs leading-relaxed text-foreground/90">{cur.prompt.system}</pre>
                </div>
              )}
              {cur.prompt.user && (
                <div>
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t("replay.userMessage")}</div>
                  <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words rounded bg-background/70 p-2 font-mono text-xs leading-relaxed text-foreground/90">{cur.prompt.user}</pre>
                </div>
              )}
            </div>
          )}

          <div className="rounded-lg border border-border bg-card/40 p-3">
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("replay.whatHappened")}
            </div>
            <p className="text-sm leading-relaxed">{cur.explanation}</p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={prev} disabled={step === 0}>
                <ChevronLeft className="h-4 w-4" /> {t("replay.prev")}
              </Button>
              <Button size="sm" onClick={next} disabled={atEnd}>
                {t("replay.next")} <ChevronRight className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="sm" onClick={() => setPlaying((p) => !p)} disabled={atEnd}>
                {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {playing ? t("replay.pause") : t("replay.autoplay")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => { setStep(0); setPlaying(false); }}>
                <RotateCcw className="h-4 w-4" /> {t("replay.restart")}
              </Button>
            </div>
            {keyboard && <span className="text-xs text-muted-foreground">{t("replay.navHint")}</span>}
          </div>
        </CardContent>
      </Card>

      {atEnd && (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <span className="font-semibold">{t("replay.outcome")}</span>
            <Badge tone={journey.final.state ?? ""}>{journey.final.state}</Badge>
            {journey.final.workflow && <Badge>{journey.final.workflow}</Badge>}
            {journey.final.rule_id && (
              <span className="text-muted-foreground">{t("replay.ruleLabel", { rule: journey.final.rule_id })}</span>
            )}
            {journey.final.fraud_score != null && (
              <span className="text-muted-foreground">{t("replay.fraudLabel", { score: journey.final.fraud_score })}</span>
            )}
            <Link href={`/claims/${journey.claim_id}`} className="ml-auto font-mono text-xs text-primary hover:underline">
              {t("replay.openFullClaim")}
            </Link>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// Full self-contained replay: scenario picker + viewer. Used by /walkthrough.
export function JourneyReplay() {
  const t = useT();
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const { journey, loading, busyKey, run } = useJourney();

  useEffect(() => {
    agent.scenarios().then(setScenarios).catch(() => {});
  }, []);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("replay.pickerLabel")}
          </div>
          <div className="flex flex-wrap gap-2">
            {scenarios.map((s) => (
              <Button key={s.key} variant="outline" size="sm" disabled={loading} onClick={() => run(s.key)}>
                {busyKey === s.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                {s.title}
                {s.expected_route && <span className="ml-1 text-xs text-muted-foreground">→ {s.expected_route}</span>}
              </Button>
            ))}
            {scenarios.length === 0 && (
              <p className="text-sm text-muted-foreground">{t("replay.agentUnreachable", { base: agent.base })}</p>
            )}
          </div>
        </CardContent>
      </Card>

      {!loading && !journey && (
        <div className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
          <Sparkles className="mx-auto mb-2 h-6 w-6 opacity-60" />
          {t("replay.emptyTip")}
        </div>
      )}

      <JourneyViewer journey={journey} loading={loading} keyboard />
    </div>
  );
}
