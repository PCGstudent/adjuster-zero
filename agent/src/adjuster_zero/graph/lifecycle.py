"""The claim lifecycle as a LangGraph StateGraph — the agent's spine (thesis 1).

intake → extract → classify → investigate → route → one of:
  W1 → w1_execute → settle → close          (straight-through, tier-0 gate)
  W2 → w2_propose → w2_await (interrupt) →   (human approval: pay / deny / reject)
  W3 → w3_fraud   (escalate to SIU; NO payment edge)
  W4 → w4_request → w4_await (interrupt) → re-triage on document arrival
  W5 → w5_escalate (senior adjuster packet)

The LLM proposes (extract/classify/draft letter); the graph disposes (routes,
gates, executes, pauses for humans). Every transition writes a claim_events row
atomically with the projection (thesis 5). Human approval uses LangGraph
interrupt() + the Postgres checkpointer — the durable analogue of Step Functions
waitForTaskToken; a paused claim survives an agent-service restart (thesis: HITL).
Bounded autonomy (thesis 6): token-budget escalation + replan counter on the W4
info loop.
"""

from __future__ import annotations

import math
import uuid
from contextlib import suppress
from dataclasses import dataclass
from typing import Any

from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt

from ..config import get_settings
from ..domain.aggregate import (
    CauseVerification,
    ClaimAggregate,
    ClassAlternative,
    Classification,
    Coverage,
    Extraction,
    PayoutCalculation,
    PolicyStatus,
)
from ..domain.events import EventType, claim_event
from ..domain.states import ClaimState, Workflow
from ..llm import GeminiClient
from ..llm.client import EventSink, LLMCallMeta
from ..llm.errors import EscalateToHuman
from ..persistence.store import ApprovalRecord, ClaimStore, DecisionRecord
from ..planner import (
    apply_citation_floor,
    assess_completeness,
    assess_narrative,
    classify_claim,
    decide_tiebreak,
    determine_coverage,
    draft_letter,
    extract_fnol_fields,
)
from ..planner.extract import REQUIRED_INTAKE_FIELDS, intake_facts
from ..planner.intent import reconcile_intent
from ..planner.narrative import INCOHERENT, UNAVAILABLE, payment_hold_from_trace, verify_cause
from ..planner.team import EXPOSURE_FIELD, ClaimsTeam
from ..router import RouterInput, RoutingConfig, RoutingDecision, route
from ..tools import ToolExecutor
from ..tools.base import ToolResult
from ..tools.schemas import PaymentAuthorization, PolicyCoverage


@dataclass
class LifecycleDeps:
    store: ClaimStore
    planner: GeminiClient
    executor: ToolExecutor
    routing_config: RoutingConfig
    config_version: int | None = None
    # When True the graph runs the grounded (RAG + LLM) coverage determination and
    # the R-06 tiebreak; otherwise it uses rules-only coverage + conservative W2.
    ground_coverage: bool = False


class BudgetExhausted(EscalateToHuman):
    def __init__(self, used: int, budget: int) -> None:
        super().__init__("TOKEN_BUDGET_EXHAUSTED", f"used {used} > budget {budget}")


# One pending approval per claim; a deterministic UUID5 so w2_propose and
# w2_await agree on the id (and it satisfies the approvals.id UUID column).
_APPR_NS = uuid.uuid5(uuid.NAMESPACE_URL, "adjuster-zero/approvals")


def approval_id_for(claim_id: str) -> str:
    return str(uuid.uuid5(_APPR_NS, claim_id))


def model_event_sink(store: ClaimStore, claim_id: str, trace_id: str | None,
                     retrieval_id: int | None = None) -> EventSink:
    async def emit(kind: str, data: dict[str, Any]) -> None:
        if kind == EventType.LLM_STARTED and retrieval_id is not None:
            data = {**data, "retrieval_tool_call_id": retrieval_id}
        await store.append_event(claim_event(claim_id, EventType(kind), component="planner",
                                             data=data, trace_id=trace_id))
    return emit


class InvalidResolution(ValueError):
    """A human command is incompatible with the pending proposal or its terms."""


def validate_resolution(action: dict[str, Any], payload: dict[str, Any]) -> None:
    resolution, delta = payload.get("resolution"), payload.get("delta")
    if resolution not in {"approve", "modify", "reject"}:
        raise InvalidResolution("Choose approve, modify or reject.")
    if resolution != "reject" and action.get("type") not in {"pay", "deny", "close_without_payment"}:
        raise InvalidResolution("This proposal has no recognized authorization.")
    if resolution != "modify":
        if delta:
            raise InvalidResolution("An amount change requires the modify resolution.")
        return
    if action.get("type") != "pay":
        raise InvalidResolution("Only a proposed payment amount can be modified.")
    if not isinstance(delta, dict) or set(delta) != {"amount"}:
        raise InvalidResolution("A modification requires an amount.")
    amount = delta["amount"]
    if type(amount) not in (int, float) or not math.isfinite(amount) or amount <= 0 or round(amount, 2) != amount:
        raise InvalidResolution("Enter a positive payment amount in dollars and cents.")
    limit = (action.get("payout_calculation") or {}).get("coverage_limit")
    if limit is not None and amount > limit:
        raise InvalidResolution("The amended payment exceeds the applicable coverage limit.")


async def claim_payment_hold(store: ClaimStore, agg: ClaimAggregate, refs: list[str] | None = None) -> dict[str, Any] | None:
    if agg.cause_verification.payment_held:
        return agg.cause_verification.model_dump()
    if any(s.get("code") == "NARRATIVE_IMPLAUSIBLE" for s in agg.fraud_signals):
        return {"status": "incoherent", "reason": INCOHERENT}
    events, decisions = await store.get_payment_evidence([agg.id])
    return payment_hold_from_trace(events, decisions, evidence_refs=refs or ())


def build_lifecycle_graph(deps: LifecycleDeps) -> StateGraph:
    store = deps.store
    settings = get_settings()
    team = ClaimsTeam(deps.planner, deps.executor, store)

    async def _commit(agg: ClaimAggregate, type: EventType, **data: Any) -> None:
        """Atomically persist the updated projection AND its event (thesis 5)."""
        ev = claim_event(agg.id, type, component="executor", data=data, trace_id=agg.trace_id)
        await store.commit_transition(agg, ev)

    def _check_budget(agg: ClaimAggregate) -> None:
        if agg.token_budget_used > settings.claim_token_budget:
            raise BudgetExhausted(agg.token_budget_used, settings.claim_token_budget)

    def model_events(agg: ClaimAggregate, retrieval_id: int | None = None) -> EventSink:
        return model_event_sink(store, agg.id, agg.trace_id, retrieval_id)

    def requested_facts(agg: ClaimAggregate) -> list[str]:
        if agg.rule_id == "R-CAUSE-ASK":
            return ["loss_cause"]
        if agg.team_mode and agg.rule_id == "R-TEAM-CLARIFY":
            return [EXPOSURE_FIELD]
        return [name for name in REQUIRED_INTAKE_FIELDS
                if name in agg.extraction.missing_required or
                agg.extraction.field_confidence.get(name, 1.0) < deps.routing_config.field_conf_min]

    async def required_action(agg: ClaimAggregate, workflow: Workflow, tool: str, args: dict[str, Any]) -> None:
        result = await deps.executor.execute(workflow, tool, args, claim_id=agg.id, trace_id=agg.trace_id)
        if not result.ok:
            code = result.error.code if result.error else "TOOL_FAILURE"
            raise EscalateToHuman(code, f"The {tool} action requires reconciliation.")

    async def screened_payment(agg: ClaimAggregate, workflow: Workflow, amount: float,
                               authorization: PaymentAuthorization) -> ToolResult:
        if hold := await claim_payment_hold(store, agg):
            return ToolResult.failure("CAUSE_VERIFICATION", hold["reason"])
        payee = agg.claimant_id or "payee"
        screen = await deps.executor.execute(workflow, "sanctions_watchlist_check",
            {"payee_name": payee}, claim_id=agg.id, trace_id=agg.trace_id)
        if not screen.ok or not (screen.data or {}).get("available"):
            return ToolResult.failure("COMPLIANCE_UNAVAILABLE", "Payee screening unavailable.")
        if screen.data and screen.data["hit"]:
            return ToolResult.failure("WATCHLIST_MATCH", "Payee screening requires review.")
        pay = await deps.executor.execute(workflow, "payment_execute",
            {"claim_id": agg.id, "payee_id": payee, "amount": amount, "method": "ACH",
             "authorization": authorization, "idempotency_key": f"{agg.id}-pay-1"},
            claim_id=agg.id, trace_id=agg.trace_id)
        if pay.ok and (pay.data or {}).get("status") != "settled":
            return ToolResult.failure("PAYMENT_REJECTED", "Payment rail did not confirm settlement.")
        return pay

    # ── triage ───────────────────────────────────────────────────────────────
    async def intake(agg: ClaimAggregate) -> dict[str, Any]:
        # The RECEIVED transition is committed by run_claim / inject (event-backed)
        # before the graph runs, so intake is a pass-through that just confirms state.
        if agg.team_mode and not deps.ground_coverage:
            raise EscalateToHuman("AGENT_MODEL_UNAVAILABLE", "The specialist team requires a live model.")
        return {"state": ClaimState.RECEIVED}

    async def extract(agg: ClaimAggregate) -> dict[str, Any]:
        result, meta = await extract_fnol_fields(deps.planner, agg.fnol_text, event_sink=model_events(agg))
        supplied = {**({"policy_number": agg.policy_number} if agg.policy_number else {}), **agg.intake_fields}
        intake_source = agg.claimant_statement if agg.team_mode else agg.fnol_text
        fields, field_conf = intake_facts(result, intake_source, supplied, verify_source=meta.prompt is not None)
        # Completeness is computed deterministically from the required intake facts,
        # not taken from the LLM's self-report (thesis 1/2). Missing list is derived
        # from the same check, so the W4 request asks for exactly what's absent.
        completeness, missing = assess_completeness(fields)
        extraction = Extraction(
            fields=fields, field_confidence=field_conf,
            missing_required=missing, completeness=completeness,
        )
        await store.record_decision(DecisionRecord(
            claim_id=agg.id, decision_type="extract", model=meta.model,
            prompt=meta.prompt, system_prompt=meta.system,
            output={**result.model_dump(), "deterministic_completeness": completeness,
                    "deterministic_missing": missing, "accepted_fields": fields, "supplied_fields": supplied},
            confidence=completeness,
            guardrails={"schema_ok": True, "repaired": meta.repaired, **meta.trace_refs()},
            tokens_in=meta.tokens_in, tokens_out=meta.tokens_out, latency_ms=meta.latency_ms,
            trace_id=agg.trace_id,
        ))
        used = agg.token_budget_used + meta.tokens_in + meta.tokens_out
        updates: dict[str, Any] = {
            "extraction": extraction, "token_budget_used": used, "state": ClaimState.TRIAGE,
            "policy_number": fields.get("policy_number") or agg.policy_number,
        }
        agg2 = agg.model_copy(update=updates)
        await _commit(agg2, EventType.EXTRACTED, completeness=extraction.completeness,
                      missing=missing, fields=fields, field_confidence=field_conf, supplied_fields=supplied)
        _check_budget(agg2)
        return updates

    async def classify(agg: ClaimAggregate) -> dict[str, Any]:
        offline_reply = getattr(deps.planner, "classify_offline_reply", None)
        if agg.cause_replies and callable(offline_reply):
            result, meta = offline_reply(agg.cause_replies[-1]), LLMCallMeta(model="offline")
        else:
            result, meta = await classify_claim(deps.planner, agg.current_account, agg.extraction.fields,
                                               event_sink=model_events(agg))
        retained = {"injury_flag": agg.classification.injury_flag, "attorney_flag": agg.classification.attorney_flag}
        prior_risks = {key: value for key, value in retained.items() if agg.cause_replies and value}
        classification = Classification(
            line=result.line, peril=result.peril, severity=result.severity,
            complexity=result.complexity, injury_flag=result.injury_flag,
            attorney_flag=result.attorney_flag, confidence=result.confidence,
            alternatives=[ClassAlternative(label=a.label, p=a.p) for a in result.alternatives],
            intent_status=result.intent_status, intent_quote=result.intent_quote, purpose_quote=result.purpose_quote,
            mechanism_quote=result.mechanism_quote, call_id=meta.call_id, model=meta.model, reported_event=result.reported_event,
        )
        if prior_risks:
            classification = classification.model_copy(update=prior_risks)
        await store.record_decision(DecisionRecord(
            claim_id=agg.id, decision_type="classify", model=meta.model,
            prompt=meta.prompt, system_prompt=meta.system,
            output=result.model_dump(), confidence=result.confidence,
            alternatives=[a.model_dump() for a in result.alternatives],
            guardrails={"schema_ok": True, "repaired": meta.repaired, **({"retained_flags": list(prior_risks)} if prior_risks else {}),
                        **meta.trace_refs()},
            tokens_in=meta.tokens_in, tokens_out=meta.tokens_out, latency_ms=meta.latency_ms,
            trace_id=agg.trace_id,
        ))
        used = agg.token_budget_used + meta.tokens_in + meta.tokens_out
        updates = {"classification": classification, "token_budget_used": used}
        agg2 = agg.model_copy(update=updates)
        await _commit(agg2, EventType.CLASSIFIED, line=result.line, peril=result.peril,
                      severity=result.severity, confidence=result.confidence,
                      injury_flag=classification.injury_flag, attorney_flag=classification.attorney_flag)
        _check_budget(agg2)
        return updates

    async def investigate(agg: ClaimAggregate) -> dict[str, Any]:
        """Read-only (T0) tools gather routing inputs: policy, coverage (RAG-
        grounded), estimate, history, duplicates (exact + semantic), weather, and
        a fraud score. Tolerant of missing data; sets a degraded flag if a fraud
        control is down."""
        coverage = Coverage()
        policy_status = PolicyStatus.UNKNOWN
        active_at_loss: bool | None = None
        policy_id = agg.policy_id
        amount_est = agg.financials.amount_est
        loss_date = agg.extraction.fields.get("loss_date", "")
        peril = agg.classification.peril or "other"
        degraded = get_settings().fraud_controls_degraded
        spent = 0  # LLM tokens spent in this node (counts toward the claim budget)
        policy_coverages: list[PolicyCoverage] = []
        endorsements: list[str] = []
        applicable_code: str | None = None

        # Check the proposed cause independently before a peril-specific search,
        # pricing table or policy lookup can lend an inferred label authority.
        narrative_implausible = False
        cause = CauseVerification()
        classification = agg.classification
        if deps.ground_coverage or getattr(deps.planner, "supports_offline_narrative", False):
            account = agg.current_account
            if agg.team_mode and agg.team_exposure_reply is not None:
                account += f"\nClaimant follow-up about vehicle exposure during the storm: {agg.team_exposure_reply}"
            try:
                reply = agg.cause_replies[-1] if agg.cause_replies else ""
                na, na_meta = await assess_narrative(deps.planner, account, peril=peril, latest_reply=reply,
                                                     event_sink=model_events(agg))
                spent += na_meta.tokens_in + na_meta.tokens_out
                cause = verify_cause(na, account, na_meta.call_id, latest_reply=reply)
                # The narrative reviewer is independent of the classifier. Authorship
                # and intent can only be grounded in the claimant's own words.
                source = reply or (agg.claimant_statement if agg.photo_note is not None else agg.fnol_text)
                cause = reconcile_intent(cause, classification, na, source=source, reported_event=na.reported_event,
                                         question=na.question, live=na_meta.call_id is not None, reviewer_model=na_meta.model)
                narrative_implausible = cause.status == "incoherent" and bool(cause.evidence_quote)
                if not na.peril_supported or not cause.evidence_quote or cause.status in {"unsupported", "exclusion_review"}:
                    peril = "other"
                    classification = classification.model_copy(update={"peril": peril})
                await store.record_decision(DecisionRecord(
                    claim_id=agg.id, decision_type="action", model=na_meta.model,
                    prompt=na_meta.prompt, system_prompt=na_meta.system,
                    output={"task": "narrative", **na.model_dump(), "provisional_peril": agg.classification.peril,
                            "accepted_peril": peril}, confidence=na.coherence,
                    guardrails={"narrative_implausible": narrative_implausible,
                                "cause_verification": cause.model_dump(), **na_meta.trace_refs()},
                    tokens_in=na_meta.tokens_in, tokens_out=na_meta.tokens_out,
                    latency_ms=na_meta.latency_ms, trace_id=agg.trace_id))
            except EscalateToHuman:
                cause = CauseVerification(status="unavailable", reason=UNAVAILABLE)

        if agg.policy_number:
            pol = await deps.executor.execute(
                None, "policy_lookup", {"policy_number": agg.policy_number},
                claim_id=agg.id, trace_id=agg.trace_id)
            if pol.ok and pol.data:
                policy_id = pol.data["policy_id"]
                policy_status = PolicyStatus(pol.data["status"])
                policy_coverages = [PolicyCoverage.model_validate(c) for c in pol.data.get("coverages", [])]
                endorsements = pol.data.get("endorsements", [])
                cov = await deps.executor.execute(
                    None, "coverage_check",
                    {"policy_id": policy_id, "peril": peril, "loss_date": loss_date,
                     "fields": agg.extraction.fields},
                    claim_id=agg.id, trace_id=agg.trace_id)
                if cov.ok and cov.data:
                    coverage = Coverage.model_validate(cov.data)
                    applicable_code = coverage.applicable_coverage
                    active_at_loss = "POLICY_INACTIVE" not in coverage.exclusions_triggered
                else:
                    raise EscalateToHuman("COVERAGE_UNAVAILABLE", "The policy coverage check failed.")
            elif pol.error and pol.error.code == "POLICY_NOT_FOUND":
                degraded = True
            else:
                raise EscalateToHuman("POLICY_UNAVAILABLE", "The policy lookup failed.")

        if cause.payment_held:
            amount_est = None
        else:
            est = await deps.executor.execute(
                None, "repair_cost_estimator", {"line": peril, "damage_items": [{"part": peril}]},
                claim_id=agg.id, trace_id=agg.trace_id)
            if not est.ok or not est.data:
                raise EscalateToHuman("ESTIMATE_UNAVAILABLE", "A repair estimate could not be obtained.")
            amount_est = est.data["total"]

        # Weather corroboration for weather perils (mock NOAA).
        if peril in {"hail", "weather", "wind", "flood", "storm"}:
            wx = await deps.executor.execute(
                None, "weather_event_verify",
                {"peril": peril, "date": loss_date,
                 "location": agg.extraction.fields.get("loss_location", "")},
                claim_id=agg.id, trace_id=agg.trace_id)
            if not wx.ok or (wx.data and wx.data.get("degraded")):
                degraded = True

        # ── RAG-grounded coverage determination + citation enforcement (thesis 8)
        search: dict[str, Any] = {"query": f"{peril} coverage policy status {policy_status.value}", "k": 5}
        if cause.status == "exclusion_review":
            search = {"query": "intentional acts by the insured burden of evidence for an exclusion",
                      "k": 5, "document_ids": ["G-EXCL-GENERAL"]}
        gs = await deps.executor.execute(None, "guideline_search", search, claim_id=agg.id, trace_id=agg.trace_id)
        chunks = (gs.data or {}).get("chunks", [])
        if cause.status == "exclusion_review":
            clause = [c["id"] for c in chunks if c.get("id") == "G-EXCL-GENERAL#c0"]
            cause = cause.model_copy(update={"policy_citations": clause, "policy_retrieval_tool_call_id": gs.record_id})
            coverage = Coverage(covered=None, citations=clause, rationale=cause.reason)
        elif chunks and policy_id and deps.ground_coverage and not cause.payment_held:
            det, meta = await determine_coverage(
                deps.planner,
                query=(
                    f"Loss peril '{peril}' on policy {policy_id}, status "
                    f"{policy_status.value} today, loss date {loss_date or 'unknown'}. "
                    f"Policy in force at the loss date: {active_at_loss}. Use status at loss.\n"
                    f"Policy coverages carried: {[c.code for c in policy_coverages] or 'unknown'}.\n"
                    f"Rules pre-screen: covered={coverage.covered}, "
                    f"applicable_coverage={coverage.applicable_coverage}, "
                    f"exclusions={coverage.exclusions_triggered}.\n"
                    "Confirm the determination and cite the governing guideline chunk id(s)."
                ),
                chunks=chunks, event_sink=model_events(agg, gs.record_id))
            prescreen = coverage.covered
            grounded, guardrails = apply_citation_floor(det, {c["id"] for c in chunks})
            if coverage.covered is not None and grounded.covered != coverage.covered:
                guardrails["policy_disagreement"] = True
                coverage = coverage.model_copy(update={"confidence": min(0.5, grounded.confidence),
                                                       "citations": grounded.citations})
            else:
                coverage = grounded
            spent += meta.tokens_in + meta.tokens_out
            await store.record_decision(DecisionRecord(
                claim_id=agg.id, decision_type="action", model=meta.model,
                prompt=meta.prompt, system_prompt=meta.system,
                output={**det.model_dump(), "task": "coverage", "prescreen_covered": prescreen,
                        "accepted_coverage": coverage.model_dump()}, confidence=coverage.confidence,
                citations=grounded.citations, guardrails={**guardrails, **meta.trace_refs(gs.record_id)},
                tokens_in=meta.tokens_in, tokens_out=meta.tokens_out,
                latency_ms=meta.latency_ms, trace_id=agg.trace_id))
        elif chunks and coverage.covered is not None and not coverage.citations:
            # offline grounding: attach the top retrieved chunk as a citation chip
            coverage = coverage.model_copy(update={"citations": [chunks[0]["id"]]})
        elif deps.ground_coverage and policy_id and not chunks:
            coverage = coverage.model_copy(update={"confidence": min(0.5, coverage.confidence)})

        # ── fraud: history → exact + semantic duplicate → rules scan
        history = await deps.executor.execute(
            None, "claim_history", {"claimant_id": agg.claimant_id or "unknown"},
            claim_id=agg.id, trace_id=agg.trace_id)
        h = history.data or {}
        dup = await deps.executor.execute(
            None, "duplicate_claim_check",
            {"claim_id": agg.id, "claimant_id": agg.claimant_id or "unknown",
             "peril": peril, "loss_date": loss_date, "narrative": agg.current_account},
            claim_id=agg.id, trace_id=agg.trace_id)
        exact = (dup.data or {}).get("exact_matches", [])
        semantic = (dup.data or {}).get("semantic_matches", [])
        if not history.ok or not dup.ok or (dup.data or {}).get("degraded"):
            degraded = True
        narrative_sim = max((m["similarity"] for m in semantic), default=0.0)
        scan = await deps.executor.execute(
            None, "fraud_signal_scan",
            {"claim_id": agg.id, "prior_count_24m": h.get("count_24m", 0),
             "exact_duplicate": bool(exact), "narrative_similarity": narrative_sim,
             "narrative_implausible": narrative_implausible,
             "first_seen": h.get("first_seen", False),
             "recent_coverage_increase": h.get("recent_coverage_increase", False)},
            claim_id=agg.id, trace_id=agg.trace_id)
        fraud_score = (scan.data or {}).get("score", 0.0)
        fraud_signals = (scan.data or {}).get("signals", [])
        if not scan.ok:
            degraded = True

        calculation = None
        if cause.payment_held and (active_at_loss is not False or cause.status == "exclusion_review"):
            coverage = Coverage(covered=None, confidence=0.0, citations=cause.policy_citations, rationale=cause.reason)
        if coverage.covered is True:
            terms = next((c for c in policy_coverages if c.code == applicable_code), None)
            if terms is None or amount_est is None:
                raise EscalateToHuman("COVERAGE_TERMS_UNAVAILABLE", "The payable amount requires verified policy terms.")
            calculation = PayoutCalculation.calculate(
                amount_est, peril, terms.code, terms.deductible, terms.limit, endorsements)
        fin = agg.financials.model_copy(update={"amount_est": amount_est, "payout_calculation": calculation})
        dup_refs = exact + [m["claim_id"] for m in semantic]
        updates = {
            "coverage": coverage, "policy_status": policy_status, "policy_id": policy_id,
            "cause_verification": cause, "classification": classification,
            "policy_active_at_loss": active_at_loss,
            "financials": fin, "fraud_score": fraud_score, "fraud_signals": fraud_signals,
            "state": ClaimState.TRIAGE,
            "open_questions": [f"duplicate of {m}" for m in dup_refs],
            "duplicate_hard_match": bool(exact),
            "degraded": degraded,
            "token_budget_used": agg.token_budget_used + spent,
        }
        agg2 = agg.model_copy(update=updates)
        await _commit(agg2, EventType.INVESTIGATED,
                      covered=coverage.covered, amount_est=amount_est, fraud_score=fraud_score,
                      payout_calculation=calculation.model_dump() if calculation else None,
                      policy_status=policy_status.value, active_at_loss=active_at_loss, duplicates=dup_refs,
                      citations=coverage.citations, degraded=degraded,
                      coverage_confidence=coverage.confidence, coverage_rationale=coverage.rationale,
                      fraud_signals=fraud_signals, policy_id=policy_id, cause_verification=cause.model_dump(),
                      accepted_peril=peril)
        if degraded:
            await _commit(agg2, EventType.DEGRADED_MODE, reason="fraud_control_unavailable")
        _check_budget(agg2)
        return updates

    def governing_rule(agg: ClaimAggregate) -> RoutingDecision:
        present_conf = [agg.extraction.field_confidence.get(k, 1.0)
                        for k in REQUIRED_INTAKE_FIELDS if k in agg.extraction.fields]
        inp = RouterInput(
            completeness=agg.extraction.completeness,
            min_field_confidence=min(present_conf) if present_conf else 1.0,
            policy_known=agg.policy_status != PolicyStatus.UNKNOWN,
            policy_active=agg.policy_active_at_loss if agg.policy_active_at_loss is not None
                          else agg.policy_status == PolicyStatus.ACTIVE,
            coverage_covered=agg.coverage.covered,
            coverage_confidence=agg.coverage.confidence,
            clear_exclusion=bool(agg.coverage.exclusions_triggered),
            exclusion_confidence=agg.coverage.confidence if agg.coverage.exclusions_triggered else 0.0,
            fraud_score=agg.fraud_score,
            severity=agg.classification.severity or 3,
            amount_est=agg.financials.amount_est or 0.0,
            net_payable=agg.financials.payout_calculation.net_payable if agg.financials.payout_calculation else None,
            classification_confidence=agg.classification.confidence,
            injury_flag=agg.classification.injury_flag,
            attorney_flag=agg.classification.attorney_flag,
            duplicate_hard_match=agg.duplicate_hard_match,
            cause_verification_hold=agg.cause_verification.payment_held,
            insured_intent_review=agg.cause_verification.status == "exclusion_review",
            can_clarify_cause=(agg.cause_verification.status in {"incoherent", "unsupported"}
                and bool(agg.cause_verification.question) and len(agg.cause_replies) < settings.max_replans
                and (not agg.cause_replies or agg.cause_verification.answer_disposition != "unknown_to_claimant")),
        )
        return route(inp, deps.routing_config)

    async def coverage_specialist(agg: ClaimAggregate) -> dict[str, Any]:
        return await team.specialist(agg, "coverage")

    async def investigation_specialist(agg: ClaimAggregate) -> dict[str, Any]:
        return await team.specialist(agg, "investigation")

    async def claims_manager(agg: ClaimAggregate) -> dict[str, Any]:
        updates = await team.manager(agg, governing_rule(agg))
        _check_budget(agg.model_copy(update=updates))
        return updates

    async def route_node(agg: ClaimAggregate) -> dict[str, Any]:
        decision = governing_rule(agg)
        workflow = decision.workflow
        rule_id = decision.rule_id
        rationale = decision.rationale
        spent = 0

        # A team may ask for missing exposure evidence. R-06 alone delegates
        # the choice between adjudication and an SIU referral to the model.
        team_trace = {}
        if agg.team_mode:
            finding = agg.team_manager
            team_trace = {"manager_call_id": finding["call_id"], "governing_rule_id": decision.rule_id}
            if decision.rule_id == "R-CAUSE-ASK":
                rationale = finding["summary"]
            elif finding["action"] == "clarify":
                workflow, rule_id, rationale = Workflow.W4, "R-TEAM-CLARIFY", finding["summary"]
            elif decision.needs_tiebreak:
                workflow, rationale = Workflow(finding["recommendation"]), finding["summary"]
            elif finding.get("review_required") and workflow == Workflow.W1:
                workflow, rule_id, rationale = Workflow.W2, "R-TEAM-REVIEW", finding["summary"]
        elif decision.needs_tiebreak and deps.ground_coverage:
            gs = await deps.executor.execute(
                None, "guideline_search", {"query": "fraud screening indicators", "k": 4},
                claim_id=agg.id, trace_id=agg.trace_id)
            tb, meta = await decide_tiebreak(
                deps.planner,
                context=f"fraud_score={agg.fraud_score}, signals={agg.fraud_signals}",
                chunks=(gs.data or {}).get("chunks", []), event_sink=model_events(agg, gs.record_id))
            workflow = Workflow(tb.workflow)
            rule_id = "R-06"
            rationale = f"tiebreak -> {tb.workflow}: {tb.rationale}"
            spent += meta.tokens_in + meta.tokens_out
            await store.record_decision(DecisionRecord(
                claim_id=agg.id, decision_type="tiebreak", model=meta.model,
                prompt=meta.prompt, system_prompt=meta.system,
                output=tb.model_dump(), confidence=tb.confidence,
                guardrails=meta.trace_refs(gs.record_id),
                alternatives=[a.model_dump() for a in tb.alternatives],
                tokens_in=meta.tokens_in, tokens_out=meta.tokens_out,
                latency_ms=meta.latency_ms, trace_id=agg.trace_id))

        # Degraded fraud control: never STP — cap W1 at W2 (thesis 7).
        if agg.degraded and workflow == Workflow.W1:
            workflow = Workflow.W2
            rule_id = "R-DEGRADED"
            rationale = "fraud control degraded -> cap at W2 (no straight-through)"

        await store.record_decision(DecisionRecord(
            claim_id=agg.id, decision_type="route", rule_id=rule_id, config_version=deps.config_version,
            output={**decision.model_dump(), "workflow": workflow.value, "rule_id": rule_id, "rationale": rationale},
            guardrails={"needs_tiebreak": decision.needs_tiebreak, "degraded": agg.degraded, **team_trace},
            trace_id=agg.trace_id))

        updates = {
            "workflow": workflow, "rule_id": rule_id,
            "config_version": deps.config_version, "state": ClaimState.PLANNING,
            "token_budget_used": agg.token_budget_used + spent,
        }
        agg2 = agg.model_copy(update=updates)
        await _commit(agg2, EventType.ROUTED, workflow=workflow.value, rule_id=rule_id,
                      rationale=rationale, inputs=decision.inputs, **team_trace)
        _check_budget(agg2)
        return updates

    # ── W1 straight-through ────────────────────────────────────────────────────
    async def w1_execute(agg: ClaimAggregate) -> dict[str, Any]:
        if hold := await claim_payment_hold(store, agg):
            raise EscalateToHuman("CAUSE_VERIFICATION", hold["reason"])
        ceiling = deps.routing_config.auto_pay_ceiling
        calculation = agg.financials.payout_calculation
        if not calculation or calculation.net_payable <= 0:
            raise EscalateToHuman("PAYABLE_UNVERIFIED", "A positive policy-adjusted amount is required for automatic payment.")
        amount = calculation.net_payable
        await _commit(agg.model_copy(update={"state": ClaimState.EXECUTING}),
                      EventType.EXECUTING, plan=["reserve_set", "payment_execute", "customer_comm_send"])
        await required_action(agg, Workflow.W1, "reserve_set",
            {"claim_id": agg.id, "amount": amount, "rationale": "Policy-adjusted repair payment",
             "idempotency_key": f"{agg.id}-rsv-1"})
        gate = PaymentAuthorization(policy_gate_ref=f"W1-T0-ceiling-{int(ceiling)}")
        pay = await screened_payment(agg, Workflow.W1, amount, gate)
        if not pay.ok:
            # Compensation (saga): restore the reserve, park for human review.
            reason = pay.error.code if pay.error else "PAYMENT_FAILED"
            fin = agg.financials.model_copy(update={"reserve": 0.0, "paid": 0.0})
            updates = {"financials": fin, "state": ClaimState.REVIEW_PENDING, "reason_code": reason}
            await _commit(agg.model_copy(update=updates), EventType.COMPENSATED,
                          reason=reason, restored_reserve=amount)
            return updates
        await deps.executor.execute(Workflow.W1, "customer_comm_send",
            {"claim_id": agg.id, "template_id": "settlement_paid", "mode": "draft",
             "merge_fields": {"holder": agg.claimant_id or "claimant", "amount": amount, "method": "ACH"}},
            claim_id=agg.id, trace_id=agg.trace_id)
        fin = agg.financials.model_copy(update={"reserve": amount, "paid": amount})
        # Financials persist with the SETTLED event in settle (thesis 5).
        return {"financials": fin, "state": ClaimState.EXECUTING}

    async def settle(agg: ClaimAggregate) -> dict[str, Any]:
        updates = {"state": ClaimState.SETTLEMENT}
        await _commit(agg.model_copy(update=updates), EventType.SETTLED, paid=agg.financials.paid)
        return updates

    async def close(agg: ClaimAggregate) -> dict[str, Any]:
        updates = {"state": ClaimState.CLOSED}
        await _commit(agg.model_copy(update=updates), EventType.CLOSED)
        return updates

    # ── W2 standard adjudication (human approval via interrupt) ────────────────
    async def w2_propose(agg: ClaimAggregate) -> dict[str, Any]:
        appr_id = approval_id_for(agg.id)
        deny = agg.coverage.covered is False or agg.rule_id == "R-02"
        calculation = agg.financials.payout_calculation
        updates: dict[str, Any] = {"state": ClaimState.REVIEW_PENDING}
        action: dict[str, Any]
        if deny:
            letter, meta = await draft_letter(
                deps.planner, claim_id=agg.id, kind="claim denial",
                context=agg.coverage.rationale or "Policy not in force on the loss date.",
                event_sink=model_events(agg))
            await store.record_decision(DecisionRecord(
                claim_id=agg.id, decision_type="action", model=meta.model, prompt=meta.prompt,
                system_prompt=meta.system, output={"task": "letter", **letter.model_dump()},
                citations=agg.coverage.citations, tokens_in=meta.tokens_in, tokens_out=meta.tokens_out,
                latency_ms=meta.latency_ms, guardrails={"draft": True, "repaired": meta.repaired, **meta.trace_refs()},
                trace_id=agg.trace_id))
            await required_action(agg, Workflow.W2, "customer_comm_send",
                {"claim_id": agg.id, "template_id": "free_text", "mode": "draft",
                 "merge_fields": {"body": letter.body}})
            action = {"type": "deny", "reason": agg.coverage.rationale,
                      "letter_subject": letter.subject, "letter_body": letter.body}
            updates["token_budget_used"] = agg.token_budget_used + meta.tokens_in + meta.tokens_out
        elif calculation and calculation.net_payable == 0:
            action = {"type": "close_without_payment", "amount": 0.0,
                      "reason": "The covered repair has no payable balance after applying the policy terms."}
        elif calculation:
            if hold := await claim_payment_hold(store, agg):
                raise EscalateToHuman("CAUSE_VERIFICATION", hold["reason"])
            amount = calculation.net_payable
            await required_action(agg, Workflow.W2, "reserve_set",
                {"claim_id": agg.id, "amount": amount, "rationale": "W2 proposed payout",
                 "idempotency_key": f"{agg.id}-rsv-1"})
            updates["financials"] = agg.financials.model_copy(update={"reserve": amount})
            action = {"type": "pay", "amount": amount, "payee_id": agg.claimant_id}
        else:
            raise EscalateToHuman("PAYABLE_UNVERIFIED", "A payment proposal requires verified policy terms.")

        action["payout_calculation"] = calculation.model_dump() if calculation else None
        agg2 = agg.model_copy(update=updates)
        _check_budget(agg2)
        await store.create_approval(ApprovalRecord(
            id=appr_id, claim_id=agg.id, requested_action=action, risk_tier=2,
            confidence=agg.confidence, evidence_refs=[s.get("code") for s in agg.fraud_signals],
            sla_at=None,
        ))
        await _commit(agg2, EventType.APPROVAL_REQUESTED, approval_id=appr_id, action=action)
        return updates

    async def w2_await(agg: ClaimAggregate) -> dict[str, Any]:
        appr_id = approval_id_for(agg.id)
        # interrupt() pauses here; the checkpointer persists state. The resolve
        # endpoint resumes with Command(resume={resolution, delta, ...}).
        resume: dict[str, Any] = interrupt({"approval_id": appr_id, "claim_id": agg.id})
        appr = await store.get_approval(appr_id)
        if not appr or appr.get("status") != "pending":
            raise InvalidResume("The proposal has already been resolved.")
        action = appr["requested_action"]
        validate_resolution(action, resume)
        resolution = resume["resolution"]
        if action.get("type") == "pay" and resolution in {"approve", "modify"}:
            if hold := await claim_payment_hold(store, agg, appr.get("evidence_refs")):
                raise InvalidResume(hold["reason"])
        delta = resume.get("delta")
        resolved = await store.resolve_approval(
            appr_id, resolution=resolution, delta=delta,
            reason_code=resume.get("reason_code"), resolved_by=resume.get("resolved_by"))
        if not resolved:
            raise InvalidResume("The proposal has already been resolved.")
        response = {"resolution": resolution, "delta": delta, "reason_code": resume.get("reason_code"),
                    "resolved_by": resume.get("resolved_by"), "approval_id": appr_id}

        if resolution == "reject":
            await required_action(agg, Workflow.W2, "escalate_to_human",
                {"claim_id": agg.id, "reason_code": "REJECTED", "risk_tier": 2,
                 "summary": "Approver rejected the agent's proposal"})
            if agg.financials.reserve:
                await required_action(agg, Workflow.W2, "reserve_set",
                    {"claim_id": agg.id, "amount": 0.0, "rationale": "Adjuster rejected the proposed payment.",
                     "idempotency_key": f"{agg.id}-rsv-resolution"})
            updates: dict[str, Any] = {"state": ClaimState.ESCALATED,
                                       "financials": agg.financials.model_copy(update={"reserve": 0.0}),
                                       "reason_code": "APPROVAL_REJECTED"}
            await _commit(agg.model_copy(update=updates), EventType.APPROVAL_RESOLVED,
                          **response)
            await _commit(agg.model_copy(update=updates), EventType.ESCALATED,
                          queue="ops", reason="APPROVAL_REJECTED")
            return updates

        if action.get("type") == "deny":
            auth = PaymentAuthorization(approval_ref=appr_id)  # gate the T2 send
            await required_action(agg, Workflow.W2, "customer_comm_send",
                {"claim_id": agg.id, "template_id": "free_text", "mode": "send",
                 "authorization": auth, "merge_fields": {"body": action.get("letter_body", "")}})
            updates = {"state": ClaimState.DENIED, "reason_code": "DENIED_AFTER_REVIEW"}
            await _commit(agg.model_copy(update=updates), EventType.APPROVAL_RESOLVED,
                          **response)
            await _commit(agg.model_copy(update=updates), EventType.DENIED,
                          reason=action.get("reason"))
            return updates

        if action.get("type") == "close_without_payment":
            updates = {"state": ClaimState.CLOSED, "reason_code": "NO_PAYABLE_BALANCE"}
            await _commit(agg.model_copy(update=updates), EventType.APPROVAL_RESOLVED, **response)
            await _commit(agg.model_copy(update=updates), EventType.CLOSED, paid=0.0, reason="NO_PAYABLE_BALANCE")
            return updates

        # pay (approve or modify)
        amount = float(
            (delta or {}).get("amount", action.get("amount", 0.0))
            if resolution == "modify" else action.get("amount", 0.0)
        )
        if amount != agg.financials.reserve:
            await required_action(agg, Workflow.W2, "reserve_set",
                {"claim_id": agg.id, "amount": amount, "rationale": "Adjuster approved an amended payment.",
                 "idempotency_key": f"{agg.id}-rsv-resolution"})
        auth = PaymentAuthorization(approval_ref=appr_id)
        pay = await screened_payment(agg, Workflow.W2, amount, auth)
        if not pay.ok:
            # Compensation: restore reserve, return to review (payment unresolved).
            reason = pay.error.code if pay.error else "PAYMENT_FAILED"
            fin = agg.financials.model_copy(update={"reserve": 0.0, "paid": 0.0})
            updates = {"state": ClaimState.REVIEW_PENDING, "financials": fin, "reason_code": reason}
            await _commit(agg.model_copy(update=updates), EventType.APPROVAL_RESOLVED,
                          **response)
            await _commit(agg.model_copy(update=updates), EventType.COMPENSATED,
                          reason=reason, restored_reserve=amount)
            return updates
        fin = agg.financials.model_copy(update={"reserve": amount, "paid": amount})
        updates = {"state": ClaimState.SETTLEMENT, "financials": fin}
        await _commit(agg.model_copy(update=updates), EventType.APPROVAL_RESOLVED,
                      **response, amount=amount)
        await _commit(agg.model_copy(update=updates), EventType.SETTLED, paid=fin.paid)
        return updates

    # ── W3 fraud (SIU) — no payment edge ───────────────────────────────────────
    async def w3_fraud(agg: ClaimAggregate) -> dict[str, Any]:
        summary = {
            "R-00": "A mandatory duplicate or screening match requires SIU review.",
            "R-06": "The assessment of an ambiguous risk profile recommends SIU review.",
        }.get(agg.rule_id or "", "The recorded risk score exceeds the SIU threshold.")
        evidence = [s["code"] for s in agg.fraud_signals if s.get("code")]
        if agg.team_mode:
            evidence.extend(agg.team_manager.get("evidence_refs", []))
        await required_action(agg, Workflow.W3, "escalate_to_human",
            {"claim_id": agg.id, "reason_code": "W3", "risk_tier": 2,
             "summary": summary, "evidence_refs": evidence})
        updates = {"state": ClaimState.ESCALATED, "reason_code": "FRAUD_SIU"}
        await _commit(agg.model_copy(update=updates), EventType.ESCALATED, queue="siu",
                      fraud_score=agg.fraud_score, signals=agg.fraud_signals)
        return updates

    # ── W5 high-severity escalation ────────────────────────────────────────────
    async def w5_escalate(agg: ClaimAggregate) -> dict[str, Any]:
        reason = {"R-POLICY": "POLICY_VERIFICATION", "R-CAUSE": "CAUSE_VERIFICATION",
                  "R-INTENT": "INTENT_COVERAGE_REVIEW"}.get(
            agg.rule_id or "", "HIGH_SEVERITY")
        summary = (agg.cause_verification.reason if reason in {"CAUSE_VERIFICATION", "INTENT_COVERAGE_REVIEW"}
                   else "The file requires review by a senior adjuster.")
        evidence = agg.cause_verification.policy_citations if agg.rule_id == "R-INTENT" else agg.coverage.citations
        await required_action(agg, Workflow.W5, "escalate_to_human",
            {"claim_id": agg.id, "reason_code": "W5", "risk_tier": 2,
             "summary": summary,
             "evidence_refs": evidence})
        updates = {"state": ClaimState.ESCALATED, "reason_code": reason}
        await _commit(agg.model_copy(update=updates), EventType.ESCALATED, queue="senior_adjuster",
                      reason=reason, summary=summary, policy_citations=evidence if agg.rule_id == "R-INTENT" else [],
                      policy_retrieval_tool_call_id=agg.cause_verification.policy_retrieval_tool_call_id,
                      severity=agg.classification.severity, injury_flag=agg.classification.injury_flag,
                      attorney_flag=agg.classification.attorney_flag, coverage_confidence=agg.coverage.confidence)
        return updates

    # ── W4 information request loop ────────────────────────────────────────────
    async def w4_request(agg: ClaimAggregate) -> dict[str, Any]:
        doc_types = requested_facts(agg)
        await required_action(agg, Workflow.W4, "document_request_create",
            {"claim_id": agg.id, "doc_types": doc_types, "due_days": 14})
        updates = {"state": ClaimState.INFO_PENDING}
        clarification = ({"field": EXPOSURE_FIELD, "question": agg.team_manager["question"]}
                         if agg.team_mode and agg.rule_id == "R-TEAM-CLARIFY" else {})
        if agg.rule_id == "R-CAUSE-ASK":
            question = agg.team_manager.get("question") if agg.team_mode else agg.cause_verification.question
            question_source = agg.team_manager.get("question_source") if agg.team_mode else agg.cause_verification.question_source
            clarification = {"field": "loss_cause", "question": question, "question_source": question_source}
        await _commit(agg.model_copy(update=updates), EventType.PARKED, state="INFO_PENDING",
                      workflow="W4", reason="awaiting_clarification" if clarification else "awaiting_documents",
                      doc_types=doc_types, **clarification)
        return updates

    async def w4_await(agg: ClaimAggregate) -> dict[str, Any]:
        resume: dict[str, Any] = interrupt(
            {"claim_id": agg.id, "awaiting": requested_facts(agg)})
        provided = {k: v.strip() for k, v in resume.get("fields", {}).items()
                    if k in requested_facts(agg) and isinstance(v, str) and v.strip()}
        replans = agg.replan_count + 1
        cause_replans = len(agg.cause_replies) + int("loss_cause" in provided)
        administrative_replans = replans - cause_replans
        if max(cause_replans, administrative_replans) > settings.max_replans:
            updates = {"state": ClaimState.ESCALATED, "reason_code": "REPLAN_LIMIT",
                       "replan_count": replans}
            await _commit(agg.model_copy(update=updates), EventType.REPLAN_LIMIT, count=replans)
            return updates
        new_fields = {**agg.extraction.fields, **provided}
        completeness, missing = assess_completeness(new_fields)
        extraction = Extraction(
            fields=new_fields,
            field_confidence={**agg.extraction.field_confidence, **dict.fromkeys(provided, 1.0)},
            missing_required=missing, completeness=completeness,
        )
        updates = {
            "extraction": extraction, "replan_count": replans, "state": ClaimState.TRIAGE,
            "policy_number": provided.get("policy_number") or agg.policy_number,
        }
        if agg.team_mode and EXPOSURE_FIELD in provided:
            updates["team_exposure_reply"] = provided[EXPOSURE_FIELD]
        if "loss_cause" in provided:
            updates["cause_replies"] = [*agg.cause_replies, provided["loss_cause"]]
        await _commit(agg.model_copy(update=updates), EventType.DOCUMENT_RECEIVED,
                      provided=list(provided), fields=provided, missing=missing, completeness=completeness,
                      replan=replans, cause_replans=cause_replans, administrative_replans=administrative_replans)
        return updates

    # ── routing edges ──────────────────────────────────────────────────────────
    def after_route(agg: ClaimAggregate) -> str:
        return {
            Workflow.W1: "w1_execute", Workflow.W2: "w2_propose", Workflow.W3: "w3_fraud",
            Workflow.W4: "w4_request", Workflow.W5: "w5_escalate",
        }.get(agg.workflow or Workflow.W2, "w2_propose")

    def after_w1(agg: ClaimAggregate) -> str:
        # Compensated (payment blocked/failed) → parked for review, not settled.
        return "settle" if agg.state == ClaimState.EXECUTING else END

    def after_w2(agg: ClaimAggregate) -> str:
        return "close" if agg.state == ClaimState.SETTLEMENT else END

    def after_w4(agg: ClaimAggregate) -> str:
        if agg.state != ClaimState.TRIAGE:
            return END
        return "classify" if agg.rule_id == "R-CAUSE-ASK" else "investigate"

    def after_investigation(agg: ClaimAggregate) -> str | list[str]:
        return ["coverage_specialist", "investigation_specialist"] if agg.team_mode else "route"

    g: Any = StateGraph(ClaimAggregate)
    for name, fn in [
        ("intake", intake), ("extract", extract), ("classify", classify),
        ("investigate", investigate), ("coverage_specialist", coverage_specialist),
        ("investigation_specialist", investigation_specialist), ("claims_manager", claims_manager),
        ("route", route_node), ("w1_execute", w1_execute),
        ("settle", settle), ("close", close), ("w2_propose", w2_propose), ("w2_await", w2_await),
        ("w3_fraud", w3_fraud), ("w5_escalate", w5_escalate), ("w4_request", w4_request),
        ("w4_await", w4_await),
    ]:
        g.add_node(name, fn)

    g.add_edge(START, "intake")
    g.add_edge("intake", "extract")
    g.add_edge("extract", "classify")
    g.add_edge("classify", "investigate")
    g.add_conditional_edges("investigate", after_investigation,
                            {name: name for name in ("coverage_specialist", "investigation_specialist", "route")})
    g.add_edge(["coverage_specialist", "investigation_specialist"], "claims_manager")
    g.add_edge("claims_manager", "route")
    g.add_conditional_edges("route", after_route, {
        "w1_execute": "w1_execute", "w2_propose": "w2_propose", "w3_fraud": "w3_fraud",
        "w4_request": "w4_request", "w5_escalate": "w5_escalate",
    })
    g.add_conditional_edges("w1_execute", after_w1, {"settle": "settle", END: END})
    g.add_edge("settle", "close")
    g.add_edge("close", END)
    g.add_edge("w2_propose", "w2_await")
    g.add_conditional_edges("w2_await", after_w2, {"close": "close", END: END})
    g.add_edge("w3_fraud", END)
    g.add_edge("w5_escalate", END)
    g.add_edge("w4_request", "w4_await")
    g.add_conditional_edges("w4_await", after_w4, {"investigate": "investigate", "classify": "classify", END: END})
    return g


async def run_claim(
    agg: ClaimAggregate,
    deps: LifecycleDeps,
    *,
    checkpointer: Any | None = None,
    thread_id: str | None = None,
    emit_received: bool = True,
) -> ClaimAggregate:
    """Compile + run the lifecycle for one claim. Returns the aggregate at the
    first interrupt (REVIEW_PENDING / INFO_PENDING) or at a terminal state.
    Catches EscalateToHuman → ESCALATED. Commits the RECEIVED transition
    (event-backed) up front unless the caller already did (emit_received=False)."""
    if agg.trace_id is None:
        agg = agg.model_copy(update={"trace_id": f"trc_{uuid.uuid4().hex[:10]}"})
    if emit_received:
        await deps.store.commit_transition(
            agg.model_copy(update={"state": ClaimState.RECEIVED}),
            claim_event(agg.id, EventType.RECEIVED, component="executor",
                        data={"fnol_chars": len(agg.fnol_text), "fnol_text": agg.fnol_text,
                              "intake_fields": agg.intake_fields, "team_mode": agg.team_mode}, trace_id=agg.trace_id))
    app: Any = build_lifecycle_graph(deps).compile(checkpointer=checkpointer)
    config = {"configurable": {"thread_id": thread_id or agg.id}}
    try:
        final = await app.ainvoke(agg, config)
        return ClaimAggregate.model_validate(final)
    except Exception as exc:
        if checkpointer is not None:
            with suppress(Exception):
                agg = ClaimAggregate.model_validate((await app.aget_state(config)).values)
        return await _record_escalation(agg, deps, exc)


async def resume_claim(
    deps: LifecycleDeps,
    *,
    checkpointer: Any,
    thread_id: str,
    resume_value: dict[str, Any],
) -> ClaimAggregate:
    """Resume a paused claim (interrupt) with Command(resume=...). The graph
    continues from inside w2_await / w4_await. Works across process restarts when
    the checkpointer is the shared Postgres saver."""
    app: Any = build_lifecycle_graph(deps).compile(checkpointer=checkpointer)
    config = {"configurable": {"thread_id": thread_id}}
    snapshot = await app.aget_state(config)
    expected = "w4_await" if "fields" in resume_value else "w2_await"
    if expected not in snapshot.next or not any(task.interrupts for task in snapshot.tasks):
        raise InvalidResume("The claim is no longer waiting for this action.")
    agg = ClaimAggregate.model_validate(snapshot.values)
    if expected == "w2_await":
        approval = await deps.store.get_approval(approval_id_for(agg.id))
        if not approval or approval.get("status") != "pending":
            raise InvalidResume("The proposal has already been resolved.")
        action = approval["requested_action"]
        validate_resolution(action, resume_value)
        if action.get("type") == "pay" and resume_value.get("resolution") in {"approve", "modify"}:
            if hold := await claim_payment_hold(deps.store, agg, approval.get("evidence_refs")):
                # Reject before delivering Command(resume=...), leaving the
                # original human interrupt available for a valid rejection.
                raise InvalidResume(hold["reason"])
    try:
        final = await app.ainvoke(Command(resume=resume_value), config)
        return ClaimAggregate.model_validate(final)
    except (InvalidResume, InvalidResolution):
        raise
    except Exception as exc:
        with suppress(Exception):
            agg = ClaimAggregate.model_validate((await app.aget_state(config)).values)
        return await _record_escalation(agg, deps, exc)


async def _record_escalation(
    agg: ClaimAggregate, deps: LifecycleDeps, exc: Exception
) -> ClaimAggregate:
    reason = await record_run_failure(deps.store, agg.id, exc, agg.trace_id)
    return agg.model_copy(update={"state": ClaimState.ESCALATED, "reason_code": reason})


class InvalidResume(ValueError):
    """The persisted checkpoint does not accept this action."""


async def record_run_failure(store: ClaimStore, claim_id: str, exc: Exception, trace_id: str | None) -> str:
    reason = exc.reason_code if isinstance(exc, EscalateToHuman) else "PROCESSING_FAILURE"
    message = exc.message if isinstance(exc, EscalateToHuman) else "Processing stopped. An adjuster must review the case."
    await store.escalate_claim(claim_event(claim_id, EventType.ESCALATED, component="executor",
                             data={"reason": reason, "message": message}, trace_id=trace_id))
    return reason
