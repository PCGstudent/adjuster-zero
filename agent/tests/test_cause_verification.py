"""Causation can be clarified on the same thread. Neither a score nor approval is evidence."""

import asyncio
import json
from types import SimpleNamespace

import pytest
from httpx import ASGITransport, AsyncClient
from langgraph.checkpoint.memory import MemorySaver
from pydantic import ValidationError

from adjuster_zero.api import service
from adjuster_zero.domain.aggregate import ClaimAggregate, Classification
from adjuster_zero.domain.events import EventType, claim_event
from adjuster_zero.graph.lifecycle import InvalidResume, approval_id_for, resume_claim, run_claim
from adjuster_zero.main import app
from adjuster_zero.persistence import InMemoryClaimStore
from adjuster_zero.persistence.store import DecisionRecord
from adjuster_zero.planner.narrative import LiveNarrativeAssessment, payment_hold_from_trace

from .claims_sdk import ScriptedProvider, _dependencies

PIANOS = ("Cheguei ao meu carro e estava todo amolgado como se fosse marcas de pedras porque choveram pianos do céu. "
          "Foi ontem dia 9 dezembro em Nova york e a minha apolici é POL-55200")
PARTIAL = "Ainda vou procurar as imagens."
UNKNOWN = "Não sei. Não tenho testemunhas nem imagens para confirmar."
CORRECTION = "Vi a gravação: uma pedra projetada por um camião rachou apenas o meu para-brisas."
RARE = "Durante uma mudança, um piano caiu de uma grua e partiu apenas o meu para-brisas."
Q1 = "O que observou diretamente que possa explicar as marcas no veículo?"
Q2 = "Conseguiu consultar a gravação e identificar o que atingiu o veículo?"


class CausationProvider(ScriptedProvider):
    def __init__(self, *, failure=False, fabricate_quote=False):
        super().__init__()
        self.failure, self.fabricate_quote = failure, fabricate_quote

    async def generate(self, *, config, contents, model):
        schema = config.response_schema.__name__
        if schema == "LiveClaimClassification":
            # Reproduce the original classifier's false hail label.
            peril = "glass" if CORRECTION in contents or RARE in contents else "hail"
            out = {"line": "auto", "peril": peril, "severity": 1, "complexity": "low", "confidence": 0.97,
                   "reported_event": True, "intent_status": "not_indicated", "intent_quote": "", "mechanism_quote": ""}
        elif schema == "LiveNarrativeAssessment":
            if self.failure:
                raise TimeoutError("controlled provider failure")
            correct, rare = CORRECTION in contents, RARE in contents
            quoted = CORRECTION if correct else RARE if rare else "choveram pianos do céu"
            out = {"plausible": correct or rare or self.fabricate_quote, "coherence": 0.99 if correct or rare else 0.10,
                   "peril_supported": correct or rare or self.fabricate_quote,
                   "evidence_quote": "Vi cair granizo diretamente sobre este carro" if self.fabricate_quote else quoted,
                   "answer_disposition": ("provided_facts" if correct else "more_detail_possible" if PARTIAL in contents and UNKNOWN not in contents
                                          else "unknown_to_claimant"),
                   "question": Q2 if PARTIAL in contents else Q1, "reason": "Verificar o que foi observado.",
                   "reported_event": True, "intent_status": "not_indicated", "intent_quote": "", "mechanism_quote": quoted}
        elif schema == "ManagerFinding" and json.loads(contents)["authority"]["must_clarify_loss_cause"]:
            case = json.loads(contents)
            out = {"action": "clarify", "summary": "É necessário esclarecer a causa dos danos.",
                   "question": Q2 if PARTIAL in contents else Q1,
                   "coverage_ref": case["coverage_handoff"]["evidence_refs"][0],
                   "investigation_ref": case["investigation_handoff"]["evidence_refs"][0]}
        else:
            return await super().generate(config=config, contents=contents, model=model)
        self.schemas.append(schema)
        return SimpleNamespace(text=json.dumps(out), usage_metadata=SimpleNamespace(prompt_token_count=51, candidates_token_count=12))


async def _start(provider, *, team=False, report=PIANOS):
    store, saver = InMemoryClaimStore(), MemorySaver()
    deps = await _dependencies(store, provider.client)
    intake = {"loss_date": "2026-12-09", "policy_number": "POL-55200", "loss_location": "Nova york"}
    claim = ClaimAggregate(id="CAUSE-TEST", claimant_id="CLMT-DEMO", fnol_text=report, intake_fields=intake, team_mode=team)
    result = await run_claim(claim, deps, checkpointer=saver)
    return result, store, deps, saver


@pytest.mark.parametrize("team", [False, True])
async def test_literal_report_and_partial_reply_need_specific_questions_then_new_evidence_can_pay(team):
    provider = CausationProvider()
    initial, store, deps, saver = await _start(provider, team=team)
    assert (initial.state, initial.rule_id) == ("INFO_PENDING", "R-CAUSE-ASK"), initial.reason_code
    assert initial.classification.peril == "other" and initial.cause_verification.status == "incoherent"
    assert initial.financials.payout_calculation is None and not store.approvals
    assert not any(t["tool"] in {"weather_event_verify", "reserve_set", "payment_execute"} for t in store.tool_calls)
    first = next(e["data"] for e in store.events if e["type"] == "claim.parked")
    assert first["question"] == Q1 and first["doc_types"] == ["loss_cause"]
    follow = await resume_claim(deps, checkpointer=saver, thread_id=initial.id, resume_value={"fields": {"loss_cause": PARTIAL}})
    assert (follow.state, follow.rule_id) == ("INFO_PENDING", "R-CAUSE-ASK")
    questions = [e["data"]["question"] for e in store.events if e["type"] == "claim.parked"]
    assert questions == [Q1, Q2]
    assert not any(t["tool"] in {"reserve_set", "payment_execute"} for t in store.tool_calls)
    if team:
        handoffs = [e["data"] for e in store.events if e["type"] == "agent.handoff" and e["data"].get("to") == "claimant"]
        assert [(h["agent"], h["round"], h["field"], h["question"]) for h in handoffs] == [
            ("manager", 1, "loss_cause", Q1), ("manager", 2, "loss_cause", Q2)]
    final = await resume_claim(deps, checkpointer=saver, thread_id=initial.id, resume_value={"fields": {"loss_cause": CORRECTION}})
    assert final.fnol_text == PIANOS and final.cause_replies == [PARTIAL, CORRECTION]
    assert (final.id, final.state, final.rule_id, final.classification.peril) == (initial.id, "CLOSED", "R-03", "glass"), final.reason_code
    assert final.cause_verification.evidence_quote == CORRECTION and final.financials.paid == 161.20
    assert sum(t["tool"] == "payment_execute" for t in store.tool_calls) == 1
    assert not payment_hold_from_trace(store.events, store.decisions)


@pytest.mark.parametrize("replies", [[UNKNOWN], [PARTIAL, PARTIAL]])
async def test_inquiry_stops_when_claimant_cannot_help_or_reaches_the_replan_limit(replies):
    claim, store, deps, saver = await _start(CausationProvider())
    for reply in replies:
        claim = await resume_claim(deps, checkpointer=saver, thread_id=claim.id, resume_value={"fields": {"loss_cause": reply}})
    assert (claim.state, claim.rule_id, claim.reason_code) == ("ESCALATED", "R-CAUSE", "CAUSE_VERIFICATION")
    assert len(claim.cause_replies) == len(replies) and not store.approvals
    assert not any(t["tool"] in {"reserve_set", "payment_execute"} for t in store.tool_calls)


async def test_rare_physical_loss_unavailable_screen_and_unverifiable_quote_have_distinct_outcomes():
    rare, *_ = await _start(CausationProvider(), report=RARE)
    assert (rare.cause_verification.status, rare.rule_id, rare.financials.paid) == ("supported", "R-03", 161.20)
    failed, store, *_ = await _start(CausationProvider(failure=True))
    assert (failed.cause_verification.status, failed.rule_id, failed.reason_code) == ("unavailable", "R-CAUSE", "CAUSE_VERIFICATION")
    assert not store.approvals and not any(t["tool"] == "payment_execute" for t in store.tool_calls)
    wrong_quote, *_ = await _start(CausationProvider(fabricate_quote=True))
    assert (wrong_quote.cause_verification.status, wrong_quote.rule_id) == ("unsupported", "R-CAUSE-ASK")


def test_generic_or_empty_initial_question_requests_a_model_repair():
    for question in ("", "O que realmente aconteceu com o seu carro?"):
        with pytest.raises(ValidationError):
            LiveNarrativeAssessment(plausible=False, coherence=0.1, peril_supported=False,
                                    evidence_quote="choveram pianos do céu", question=question, answer_disposition="unknown_to_claimant",
                                    reported_event=True, intent_status="not_indicated", intent_quote="", mechanism_quote="")


async def test_cause_reclassification_preserves_previously_documented_injury_and_attorney():
    store = InMemoryClaimStore()
    deps = await _dependencies(store, CausationProvider().client)
    claim = ClaimAggregate(id="PRIOR-INJURY", claimant_id="CLMT-DEMO", fnol_text=PIANOS, cause_replies=[CORRECTION],
                           classification=Classification(injury_flag=True, attorney_flag=True),
                           intake_fields={"loss_date": "2026-12-09", "policy_number": "POL-55200", "loss_location": "Nova york"})
    end = await run_claim(claim, deps, checkpointer=MemorySaver())
    assert end.classification.injury_flag and end.classification.attorney_flag and end.rule_id == "R-05"
    assert end.financials.paid == 0


def test_generic_legacy_model_pass_or_degraded_weather_does_not_clear_a_documented_cause_hold():
    failed = {"ts": "2026-12-01", "type": "llm.failed", "data": {"task": "narrative"}}
    old_pass = {"ts": "2026-12-02", "output": {"task": "narrative", "plausible": True}}
    general = {"ts": "2026-12-03", "type": "claim.investigated", "data": {"degraded": True}}
    assert payment_hold_from_trace([general], [old_pass]) is None
    assert payment_hold_from_trace([failed, general], [old_pass])["status"] == "unavailable"


@pytest.mark.parametrize("old_evidence", ["incoherent", "unsupported"])
async def test_historic_adverse_assessment_blocks_inbox_api_and_direct_checkpoint_approval(monkeypatch, old_evidence):
    provider = ScriptedProvider()
    store, saver = InMemoryClaimStore(), MemorySaver()
    deps = await _dependencies(store, provider.client)
    report = "On 2026-06-08, hail dented the roof of my parked car in Oakland. Policy POL-55200."
    claim = ClaimAggregate(id="LEGACY-W2", claimant_id="CLMT-004", fnol_text=report, team_mode=True)
    await run_claim(claim, deps, checkpointer=saver)
    parked = await resume_claim(deps, checkpointer=saver, thread_id=claim.id, resume_value={"fields": {"vehicle_exposure": "outdoors"}})
    assert parked.state == "REVIEW_PENDING" and parked.financials.reserve > 0
    approval = approval_id_for(claim.id)
    if old_evidence == "incoherent":
        bad = {"task": "narrative", "plausible": False, "coherence": 0.10}
        await store.record_decision(DecisionRecord(claim_id=claim.id, decision_type="action", output=bad))
        investigation = {"fraud_signals": [{"code": "NARRATIVE_IMPLAUSIBLE", "weight": 0.4}]}
    else:
        statement = "Eu proprio parti o carro todo"
        await store.append_event(claim_event(claim.id, EventType.DOCUMENT_RECEIVED, component="executor",
                                             data={"fields": {"loss_cause": statement}}))
        investigation = {"accepted_peril": "collision", "cause_verification": {
            "status": "supported", "evidence_quote": statement, "answer_disposition": "provided_facts"}}
    await store.append_event(claim_event(claim.id, EventType.INVESTIGATED, component="executor", data=investigation))
    monkeypatch.setattr(service, "get_store", lambda: store)
    monkeypatch.setattr(service, "get_client", lambda: provider.client)
    monkeypatch.setattr(service, "_memory_saver", saver)
    monkeypatch.setattr(service, "_build_deps", _dependencies)
    monkeypatch.setattr(service, "get_settings", lambda: SimpleNamespace(gemini_configured=True, db_configured=False))
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
        [inbox] = (await api.get("/api/approvals")).json()
        assert inbox["allowed_resolutions"] == ["reject"] and inbox["payment_hold"]["status"] == old_evidence
        detail = (await api.get(f"/api/claims/{claim.id}")).json()
        assert (detail["allowed_resolutions"], detail["payment_hold"]) == (inbox["allowed_resolutions"], inbox["payment_hold"])
        for payload in ({"resolution": "approve"}, {"resolution": "modify", "delta": {"amount": 12}}):
            rejected = await api.post(f"/api/approvals/{approval}/resolve", json=payload)
            assert rejected.status_code == 409
            with pytest.raises(InvalidResume):
                await resume_claim(deps, checkpointer=saver, thread_id=claim.id, resume_value=payload)
            assert (await store.get_approval(approval))["status"] == "pending"
        response = await api.post(f"/api/approvals/{approval}/resolve", json={"resolution": "reject"})
        assert response.is_success
        if job := service._claim_jobs.get(claim.id):
            await asyncio.wait_for(job, timeout=5)
    assert (await store.get_claim(claim.id))["state"] == "ESCALATED"
    assert not any(row["tool"] == "payment_execute" for row in store.tool_calls)
