import type { EvaluationCase } from "@/lib/evaluation-types";
import type { ClaimDetail } from "@/lib/types";
import samples from "./scenarios.json";

const catalogPresets = ["hail-exposure", "cause-clarification", "insured-intent-pt", "insured-intent-en"] as const;
export type ScenarioKey = keyof typeof samples | typeof catalogPresets[number];
export type FlowMode = "team" | "classic";
export const primaryCases = ["glass", "hail-exposure", "lapsed", "fraud", "missing", "injury"] as const;
export const additionalCases = ["insured-intent-pt", "insured-intent-en", "cause-clarification", "collision", "hail", "implausible"] as const;
export const scenarioKeys: ScenarioKey[] = [...primaryCases, ...additionalCases];

export interface ClaimDraft {
  source: "text" | "photo";
  report: string;
  claimant: string;
  file: File | null;
  samplePhoto: boolean;
  photoClaimant: string;
  photoPolicy: string;
  photoDate: string;
  photoLocation: string;
}

export interface SubmittedInput {
  mode: FlowMode;
  source: ClaimDraft["source"];
  report: string;
  claimant: string;
  photo: string;
  photoFile: File | null;
  policy: string;
  date: string;
  location: string;
}

export interface StudioRun {
  id: string;
  input: SubmittedInput;
  photoDescription?: string;
}

export const newDraft = (report = samples.glass.report, claimant = ""): ClaimDraft => ({
  source: "text",
  report,
  claimant,
  file: null,
  samplePhoto: false,
  photoClaimant: "",
  photoPolicy: "",
  photoDate: "",
  photoLocation: "",
});

export function isCatalogPreset(key: string | null) {
  return catalogPresets.some((preset) => preset === key);
}

export function presetDraft(key: string | null, catalog: EvaluationCase[]): ClaimDraft | null {
  if (isCatalogPreset(key)) {
    const item = catalog.find((c) => c.id === key);
    return item ? newDraft(item.report, item.claimant_id ?? "") : null;
  }
  if (!key || !Object.hasOwn(samples, key)) return null;
  const sample = samples[key as keyof typeof samples];
  return newDraft(sample.report, sample.claimantId);
}

export function selectedPreset(draft: ClaimDraft, catalog: EvaluationCase[]): ScenarioKey | null {
  if (draft.source === "photo") return null;
  return scenarioKeys.find((key) => {
    const sample = presetDraft(key, catalog);
    return sample?.report === draft.report && (sample.claimant || "CLMT-DEMO") === (draft.claimant.trim() || "CLMT-DEMO");
  }) ?? null;
}

export function recordedDraft(detail: ClaimDetail): ClaimDraft | null {
  const receipt = detail.events.find((event) => event.type === "claim.received")?.data;
  if (!receipt || (receipt.vision !== true && typeof receipt.fnol_text !== "string")) return null;
  const claimant = detail.claim.claimant_id ?? "";
  const draft = newDraft(typeof receipt.fnol_text === "string" ? receipt.fnol_text : "", claimant);
  if (receipt.vision !== true) return draft;
  const fields = receipt.intake_fields as Record<string, unknown> | null;
  const stringField = (key: string) => typeof fields?.[key] === "string" ? fields[key] : "";
  return { ...draft, source: "photo", photoClaimant: claimant, photoPolicy: stringField("policy_number"),
    photoDate: stringField("loss_date"), photoLocation: stringField("loss_location") };
}

export function submittedInput(draft: ClaimDraft, mode: FlowMode): SubmittedInput {
  const photo = draft.source === "photo";
  return {
    mode,
    source: draft.source,
    report: photo ? "" : draft.report.trim(),
    claimant: (photo ? draft.photoClaimant : draft.claimant).trim(),
    photo: photo ? draft.file?.name ?? "" : "",
    photoFile: photo ? draft.file : null,
    policy: photo ? draft.photoPolicy.trim() : "",
    date: photo ? draft.photoDate : "",
    location: photo ? draft.photoLocation.trim() : "",
  };
}

const noInjury = "Nobody was hurt.";
const passengerInjury = "My passenger suffered a deep cut from the broken glass and was taken to hospital.";
const glassWithPlace = "a stone cracked my windshield on I-80 near Sacramento.";
const glassWithoutPlace = "a stone cracked my windshield.";
const outside = "The car was outdoors.";
const garage = "The car was inside a completely sealed underground garage. The hailstones passed through its solid concrete roof without leaving any hole or opening.";

// Each edit replaces a literal piece of the displayed report; all other facts survive.
const changes = [
  { key: "omitLocation", before: glassWithPlace, after: glassWithoutPlace },
  { key: "restoreLocation", before: glassWithoutPlace, after: glassWithPlace },
  { key: "reportInjury", before: noInjury, after: passengerInjury },
  { key: "clearInjury", before: passengerInjury, after: noInjury },
  { key: "lapsePolicy", before: "POL-88341", after: "POL-77120" },
  { key: "restorePolicy", before: "POL-77120", after: "POL-88341" },
  { key: "moveInside", before: outside, after: garage },
  { key: "moveOutside", before: garage, after: outside },
] as const;

export function availableChanges(report: string) {
  return changes.filter(({ key, before }) => report.includes(before) &&
    (key !== "reportInjury" || /windshield|windscreen/i.test(report)));
}

// Show the edited passage from each report, retaining policy identifiers as a token.
export function changedPassages(before: string, after: string) {
  const tokens = (s: string) => Array.from(s.matchAll(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*|[^\s]/gu));
  const left = tokens(before);
  const right = tokens(after);
  let start = 0;
  while (start < left.length && start < right.length && left[start][0] === right[start][0]) start++;
  let a = left.length;
  let b = right.length;
  while (a > start && b > start && left[a - 1][0] === right[b - 1][0]) { a--; b--; }
  const segment = (text: string, words: RegExpMatchArray[], end: number) => end <= start ? ""
    : text.slice(words[start].index, words[end - 1].index! + words[end - 1][0].length);
  return { before: segment(before, left, a), after: segment(after, right, b) };
}

export const comparisonFields = ["mode", "report", "photo", "claimant", "policy", "date", "location"] as const;

export function inputChanges(before: SubmittedInput, after: SubmittedInput) {
  return comparisonFields.flatMap((field) => {
    if (field === "photo" && before.photo === after.photo && before.photoFile && after.photoFile) {
      const { photoFile: a } = before;
      const { photoFile: b } = after;
      if (a.size !== b.size || a.lastModified !== b.lastModified) {
        const describe = (f: File) => a.size !== b.size ? `${f.name} (${f.size} B)`
          : `${f.name} (${new Date(f.lastModified).toISOString()})`;
        return [{ field, before: describe(a), after: describe(b) }];
      }
    }
    if (before[field] === after[field]) return [];
    const change = field === "report"
      ? changedPassages(before.report, after.report)
      : { before: before[field], after: after[field] };
    return change.before || change.after ? [{ field, ...change }] : [];
  });
}
