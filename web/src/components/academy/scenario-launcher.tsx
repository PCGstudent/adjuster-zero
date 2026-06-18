"use client";

import { Loader2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WORKFLOWS } from "@/lib/academy-content";
import { useJourney, JourneyViewer } from "@/components/journey-replay";
import { agent } from "@/lib/agent";
import { useT } from "@/i18n/provider";

// One shared launcher row for the workflows chapter: a button per workflow that
// injects its scenario and replays the real journey to the terminal outcome, in a
// single full-width viewer below the buttons.
export function WorkflowLaunchers() {
  const t = useT();
  const { journey, loading, busyKey, run } = useJourney();
  return (
    <div className="mt-6 space-y-3 rounded-lg border border-border bg-card/30 p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t("academy.workflows.launchTitle")}
      </div>
      <div className="flex flex-wrap gap-2">
        {WORKFLOWS.map((w) => (
          <Button key={w.id} variant="outline" size="sm" disabled={loading} onClick={() => run(w.scenarioKey)}>
            {busyKey === w.scenarioKey ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            <span className="font-mono">{w.id}</span>
            <span className="ml-1">{t(`academy.workflows.${w.id}.name`)}</span>
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t("academy.workflows.launchHint")}</p>
      <JourneyViewer journey={journey} loading={loading} />
    </div>
  );
}
