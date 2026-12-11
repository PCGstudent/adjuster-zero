import { eventLabel, toolLabel } from "@/i18n/domain";
import type { Lang, TFunc, TKey } from "@/i18n/types";
import type { AgentDecision, ClaimDetail, ClaimEvent, ToolCall } from "@/lib/types";
import { causeDialogue, causeForClaim, causeReferralReason, checkingIntent, holdReason, holdTitle, needsCauseVerification, paymentCause } from "@/lib/cause-verification";

export const STAGES = ["intake", "extract", "classify", "investigate", "route"] as const;
export const WORKFLOWS = ["W1", "W2", "W3", "W4", "W5"] as const;
export type Workflow = typeof WORKFLOWS[number];
export type RunStatus = "idle" | "sending" | "live" | "paused" | "done" | "escalated" | "error";
type Data = Record<string, unknown>;

const FINAL: Record<string, RunStatus> = {
  INFO_PENDING: "paused", REVIEW_PENDING: "paused", CLOSED: "done", DENIED: "done",
  WITHDRAWN: "done", ESCALATED: "escalated", FAILED: "error",
};
const STAGE_EVENTS = ["claim.received", "claim.extracted", "claim.classified", "claim.investigated", "claim.routed"];

function record(value: unknown): Data {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function translatedCode(t: TFunc, prefix: string, value: string) {
  const key = `${prefix}.${value}` as TKey;
  const result = t(key);
  return result === key ? value.replaceAll("_", " ") : result;
}

export function money(value: number, lang: Lang) {
  return new Intl.NumberFormat(lang === "pt" ? "pt-PT" : "en-US", {
    style: "currency", currency: "USD", maximumFractionDigits: 2,
  }).format(value);
}

export function score(value: number, lang: Lang) {
  return value.toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function recordedTime(ts: string, lang: Lang) {
  const date = new Date(ts);
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleTimeString(lang === "pt" ? "pt-PT" : "en-GB", { hour12: false });
}

export function fieldLabel(t: TFunc, field: string) {
  return translatedCode(t, "evidence.field", field);
}

export function escalationReason(detail: ClaimDetail | null) {
  if (detail?.claim.state !== "ESCALATED") return "";
  const data = detail.events.findLast((event) => event.type === "claim.escalated")?.data;
  return str(data?.reason_code) || str(data?.reason) || detail.claim.reason_code || "";
}

export function runSnapshot(detail: ClaimDetail | null) {
  const events = detail?.events ?? [];
  const recent = new Map<string, ClaimEvent>();
  const reached = new Set<number>();
  const intake: Data = {};
  const intakeQuotes: Record<string, string> = {};
  const supplied = new Set<string>();
  const extract = detail?.decisions.find((d) => d.decision_type === "extract")?.output?.fields;
  if (Array.isArray(extract)) {
    for (const raw of extract) {
      const field = record(raw);
      if (typeof field.name !== "string") continue;
      intake[field.name] = field.value;
      if (typeof field.source_quote === "string") intakeQuotes[field.name] = field.source_quote;
    }
  }
  const pendingCalls = new Map<string, ClaimEvent>();
  // After new documents, the first-pass investigation and route are historical.
  for (const event of events) {
    recent.set(event.type, event);
    if (event.type === "claim.extracted" || event.type === "claim.document_received") {
      Object.assign(intake, record(event.data.fields));
      const provided = event.type === "claim.extracted" ? Object.keys(record(event.data.supplied_fields)) : list(event.data.provided);
      for (const field of provided) supplied.add(field);
    }
    if (event.type === "claim.document_received") {
      reached.delete(3);
      reached.delete(4);
      recent.delete("claim.investigated");
      recent.delete("claim.routed");
      recent.delete("claim.parked");
    }
    const stage = STAGE_EVENTS.indexOf(event.type);
    if (stage !== -1) reached.add(stage);
    if (event.type.startsWith("llm.") && event.data.task !== "explain") {
      const call = str(event.data.call_id) || str(event.data.task);
      if (event.type === "llm.started") pendingCalls.set(call, event);
      if (event.type === "llm.completed" || event.type === "llm.failed") pendingCalls.delete(call);
    }
  }
  const pendingModel = Array.from(pendingCalls.values()).at(-1);
  const state = detail?.claim.state ?? "";
  const reasonCode = escalationReason(detail) || detail?.claim.reason_code || str(recent.get("claim.failed")?.data.reason_code);
  const evidenceReferral = state === "ESCALATED" && reasonCode === "AGENT_EVIDENCE_UNVERIFIED";
  const routed = recent.get("claim.routed")?.data;
  const investigation = recent.get("claim.investigated")?.data;
  // A guardrail can end a later pass before the router, while the claim still carries its earlier W4.
  const selected = evidenceReferral ? "" : str(routed?.workflow) || (!events.length && detail?.claim.workflow) || "";
  const workflow = WORKFLOWS.find((w) => w === selected);
  const rule = evidenceReferral ? "" : str(routed?.rule_id) || (!events.length && detail?.claim.rule_id) || "";
  const missing = state === "INFO_PENDING" ? list(recent.get("claim.parked")?.data.doc_types) : [];
  const missingIntake = list((recent.get("claim.document_received") ?? recent.get("claim.extracted"))?.data.missing);
  const routing = detail?.decisions.filter((d) => d.decision_type === "route").at(-1)?.output;
  const lastDocument = recent.get("claim.document_received")?.ts;
  const tiebreak = detail?.decisions.findLast((d) => d.decision_type === "tiebreak" && (!lastDocument || d.ts >= lastDocument));
  const requestedAction = record(recent.get("approval.requested")?.data.action);
  const pendingPayment = state === "REVIEW_PENDING" && requestedAction.type === "pay";
  const cause = detail && (pendingPayment ? paymentCause(detail) : causeForClaim(detail));
  const causeReplies = causeDialogue(events).filter((turn) => turn.answer).length;
  const allowed = detail?.allowed_resolutions;
  const heldProposal = pendingPayment && (needsCauseVerification(cause) || (allowed?.includes("reject") && !allowed.some((r) => r === "approve" || r === "modify")));
  const authorityUnavailable = pendingPayment && !!detail?.approval_check_failed;
  const rawPayout = record(investigation?.payout_calculation ?? requestedAction.payout_calculation);
  const { gross_estimate, applied_deductible, coverage_limit, net_payable } = rawPayout;
  const payout = typeof gross_estimate === "number" && typeof applied_deductible === "number" && typeof net_payable === "number"
    ? { gross: gross_estimate, deductible: applied_deductible, net: net_payable, limit: typeof coverage_limit === "number" ? coverage_limit : null }
    : null;
  const modelNames = new Set<string>();
  for (const e of events) if (e.type === "llm.started" || e.type === "llm.completed") {
    if (typeof e.data.model === "string" && e.data.model) modelNames.add(e.data.model);
  }
  for (const d of detail?.decisions ?? []) if (d.model) modelNames.add(d.model);
  return {
    state, reached, workflow, rule, missing, investigation, pendingModel,
    intake, intakeQuotes, supplied, missingIntake, inputs: record(routing?.inputs), reasonCode, evidenceReferral, models: [...modelNames],
    status: FINAL[state] ?? "live", hasExtraction: recent.has("claim.extracted") || Boolean(extract),
    rationale: str(routed?.rationale), compensated: recent.has("claim.compensated"),
    requestedAction, payout, lastDocument, cause, heldProposal, authorityUnavailable, causeReplies, tiebreak: str(tiebreak?.output?.rationale),
  };
}
export type Snapshot = ReturnType<typeof runSnapshot>;

export function reasonText(t: TFunc, run: Snapshot, lang: Lang) {
  const inputs = run.inputs;
  if (run.evidenceReferral) return t("evidence.unverifiedReason");
  if (run.authorityUnavailable) return t("claim.verificationError");
  if (run.heldProposal && run.cause) return run.cause.intent_status && run.cause.intent_status !== "not_indicated"
    ? t(`claim.intent.${run.cause.intent_status}`) : t(`claim.causeStatuses.${run.cause.status}`);
  if (run.heldProposal) return holdReason(t, run.cause);
  switch (run.rule) {
    case "R-CAUSE-ASK": return t(checkingIntent(run.cause) ? "claim.intentWhy" : "claim.causeQuestionWhy");
    case "R-INTENT": return t("claim.intentExclusionReason");
    case "R-CAUSE": return causeReferralReason(t, run.cause, run.causeReplies);
    case "R-00":
      if (inputs.watchlist_hit === true) return t("evidence.why.watchlist");
      if (inputs.duplicate_hard_match === true) return t("evidence.why.duplicate");
      break;
    case "R-01": return t(run.missingIntake.length ? "evidence.why.missing" : "evidence.why.confidence");
    case "R-POLICY": return t("evidence.why.unknownPolicy");
    case "R-02":
      if (inputs.policy_active === false || run.investigation?.policy_status === "lapsed") return t("evidence.why.lapsed");
      if (inputs.clear_exclusion === true) return t("evidence.why.exclusion");
      break;
    case "R-03":
      if (typeof inputs.amount_est === "number") return t("evidence.why.automatic", { amount: money(inputs.amount_est, lang) });
      break;
    case "R-04":
      if (typeof inputs.fraud_score === "number") return t("evidence.why.fraud", { score: score(inputs.fraud_score, lang) });
      break;
    case "R-05":
      if (inputs.injury_flag === true) return t("evidence.why.injury");
      break;
    case "R-06":
      if (run.tiebreak && typeof inputs.fraud_score === "number") {
        return t("evidence.why.tiebreak", { score: score(inputs.fraud_score, lang), rationale: run.tiebreak });
      }
      break;
    case "R-99": return t("evidence.why.standard");
    case "R-DEGRADED": return t("evidence.why.degraded");
  }
  return run.rationale || run.reasonCode;
}

export function runTitle(t: TFunc, run: Snapshot, hasDetail: boolean, submitting: boolean, claimId: string | null) {
  if (!hasDetail) {
    if (claimId) return t("evidence.loading");
    return t(submitting ? "evidence.sending" : "evidence.idleTitle");
  }
  if (run.state === "INFO_PENDING" && run.rule === "R-CAUSE-ASK") return t(checkingIntent(run.cause) ? "claim.intentWaiting" : "claim.causeWaiting");
  if (run.state === "REVIEW_PENDING") {
    if (run.authorityUnavailable) return t("claim.controlsUnavailable");
    if (run.heldProposal) return holdTitle(t, run.cause);
    if (run.compensated) return t("evidence.compensated");
    if (run.requestedAction.type === "deny") return t("evidence.reviewDenial");
    if (run.requestedAction.type === "pay") return t("evidence.reviewPayment");
    if (run.requestedAction.type === "close_without_payment") return t("evidence.reviewNoPayment");
  }
  if (run.state === "ESCALATED") {
    if (run.evidenceReferral) return t("evidence.unverifiedReferral");
    if (run.rule === "R-INTENT" || run.reasonCode === "INTENT_COVERAGE_REVIEW") return t("claim.intentExclusionTitle");
    if (run.workflow === "W5" && (run.rule === "R-CAUSE" || run.reasonCode === "CAUSE_VERIFICATION")) return t("claim.verificationReferral");
    if (run.workflow === "W3") return t("evidence.investigation");
    if (run.workflow === "W5") return t("evidence.seniorReview");
  }
  if (run.state === "CLOSED" && run.requestedAction.type === "close_without_payment") return t("evidence.closedNoPayment");
  if (FINAL[run.state] || run.state === "SETTLEMENT") {
    return translatedCode(t, "evidence.outcome", run.state);
  }
  const task = str(run.pendingModel?.data.task);
  if (task) return translatedCode(t, "evidence.task", task);
  return t("evidence.processing");
}

export function modelLabel(model: string | null, t: TFunc) {
  return model === "offline" ? t("evidence.simulated") : model ?? "";
}

export function decisionLabel(t: TFunc, decision: AgentDecision) {
  if (["extract", "classify", "tiebreak"].includes(decision.decision_type))
    return translatedCode(t, "evidence.decision", decision.decision_type);
  const out = decision.output ?? {};
  if (typeof out.task === "string" && out.task.startsWith("team_")) return translatedCode(t, "evidence.task", out.task);
  if (out.task === "explain" || decision.decision_type === "explain") return t("evidence.decision.explain");
  if (out.task === "vision") return t("evidence.decision.vision");
  if (out.task === "letter" || "body" in out) return t("evidence.decision.letter");
  if ("covered" in out) return t("evidence.decision.coverage");
  if ("plausible" in out) return t("evidence.decision.narrative");
  return t("evidence.decision.other");
}

export function decisionSummary(t: TFunc, decision: AgentDecision): string {
  const out = decision.output ?? {};
  if (typeof out.task === "string" && out.task.startsWith("team_")) return str(out.summary) || str(out.rationale);
  if (out.task === "explain" || decision.decision_type === "explain") return str(out.summary);
  if (out.task === "vision") return str(out.description);
  if (decision.decision_type === "extract" && Array.isArray(out.fields)) {
    const required = new Set(["policy_number", "loss_date", "loss_location"]);
    const values = out.fields.map(record).filter((f) => required.has(str(f.name)) && str(f.value));
    const missing = list(out.deterministic_missing ?? out.missing_required);
    const summary = values.map((f) => str(f.value));
    if (missing.length) summary.push(`${t("evidence.incomplete")} · ${missing.map((f) => fieldLabel(t, f)).join(", ")}`);
    return summary.join(" · ");
  }
  if (decision.decision_type === "classify") {
    const parts = [str(out.peril)];
    if (typeof out.severity === "number") parts.push(`${t("evidence.severity")} ${out.severity}/5`);
    if (out.injury_flag === true) parts.push(t("evidence.injury"));
    return parts.filter(Boolean).join(" · ");
  }
  return str(out.rationale) || str(out.reason) || str(out.subject);
}

const EVENT_NAMES: Record<string, TKey> = {
  "agent.started": "evidence.teamMap.started", "agent.tool_selected": "evidence.teamMap.tool",
  "agent.finding": "evidence.teamMap.finding", "agent.handoff": "evidence.teamMap.handoff",
  "llm.attempt_started": "evidence.attemptStart", "llm.attempt_finished": "evidence.attemptEnd",
  "llm.started": "evidence.eventKind.started", "llm.completed": "evidence.eventKind.finished",
  "llm.failed": "evidence.eventKind.failed", "llm.rate_limited": "evidence.eventKind.retry",
  "llm.downgraded": "evidence.eventKind.downgraded", "llm.schema_repair": "evidence.eventKind.repaired",
  "claim.compensated": "evidence.eventKind.compensated", "claim.replan_limit": "evidence.eventKind.replan",
  "claim.failed": "evidence.eventKind.runFailed", "claim.parked": "evidence.eventKind.documents",
};

function eventText(t: TFunc, e: ClaimEvent) {
  const d = e.data;
  if (e.type.startsWith("agent.")) return [translatedCode(t, "evaluation.agents", str(d.agent)), str(d.summary),
    str(d.to) && translatedCode(t, "evaluation.agents", str(d.to))].filter(Boolean).join(" · ");
  if (e.type.startsWith("llm.")) {
    const task = str(d.task);
    return [task && translatedCode(t, "evidence.task", task), str(d.model ?? d.to), str(d.reason_code)].filter(Boolean).join(" · ");
  }
  if (e.type === "claim.routed") return [d.rule_id, d.workflow, d.rationale].filter(Boolean).join(" · ");
  if (e.type === "claim.parked") return list(d.doc_types).map((f) => fieldLabel(t, f)).join(", ");
  if (e.type === "claim.document_received") return list(d.provided).map((f) => fieldLabel(t, f)).join(", ");
  if (e.type === "claim.classified") return [str(d.peril), d.severity != null && `${t("evidence.severity")} ${d.severity}/5`].filter(Boolean).join(" · ");
  return str(d.reason_code) || str(d.reason) || str(d.resolution) || str(d.queue);
}

function toolText(t: TFunc, lang: Lang, call: ToolCall): string {
  if (call.error_code) return call.error_code;
  const r = call.result ?? {};
  switch (call.tool) {
    case "policy_lookup": return [r.policy_id, r.status].filter(Boolean).join(" · ");
    case "coverage_check": return str(r.rationale);
    case "repair_cost_estimator": return typeof r.total === "number" ? money(r.total, lang) : "";
    case "fraud_signal_scan": return typeof r.score === "number" ? `${t("evidence.fraud")} ${score(r.score, lang)}` : "";
    case "duplicate_claim_check":
      return Array.isArray(r.exact_matches) && r.exact_matches.length ? `${t("evidence.duplicate")} · ${list(r.exact_matches).join(", ")}` : "";
    case "sanctions_watchlist_check": return r.available === true ? t(r.hit ? "evidence.hit" : "evidence.clear") : "";
    case "payment_execute": return [r.status, call.args?.amount != null && money(Number(call.args.amount), lang)].filter(Boolean).join(" · ");
    case "document_request_create": return list(call.args?.doc_types).map((f) => fieldLabel(t, f)).join(", ");
    default: return "";
  }
}

export function activityRows(t: TFunc, lang: Lang, detail: ClaimDetail) {
  const events = detail.events.map((e, i) => ({
    key: `event-${i}`, ts: e.ts, source: "event" as const, event: e,
    title: EVENT_NAMES[e.type] ? t(EVENT_NAMES[e.type]) : eventLabel(t, e.type),
    code: e.type, text: eventText(t, e), error: ["llm.failed", "claim.failed"].includes(e.type), data: e.data,
  }));
  const tools = detail.tool_calls.map((call, i) => ({
    key: `tool-${i}`, ts: call.ts, source: "tool" as const, call,
    title: call.tool === "payment_execute" ? t("evidence.simulatedPayment") :
      call.tool === "sanctions_watchlist_check" ? t("evidence.sanctions") :
      call.status === "error" ? call.tool : toolLabel(t, call.tool),
    code: call.tool, text: toolText(t, lang, call), error: call.status === "error",
    data: { args: call.args, result: call.result, status: call.status, cached: call.cached },
  }));
  // The stores return each stream in ascending order. Reverse first to keep its
  // latest entry first even when several transitions share an exact timestamp.
  return [...events, ...tools].reverse().sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts) || b.ts.localeCompare(a.ts));
}

export interface Passage {
  id: string;
  section: string;
  text: string;
  cited: boolean;
}

export function passages(detail: ClaimDetail, run: Snapshot): Passage[] {
  const found = new Map<string, Passage>();
  for (const call of detail.tool_calls) {
    if (call.tool !== "guideline_search" || !Array.isArray(call.result?.chunks)) continue;
    for (const item of call.result.chunks) {
      const chunk = record(item);
      const id = str(chunk.id);
      if (id) found.set(id, { id, section: str(chunk.section), text: str(chunk.text), cited: false });
    }
  }
  const citations = new Set(list(run.investigation?.citations));
  for (const decision of detail.decisions) {
    if (run.lastDocument && decision.ts < run.lastDocument) continue;
    for (const id of list(decision.citations)) citations.add(id);
  }
  for (const id of citations) {
    const match = found.get(id);
    if (match) match.cited = true;
    else found.set(id, { id, section: "", text: "", cited: true });
  }
  return [...found.values()].sort((a, b) => Number(b.cited) - Number(a.cited));
}
