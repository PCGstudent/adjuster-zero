import type { Approval, Claim, ClaimDetail, GlobalEvent, Journey, Scenario } from "./types";
import type { BenchmarkReport, CaseCatalog, CaseEvaluation, ReviewVerdict } from "./evaluation-types";

const BASE = process.env.NEXT_PUBLIC_AGENT_URL ?? "http://localhost:8080";

export class ClaimRequestError extends Error {
  constructor(message: string, readonly claimId: string) { super(message); }
}
export class ApiResponseError extends Error {
  constructor(path: string, readonly status: number) { super(`${path} → ${status}`); }
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { cache: "no-store", signal: signal ?? AbortSignal.timeout(12000) });
  if (!res.ok) throw new ApiResponseError(path, res.status);
  return res.json() as Promise<T>;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const claimId = res.headers.get("X-Claim-ID");
    const message = `${path} → ${res.status}`;
    if (claimId) throw new ClaimRequestError(message, claimId);
    throw new ApiResponseError(path, res.status);
  }
  return res.json() as Promise<T>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isClaimDetail(value: unknown, id: string): value is ClaimDetail {
  if (!isRecord(value) || !isRecord(value.claim)) return false;
  const { claim, events, decisions, tool_calls } = value;
  if (claim.id !== id || typeof claim.state !== "string") return false;
  const textFields = ["workflow", "rule_id", "reason_code", "line", "peril", "claimant_id", "policy_id"];
  const numberFields = ["severity", "fraud_score", "confidence", "completeness", "amount_est", "reserve", "paid"];
  if (!textFields.every((key) => claim[key] == null || typeof claim[key] === "string")) return false;
  if (!numberFields.every((key) => claim[key] == null || Number.isFinite(claim[key]))) return false;

  // A partial history is retried by the poller. Empty arrays are valid for a
  // newly created case. In-memory history can omit database-generated row IDs.
  return Array.isArray(events) && events.every((e) => isRecord(e) &&
      typeof e.ts === "string" && typeof e.type === "string" && isRecord(e.data)) &&
    Array.isArray(decisions) && decisions.every((d) => isRecord(d) &&
      typeof d.ts === "string" && typeof d.decision_type === "string" &&
      (d.model == null || typeof d.model === "string") && (d.output == null || isRecord(d.output))) &&
    Array.isArray(tool_calls) && tool_calls.every((call) => isRecord(call) &&
      typeof call.ts === "string" && typeof call.tool === "string" && typeof call.status === "string" &&
      (call.args == null || isRecord(call.args)) && (call.result == null || isRecord(call.result)));
}

const resolutions = new Set(["approve", "modify", "reject"]);
function hasPaymentControls(value: Pick<Approval, "payment_hold" | "allowed_resolutions">) {
  return Array.isArray(value.allowed_resolutions) && value.allowed_resolutions.every((item) => resolutions.has(item)) &&
    (value.payment_hold === null || isRecord(value.payment_hold));
}

type ApprovalAuthority = Pick<Approval, "id" | "claim_id" | "status" | "payment_hold" | "allowed_resolutions">;
async function getClaim(id: string, knownApproval?: ApprovalAuthority): Promise<ClaimDetail> {
  const value = await get<unknown>(`/api/claims/${encodeURIComponent(id)}`);
  if (!isClaimDetail(value, id)) throw new Error("Invalid claim detail response");
  if (value.claim.state !== "REVIEW_PENDING" || hasPaymentControls(value)) return value;
  const pending = value.events.findLast((event) => event.type === "approval.requested" || event.type === "approval.resolved");
  if (pending?.type !== "approval.requested" || !isRecord(pending.data.action) || pending.data.action.type !== "pay") return value;
  // Older services put the current authority on the matching approval, even when the claim records an old favourable decision.
  try {
    const records = knownApproval ? [knownApproval] : await get<Approval[]>("/api/approvals", AbortSignal.timeout(3500));
    const approval = records.find((item) => item.claim_id === id && item.id === pending.data.approval_id && item.status === "pending");
    if (approval && hasPaymentControls(approval)) {
      return { ...value, payment_hold: approval.payment_hold, allowed_resolutions: approval.allowed_resolutions };
    }
    if (approval && approval.payment_hold === undefined && approval.allowed_resolutions === undefined &&
      value.payment_hold === undefined && value.allowed_resolutions === undefined) return value;
  } catch {
    // The audit trace is still readable while the authority is unavailable.
  }
  return { ...value, approval_check_failed: true, allowed_resolutions: [] };
}

interface PhotoIntake {
  image_base64: string; mime: string; policy_number?: string; claimant_id?: string; note?: string;
  loss_date?: string; loss_location?: string; background?: boolean; team_mode?: boolean;
}
interface PhotoAssessment { description: string; peril: string; visible_damage: string[]; severity_hint: number }
type PhotoReceipt = { claim_id: string } & Partial<PhotoAssessment>;

function injectVision(body: PhotoIntake & { background?: false }): Promise<{ claim_id: string } & PhotoAssessment>;
function injectVision(body: PhotoIntake): Promise<PhotoReceipt>;
function injectVision(body: PhotoIntake): Promise<PhotoReceipt> {
  return post<PhotoReceipt>("/api/claims/inject_vision", body);
}

export const agent = {
  base: BASE || "/api",
  health: () => get<{ status: string; gemini_configured: boolean }>("/api/health", AbortSignal.timeout(6500)),
  scenarios: () => get<Scenario[]>("/api/scenarios"),
  claims: () => get<Claim[]>("/api/claims"),
  claim: getClaim,
  inject: (scenario_key: string) => post<{ claim_id: string }>("/api/claims/inject", { scenario_key }),
  injectCustom: (body: { fnol_text: string; policy_number?: string; claimant_id?: string; loss_date?: string; loss_location?: string; team_mode?: boolean }) =>
    post<{ claim_id: string }>("/api/claims/inject_custom", body),
  events: (limit = 60) => get<GlobalEvent[]>(`/api/events?limit=${limit}`),
  explain: (id: string) => get<{ summary: string; steps: { label: string; detail: string }[]; citations: string[] }>(`/api/claims/${id}/explain`),
  journey: (id: string) => get<Journey>(`/api/claims/${id}/journey`),
  injectVision,
  evaluationCases: () => get<CaseCatalog>("/api/evaluation-cases"),
  evaluationBenchmark: () => get<BenchmarkReport>("/api/evaluation-benchmark"),
  evaluationArchive: (id: string) => get<{ detail: ClaimDetail; evaluation: CaseEvaluation; archived_at: string }>(
    `/api/evaluation-benchmark/runs/${encodeURIComponent(id)}`),
  runEvaluationCase: (caseId: string) => post<{ claim_id: string }>(`/api/evaluation-cases/${encodeURIComponent(caseId)}/run`, {}),
  evaluation: (id: string) => get<CaseEvaluation>(`/api/claims/${encodeURIComponent(id)}/evaluation`),
  judge: (id: string, snapshot_id: string, retry_unavailable = false) => post<CaseEvaluation>(
    `/api/claims/${encodeURIComponent(id)}/evaluation/judge`, { snapshot_id, retry_unavailable }),
  review: (id: string, body: { snapshot_id: string; verdict: ReviewVerdict; reason: string; reviewer?: string }) =>
    post<CaseEvaluation>(`/api/claims/${encodeURIComponent(id)}/evaluation/review`, body),
  simulate: (config: Record<string, number>) =>
    post<{ total: number; route_accuracy: number; stp_rate: number; by_workflow: Record<string, number>; confusion: Record<string, Record<string, number>> }>("/api/admin/simulate", { config }),
  storm: (n: number) => post<{ injected: number; claim_ids: string[] }>("/api/claims/storm", { n }),
  stats: () => get<{ in_flight: number; by_state: Record<string, number> }>("/api/stats"),
  analytics: () => get<Record<string, unknown>>("/api/analytics"),
  runEvals: () => post<Record<string, unknown>>("/api/admin/evals", {}),
  contact: (body: { name: string; email: string; message: string; process: string }) =>
    post<Record<string, unknown>>("/api/contact", body),
  approvals: () => get<Approval[]>("/api/approvals"),
  resolve: (id: string, body: { resolution: string; delta?: unknown; reason_code?: string }) =>
    post<{ claim_id: string }>(`/api/approvals/${id}/resolve`, { ...body, resolved_by: "operator" }),
  submitDocuments: (claimId: string, fields: Record<string, unknown>) =>
    post<{ claim_id: string }>(`/api/claims/${claimId}/documents`, { fields }),
};
