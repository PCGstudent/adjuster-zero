import type { Lang } from "@/i18n/types";

type LocalText = Record<Lang, string>;
export interface ExpectedOutcome {
  workflows: string[]; rules: string[]; states: string[]; paid: number | null;
  required_fields: string[]; phase: string; proposal?: string;
}
export interface CaseAnswer { value: string; label: LocalText }
export interface EvaluationCase {
  id: string; title: LocalText; description: LocalText; report: string; claimant_id: string | null;
  group: string; expected: ExpectedOutcome; follow_up?: { field: string; choices: CaseAnswer[] } | null;
}
export interface CaseCatalog { version: string; cases: EvaluationCase[] }
export type ResultStatus = "pass" | "fail" | "pending" | "unavailable" | "not_applicable";
export type ReviewVerdict = "agree" | "disagree" | "needs_changes";
export interface EvaluationFinding {
  id: string; status: ResultStatus; summary: string; evidence_refs: string[];
  metrics?: { k: number; expected: string[]; found: string[]; recall: number | null };
}
export interface CaseEvaluation {
  claim_id: string; snapshot_id: string; rubric_version: string; readiness: "ready" | "pending";
  case: { id: string; title: LocalText; expected: ExpectedOutcome } | null;
  observed: { workflow: string | null; rule_id: string | null; state: string; paid: number | null };
  overall: ResultStatus;
  checks: (EvaluationFinding & { group: "outcome" | "safety" | "trajectory"; hard: boolean })[];
  judge: {
    status: "not_run" | "completed" | "unavailable" | "pending"; model: string | null; provider: string | null;
    rubric_version: string; reason?: string | null; dimensions: EvaluationFinding[];
    audit: { system_prompt: string | null; prompt: string | null; raw_response: string | null; model_version: string | null;
      tokens_in: number | null; tokens_out: number | null; latency_ms: number | null } | null;
  };
  reviews: { snapshot_id: string; verdict: ReviewVerdict; reason: string; reviewer: string; ts: string }[];
  prior_assessments?: { snapshot_id: string; rubric_version: string; ts: string; kind: string; verdict?: ReviewVerdict | null; reason?: string | null }[];
  references?: Record<string, { kind: string; label: string }>;
}
export interface BenchmarkReport {
  status: "not_run" | "running" | "completed"; suite_version?: string; completed_at?: string | null; mode?: string;
  planned?: number; trials?: number; passed?: number; failed?: number; unavailable?: number;
  rows?: { case_id: string; claim_id: string | null; trial: number; status: ResultStatus; workflow: string | null;
    rule_id: string | null; elapsed_s: number; failed_checks: string[]; archived?: boolean; phase?: string; answer_index?: number | null;
    judge_flags?: string[]; judge_abstentions?: string[] }[];
  comparisons?: { id: string; status: string; case_ids: string[]; detail: string }[];
  calibration?: { status: string; examples: number; matched: number; details: string; labels_source?: string;
    true_positive?: number; true_negative?: number; false_positive?: number; false_negative?: number; abstentions?: number;
    rows?: { case_id: string; dimension: string; expected: string; observed: string; example: string; reason?: string }[] } | null;
  semantic_quality?: { completed: number; flagged: number; with_abstention: number; unavailable: number };
  rubric_comparison?: { trials: number; before: string[]; after: string[]; abstained_dimensions_before: number; abstained_dimensions_after: number };
  mutations?: { id: string; title: LocalText; case_id: string; check_ids: string[]; detected: boolean; change: LocalText; status?: string }[];
  reliability?: { eligible: number; succeeded: number; groups: { case_id: string; passed: number; attempts: number }[] };
}
