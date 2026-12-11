import type { InspectedStage } from "@/components/flow/stage-inspector";

const stages: InspectedStage[] = [
  "intake", "extract", "classify", "investigate", "coverage", "investigation", "manager", "route", "outcome",
];

export function parseTraceStage(value?: string | null): InspectedStage | undefined {
  return stages.find((stage) => stage === value);
}
