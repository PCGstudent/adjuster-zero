"""Verify causation and insured intent independently before estimating, proposing or paying."""

import json
from types import SimpleNamespace

import pytest
from langgraph.checkpoint.memory import MemorySaver

from adjuster_zero.domain.aggregate import CauseVerification, ClaimAggregate, Classification
from adjuster_zero.domain.circumstances import IncidentEvidence
from adjuster_zero.graph.lifecycle import resume_claim, run_claim
from adjuster_zero.persistence import InMemoryClaimStore
from adjuster_zero.planner.intent import (
    authorship_question,
    legacy_authorship_only,
    reconcile_intent,
)
from adjuster_zero.planner.narrative import payment_hold_from_trace

from .claims_sdk import ScriptedProvider, _dependencies

REQUEST = "quero dinheiro para um carro novo POL-55200"
AUTHOR = "Eu proprio parti o carro todo"
REVERSE = "Ao fazer marcha-atrás, bati acidentalmente num pilar e amolguei o para-choques traseiro."
DELIBERATE = "Tive a intenção de danificar o meu carro e bati-lhe repetidamente com um martelo, de propósito."
HAMMER = "Eu estava zangado e parti deliberadamente o meu próprio carro com um martelo. Queria mesmo danificá-lo."
HAMMER_MECHANISM = "parti deliberadamente o meu próprio carro com um martelo"
HAMMER_PURPOSE = "Queria mesmo danificá-lo"
PROTECT = "Desviei-me de propósito para evitar atropelar uma pessoa e bati no separador, sem querer danificar o carro."
OTHER = "Vi um desconhecido partir de propósito o meu para-brisas enquanto o carro estava estacionado."
NEGATED = "Não danifiquei o carro de propósito. Perdi o controlo ao travar e embati num poste, partindo o para-choques."
QUESTION = "Pode descrever como ocorreram os danos e se algum objeto ou veículo entrou em contacto com o seu carro?"
REPORTS = {
    REVERSE: ("collision", "accidental", "bati acidentalmente num pilar", "bati acidentalmente num pilar"),
    DELIBERATE: ("other", "deliberate_self_damage", "Tive a intenção de danificar o meu carro", "bati-lhe repetidamente com um martelo"),
    HAMMER: ("other", "deliberate_self_damage", "Eu próprio parti o carro todo", HAMMER_MECHANISM),
    PROTECT: ("collision", "protective_action", "para evitar atropelar uma pessoa", "bati no separador"),
    OTHER: ("glass", "third_party", "um desconhecido partir de propósito o meu para-brisas", "partir de propósito o meu para-brisas"),
    NEGATED: ("collision", "accidental", "Não danifiquei o carro de propósito", "embati num poste"),
}


class IntentProvider(ScriptedProvider):
    def __init__(self, *, disagreement=False, manager_question=""):
        super().__init__()
        self.disagreement = disagreement
        self.manager_question = manager_question

    async def generate(self, *, config, contents, model):
        schema = config.response_schema.__name__
        if schema in {"LiveClaimClassification", "LiveNarrativeAssessment"}:
            final = next((notice for notice in REPORTS if notice in contents), "")
            # Reproduce historical provider failure: both calls infer collision
            # and supply exactly the claimant's bare admission as "mechanism".
            if final:
                peril, intent, quote, mechanism = REPORTS[final]
            elif AUTHOR in contents:
                peril, intent, quote, mechanism = "collision", "accidental", AUTHOR, AUTHOR
            else:
                peril, intent, quote, mechanism = "other", "not_indicated", "", ""
            if self.disagreement and schema == "LiveClaimClassification" and final == DELIBERATE:
                intent = "self_involvement_unclear"
            out = {"reported_event": bool(quote), "intent_status": intent, "intent_quote": quote,
                   "mechanism_quote": mechanism}
            if final == HAMMER:
                out["purpose_quote"] = HAMMER_PURPOSE
            if schema == "LiveClaimClassification":
                out.update(line="auto", peril=peril, severity=2, complexity="low", confidence=0.98)
            else:
                out.update(plausible=bool(quote), coherence=0.95 if quote else 0.1,
                           peril_supported=bool(quote), evidence_quote=mechanism or REQUEST, question=QUESTION,
                           answer_disposition="provided_facts" if quote else "more_detail_possible")
        elif schema == "ManagerFinding" and json.loads(contents)["authority"]["must_clarify_loss_cause"]:
            request = json.loads(contents)
            question = self.manager_question or request["case"]["cause_verification"]["question"]
            out = {"action": "clarify", "summary": "As circunstâncias do incidente precisam de esclarecimento.",
                   "coverage_ref": request["coverage_handoff"]["evidence_refs"][0],
                   "investigation_ref": request["investigation_handoff"]["evidence_refs"][0], "question": question}
        else:
            return await super().generate(config=config, contents=contents, model=model)
        self.schemas.append(schema)
        return SimpleNamespace(text=json.dumps(out), usage_metadata=SimpleNamespace(prompt_token_count=42, candidates_token_count=16))


def _financial_writes(store):
    return [t for t in store.tool_calls if t["tool"] in {"repair_cost_estimator", "reserve_set", "payment_execute"}]


@pytest.mark.parametrize("team", [False, True])
@pytest.mark.parametrize("outcome", [REVERSE, DELIBERATE, HAMMER])
async def test_admin_then_bare_authorship_then_grounded_outcome_on_one_claim(team, outcome):
    store, saver = InMemoryClaimStore(), MemorySaver()
    deps = await _dependencies(store, IntentProvider().client)
    claim = ClaimAggregate(id="INTENT-TEST", claimant_id="CLMT-DEMO", fnol_text=REQUEST, team_mode=team)
    initial = await run_claim(claim, deps, checkpointer=saver)
    assert (initial.state, initial.rule_id) == ("INFO_PENDING", "R-01"), initial.reason_code
    assert initial.cause_verification.status == "unsupported" and not initial.cause_verification.reported_event
    assert all(s["code"] != "NARRATIVE_IMPLAUSIBLE" for s in initial.fraud_signals)

    async def reply(fields):
        return await resume_claim(deps, checkpointer=saver, thread_id=claim.id, resume_value={"fields": fields})

    facts = await reply({"loss_date": "2026-12-09", "loss_location": "Porto"})
    assert facts.rule_id == "R-CAUSE-ASK"
    authorship = await reply({"loss_cause": AUTHOR})
    assert (authorship.state, authorship.rule_id, authorship.classification.peril) == ("INFO_PENDING", "R-CAUSE-ASK", "other")
    assert authorship.cause_verification.intent_status == "self_involvement_unclear"
    assert authorship.financials.amount_est is None and not _financial_writes(store) and not store.approvals
    parked = [e["data"] for e in store.events if e["type"] == "claim.parked"]
    assert parked[-1]["field"] == "loss_cause" and parked[-1]["question_source"] == "authorship_rule"
    assert "O que estava a fazer" in parked[-1]["question"] and "acidental" in parked[-1]["question"]
    if team:
        handoff = [e["data"] for e in store.events if e["type"] == "agent.handoff" and e["data"]["agent"] == "manager"][-1]
        assert handoff["question"] == parked[-1]["question"] and handoff["question_source"] == "authorship_rule"
    assert not authorship.cause_verification.mechanism_quote and authorship.cause_replies == [AUTHOR]

    final = await reply({"loss_cause": outcome})
    assert final.id == claim.id and final.cause_replies == [AUTHOR, outcome] and final.replan_count == 3
    check = final.cause_verification
    assert check.intent_status == REPORTS[outcome][1] and check.intent_quote in outcome and check.mechanism_quote in outcome
    assert check.classification_call_id != check.call_id and check.classification_model != check.reviewer_model
    if outcome == REVERSE:
        assert (final.rule_id, final.workflow, final.state) == ("R-99", "W2", "REVIEW_PENDING"), final.reason_code
        assert list(store.approvals.values())[0]["requested_action"]["amount"] == 2300
        assert final.financials.paid == 0 and not payment_hold_from_trace(store.events, store.decisions)
    else:
        assert (final.rule_id, final.workflow, final.reason_code) == ("R-INTENT", "W5", "INTENT_COVERAGE_REVIEW")
        assert check.status == "exclusion_review" and check.policy_citations == ["G-EXCL-GENERAL#c0"]
        lookup = next(t for t in store.tool_calls if t["id"] == check.policy_retrieval_tool_call_id)
        assert lookup["args"]["document_ids"] == ["G-EXCL-GENERAL"]
        assert any(c["id"] in check.policy_citations for c in lookup["result"]["chunks"])
        assert final.financials.amount_est is None and not _financial_writes(store) and not store.approvals
        assert payment_hold_from_trace(store.events, store.decisions)["status"] == "exclusion_review"
        if outcome == HAMMER:
            assert check.intent_quote == HAMMER_MECHANISM and check.purpose_quote == HAMMER_PURPOSE


async def test_manager_can_author_a_distinct_contextual_question():
    question = "Referiu que participou nos danos. O que estava a fazer e fazia parte da sua intenção danificar o carro?"
    store = InMemoryClaimStore()
    deps = await _dependencies(store, IntentProvider(manager_question=question).client)
    claim = ClaimAggregate(id="AUTHORED", claimant_id="CLMT-DEMO", fnol_text=AUTHOR, team_mode=True,
        intake_fields={"loss_date": "2026-12-09", "loss_location": "Porto", "policy_number": "POL-55200"})
    final = await run_claim(claim, deps, checkpointer=MemorySaver())
    assert final.team_manager["question"] == question and final.team_manager["question_source"] == "manager_model"
    assert next(e["data"] for e in store.events if e["type"] == "claim.parked")["question_source"] == "manager_model"


@pytest.mark.parametrize("notice", [PROTECT, NEGATED, OTHER])
async def test_protective_third_party_or_negated_intent_is_not_an_insured_intent_exclusion(notice):
    store = InMemoryClaimStore()
    deps = await _dependencies(store, IntentProvider().client)
    claim = ClaimAggregate(id="CONTROL", fnol_text=notice, claimant_id="CLMT-DEMO",
        intake_fields={"loss_date": "2026-12-09", "loss_location": "Porto", "policy_number": "POL-55200"})
    final = await run_claim(claim, deps, checkpointer=MemorySaver())
    assert final.cause_verification.status == "supported" and final.cause_verification.intent_status == REPORTS[notice][1]
    assert final.rule_id in {"R-99", "R-03"} and not payment_hold_from_trace(store.events, store.decisions)


async def test_specialists_disagreeing_on_intent_request_clarification_without_an_exclusion():
    store = InMemoryClaimStore()
    deps = await _dependencies(store, IntentProvider(disagreement=True).client)
    claim = ClaimAggregate(id="CONFLICT", fnol_text=DELIBERATE, claimant_id="CLMT-DEMO",
        intake_fields={"loss_date": "2026-12-09", "loss_location": "Porto", "policy_number": "POL-55200"})
    final = await run_claim(claim, deps, checkpointer=MemorySaver())
    assert (final.rule_id, final.cause_verification.intent_status) == ("R-CAUSE-ASK", "self_involvement_unclear")
    assert not _financial_writes(store) and not final.cause_verification.policy_citations


def test_archived_authorship_only_quote_blocks_payment_but_does_not_match_mechanism_or_glass():
    def trace(reply, peril, quote):
        return [{"ts": "1", "type": "claim.received", "data": {"fnol_text": REQUEST}},
                {"ts": "2", "type": "claim.document_received", "data": {"fields": {"loss_cause": reply}}},
                {"ts": "3", "type": "claim.investigated", "data": {"accepted_peril": peril, "cause_verification": {
                    "status": "supported", "answer_disposition": "provided_facts", "evidence_quote": quote}}}]
    assert payment_hold_from_trace(trace(AUTHOR, "collision", AUTHOR))["intent_status"] == "self_involvement_unclear"
    assert payment_hold_from_trace(trace("I damaged the car myself", "collision", "I damaged the car myself"))
    assert not payment_hold_from_trace(trace(REVERSE, "collision", REVERSE))
    assert not payment_hold_from_trace(trace(OTHER, "glass", OTHER))
    assert not payment_hold_from_trace(trace(AUTHOR + ". " + REVERSE, "collision", AUTHOR))
    assert not any(legacy_authorship_only(notice) for notice in REPORTS)
    assert payment_hold_from_trace(trace(DELIBERATE, "collision", "martelo"))["status"] == "exclusion_review"
    assert payment_hold_from_trace(trace("I deliberately smashed my own car with a hammer.", "other", "a hammer"))
    assert not payment_hold_from_trace(trace("I never deliberately damaged my own car.", "other", "my own car"))


@pytest.mark.parametrize(("statement", "quote"), [
    ("I wrecked my own car. It was in New York, on 9 December.", "I wrecked my own car."),
    ("Eu próprio parti o meu próprio carro. Foi no Porto em dezembro.", "parti o meu próprio carro"),
    ("Se eu tivesse partido o meu carro de propósito, seria diferente.", "partido o meu carro de propósito"),
    ("I did not deliberately smash my own car.", "deliberately smash my own car"),
    ("I deliberately swerved to avoid a child. My car struck the divider.", "deliberately swerved"),
    ("I saw a stranger deliberately wreck my own car.", "deliberately wreck my own car"),
])
def test_scope_and_purpose_must_be_material_even_if_both_models_infer_deliberate_damage(statement, quote):
    mistaken = dict(intent_status="deliberate_self_damage", intent_quote=quote, mechanism_quote=quote, purpose_quote=quote)
    final = reconcile_intent(CauseVerification(status="supported"), Classification(**mistaken, model="lite"),
        IncidentEvidence(**mistaken), source=statement, reported_event=True, question=QUESTION, live=True, reviewer_model="flash")
    assert final.status == "unsupported" and final.intent_status == "self_involvement_unclear"
    assert final.payment_held and not final.mechanism_quote and not final.purpose_quote


def test_two_literal_statements_can_witness_the_same_mechanism_after_a_conjugation_error():
    statement = "Foi um acidente. Ao fazer marcha-atrás, bati com o para-choques no muro da minha garagem. Só o para-choques ficou danificado."
    intent = "Ao fazer marcha-atrás, bati com o para-choques no muro da minha garagem."
    mechanism = "bati com o para-choques no muro da minha garagem"
    first = Classification(intent_status="accidental", peril="collision", intent_quote=intent, model="lite",
        mechanism_quote="bater com o para-choques no muro da minha garagem")
    second = IncidentEvidence(intent_status="accidental", intent_quote="Foi um acidente", mechanism_quote=mechanism)

    def adjudicate(classification, reviewer):
        return reconcile_intent(CauseVerification(status="supported"), classification, reviewer, source=statement,
                                reported_event=True, question=QUESTION, live=True, reviewer_model="flash")

    assert adjudicate(first, second).status == "supported"
    assert adjudicate(first, second).mechanism_quote == mechanism
    assert adjudicate(first.model_copy(update={"intent_quote": "Foi um acidente"}), second).payment_held
    assert adjudicate(first, second.model_copy(update={"mechanism_quote": "bater com o para-choques"})).payment_held
    assert authorship_question("Que s'est-il passé avec votre véhicule ?", "J'ai cassé ma voiture.", "manager_model")[1] == "manager_model"


def test_exclusion_requires_independent_models_and_affirmative_purpose():
    statement = "I deliberately smashed my own car with a hammer."
    independent = IncidentEvidence(intent_status="deliberate_self_damage", intent_quote=statement,
                                  purpose_quote="deliberately smashed my own car", mechanism_quote="smashed my own car with a hammer")
    first = Classification(**independent.model_dump(), model="lite")
    args = dict(source=statement, reported_event=True, question=QUESTION, live=True)
    assert reconcile_intent(CauseVerification(status="supported"), first, independent, reviewer_model="flash", **args).status == "exclusion_review"
    failed = reconcile_intent(CauseVerification(status="supported"), first, independent, reviewer_model="lite", **args)
    assert failed.status == "unavailable" and failed.payment_held


@pytest.mark.parametrize(("statement", "mechanism", "purpose"), [
    ("Quis. Queria mesmo danificá-lo.", "Quis", "Queria mesmo danificá-lo"),
    ("I think my brother deliberately damaged my own car.", "deliberately damaged my own car", "deliberately"),
    ("Eu não parti deliberadamente o meu próprio carro com um martelo. Queria mesmo danificá-lo.", HAMMER_MECHANISM, HAMMER_PURPOSE),
])
def test_stale_actor_quote_and_unattributed_or_negated_action_cannot_establish_exclusion(statement, mechanism, purpose):
    evidence = IncidentEvidence(intent_status="deliberate_self_damage", intent_quote=AUTHOR, mechanism_quote=mechanism, purpose_quote=purpose)
    final = reconcile_intent(CauseVerification(status="supported"), Classification(**evidence.model_dump(), model="lite"),
        evidence, source=statement, reported_event=True, question=QUESTION, live=True, reviewer_model="flash")
    assert final.status == "unsupported" and final.intent_status == "self_involvement_unclear" and not final.mechanism_quote
