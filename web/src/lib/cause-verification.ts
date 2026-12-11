import { asText, isObject, timeOrder } from "@/components/flow/inspection-data";
import type { TFunc } from "@/i18n/types";
import type { ClaimDetail, ClaimEvent } from "./types";

const states = ["supported", "unsupported", "incoherent", "unavailable", "not_assessed", "exclusion_review"] as const;
const intentStates = ["not_indicated", "self_involvement_unclear", "accidental", "deliberate_self_damage", "third_party", "protective_action"] as const;
export interface CauseAssessment {
  status: typeof states[number];
  reason?: string;
  evidence_quote?: string;
  call_id?: string;
  answer_disposition?: string;
  intent_status?: typeof intentStates[number];
  intent_quote?: string;
  mechanism_quote?: string;
  policy_citations?: string[];
  policy_retrieval_tool_call_id?: number;
}

export function readCause(value: unknown): CauseAssessment | null {
  if (!isObject(value)) return null;
  const status = states.find((s) => s === value.status);
  return status ? { status, reason: asText(value.reason), evidence_quote: asText(value.evidence_quote), call_id: asText(value.call_id),
    answer_disposition: asText(value.answer_disposition), intent_status: intentStates.find((s) => s === value.intent_status),
    intent_quote: asText(value.intent_quote), mechanism_quote: asText(value.mechanism_quote),
    policy_citations: Array.isArray(value.policy_citations) ? value.policy_citations.filter((id): id is string => typeof id === "string" && !!id) : [],
    policy_retrieval_tool_call_id: typeof value.policy_retrieval_tool_call_id === "number" ? value.policy_retrieval_tool_call_id : undefined } : null;
}

export function needsCauseVerification(cause: CauseAssessment | null | undefined) {
  return cause?.status === "unsupported" || cause?.status === "incoherent" || cause?.status === "unavailable" || cause?.status === "exclusion_review";
}

export const checkingIntent = (cause?: CauseAssessment | null) => cause?.intent_status === "self_involvement_unclear";
export const reviewingExclusion = (cause?: CauseAssessment | null) => cause?.status === "exclusion_review" || cause?.intent_status === "deliberate_self_damage";

/** A present null releases a hold. Missing fields are the older service's event-only contract. */
export function paymentCause(detail: ClaimDetail, legacyRefs?: unknown): CauseAssessment | null {
  if (detail.payment_hold === undefined) return causeForClaim(detail, legacyRefs);
  if (detail.payment_hold === null) return null;
  return readPaymentHold(detail.payment_hold);
}

export function readPaymentHold(value: unknown): CauseAssessment | null {
  if (value == null) return null;
  const cause = readCause(value);
  return cause && needsCauseVerification(cause) ? cause : { status: "unavailable" };
}

export function holdTitle(t: TFunc, cause?: CauseAssessment | null) {
  return t(reviewingExclusion(cause) ? "claim.intentExclusionTitle" : checkingIntent(cause) ? "claim.intentHoldTitle" : "claim.verificationTitle");
}

export function holdReason(t: TFunc, cause?: CauseAssessment | null) {
  return t(reviewingExclusion(cause) ? "claim.intentExclusionReason" : checkingIntent(cause) ? "claim.intentHoldReason" : "claim.verificationSummary");
}

export function causeReferralReason(t: TFunc, cause: CauseAssessment | null, replies: number) {
  if (cause?.status === "unavailable") return t("claim.referralUnavailable");
  if (replies && cause?.answer_disposition === "unknown_to_claimant") return t("claim.referralUnknown");
  if (replies === 1) return t("claim.referralAfterOne");
  return replies ? t("claim.referralAfterReplies", { n:replies }) : t("claim.referralReason");
}

export function causeDialogue(events: ClaimEvent[]) {
  const turns: { askedAt: string; question: string; source?: string; answer?: string }[] = [];
  let open: typeof turns[number] | undefined;
  for (const e of events) {
    if (e.type === "claim.parked") {
      open = undefined;
      if (e.data.field === "loss_cause" || (Array.isArray(e.data.doc_types) && e.data.doc_types.includes("loss_cause"))) {
        open = { askedAt: e.ts, question: asText(e.data.question), source: asText(e.data.question_source) };
        turns.push(open);
      }
    } else if (e.type === "claim.document_received" && open) {
      if (isObject(e.data.fields) && typeof e.data.fields.loss_cause === "string" && e.data.fields.loss_cause.trim()) {
        open.answer = e.data.fields.loss_cause;
      }
      open = undefined;
    }
  }
  return turns;
}

/** Match payment_hold_from_trace. A legacy plausibility pass cannot verify the cause of the loss. */
export function causeForClaim({ events, decisions }: Pick<ClaimDetail, "events" | "decisions">, evidenceRefs?: unknown): CauseAssessment | null {
  const refs = evidenceRefs ?? events.findLast((e) => e.type === "approval.requested")?.data.evidence_refs;
  let cause: CauseAssessment | null = Array.isArray(refs) && refs.includes("NARRATIVE_IMPLAUSIBLE") ? { status: "incoherent" } : null;
  const records = [
    ...decisions.filter((d) => d.output?.task === "narrative").map((decision) => ({ ts: decision.ts, decision })),
    ...events.filter((e) => e.type === "claim.investigated" || (e.type === "llm.failed" && e.data.task === "narrative"))
      .map((event) => ({ ts: event.ts, event })),
  ].sort((a, b) => timeOrder(a.ts, b.ts));
  for (const row of records) {
    let recorded: CauseAssessment | null;
    if ("decision" in row) {
      const { output, guardrails } = row.decision;
      if (output?.plausible === false || guardrails?.narrative_implausible === true || output?.peril_supported === false) {
        cause = { status: output?.plausible === false || guardrails?.narrative_implausible === true ? "incoherent" : "unsupported",
          reason: asText(output?.reason), call_id: guardrails?.call_id };
      }
      recorded = readCause(guardrails?.cause_verification);
    } else {
      const { type, data } = row.event;
      if (type === "llm.failed") { cause = { status: "unavailable", call_id: asText(data.call_id) }; continue; }
      const signals = data.fraud_signals;
      if (Array.isArray(signals) && signals.some((s) => isObject(s) && s.code === "NARRATIVE_IMPLAUSIBLE") && cause?.status !== "incoherent")
        cause = { status: "incoherent" };
      recorded = readCause(data.cause_verification);
    }
    if (recorded && (recorded.status !== "not_assessed" || !cause)) cause = recorded;
  }
  return cause;
}
