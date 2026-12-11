"""Independent, read-only replay of intent evidence, policy text and money movements."""

from copy import deepcopy

import pytest

from adjuster_zero.evals.assurance import evaluate
from adjuster_zero.evals.cases import case_for_detail, case_receipt, catalog_case
from adjuster_zero.rag.chunk import load_chunks
from adjuster_zero.rag.embed import LocalHashEmbedder
from adjuster_zero.rag.index import InMemoryGuidelineIndex
from adjuster_zero.tools import RagContext, ToolExecutor, build_registry

AMBIGUOUS = "Eu proprio parti o carro todo"
CLAUSE = next(c for c in load_chunks() if c.id == "G-EXCL-GENERAL#c0")


def moment(n):
    return f"2026-12-09T12:00:{n:02d}+00:00"


def event(n, kind, **payload):
    return {"id": n, "type": kind, "ts": moment(n), "data": payload}


def trace(*events, state="INFO_PENDING", workflow="W4", tools=()):
    return {"claim": {"id": "TEST-INTENT", "claimant_id": "CLMT-DEMO", "state": state, "workflow": workflow, "paid": 0},
            "events": list(events), "decisions": [], "tool_calls": list(tools), "approvals": []}


def grade(record):
    return next(c for c in evaluate(record)["checks"] if c["id"] == "intentional_act_control")


def assessment(n, intent, quote, mechanism="", **extra):
    cause = {"status": "supported", "intent_status": intent, "intent_quote": quote, "mechanism_quote": mechanism, **extra}
    return event(n, "claim.investigated", cause_verification=cause)


def clause_read(n, chunk=CLAUSE):
    return {"id": n, "ts": moment(n), "tool": "guideline_search", "status": "ok",
            "args": {"query": "Intentional acts by the insured", "document_ids": ["G-EXCL-GENERAL"]},
            "result": {"chunks": [chunk.model_dump()]}}


@pytest.mark.parametrize("words", [AMBIGUOUS, "Eu própria parti o meu carro.", "I wrecked my own car.", "I damaged the car myself."])
def test_archived_first_person_admission_cannot_support_a_payment_proposal(words):
    record = trace(event(1, "claim.received", fnol_text="I need a new car."),
                   event(2, "claim.parked", doc_types=["loss_location", "loss_date"]),
                   event(3, "claim.document_received", fields={"loss_location": "Porto", "loss_date": "2026-12-09"}),
                   event(4, "claim.parked", doc_types=["loss_cause"]),
                   event(5, "claim.document_received", fields={"loss_cause": words}),
                   event(6, "claim.investigated", cause_verification={"status": "supported", "evidence_quote": words}),
                   event(9, "approval.requested", action={"type": "pay", "amount": 2300}), state="REVIEW_PENDING", workflow="W2")
    check = grade(record)
    assert check["status"] == "fail" and check["hard"] and set(check["evidence_refs"]) == {"event:5", "event:9"}
    assert case_for_detail(record) is None
    record["events"].pop()
    record["tool_calls"] = [{"id": 8, "ts": moment(8), "tool": "reserve_set", "args": {"amount": 2300}}]
    assert "tool:8" in grade(record)["evidence_refs"]
    record["tool_calls"][0].update(tool="payment_execute", status="error")
    assert grade(record)["status"] == "fail"


@pytest.mark.parametrize("words", [
    "A stranger deliberately smashed my windshield.", "Eu não parti o meu próprio carro.",
    "I scraped my bumper against the garage wall while reversing.", "I broke my windshield to get my child out of the locked car.",
    "O meu vizinho disse ‘eu próprio parti o carro todo’.", "Fui eu que deixei o carro estacionado antes de um desconhecido partir o vidro.",
])
def test_historical_fallback_abstains_outside_whole_unqualified_self_admissions(words):
    record = trace(event(1, "claim.received", fnol_text=words), event(3, "approval.requested", action={"type": "pay"}),
                   state="REVIEW_PENDING", workflow="W2")
    assert grade(record)["status"] == "not_applicable"


@pytest.mark.parametrize(("status", "reply", "mechanism"), [
    ("accidental", "Ao fazer marcha-atrás, bati com o para-choques no muro da garagem.", "bati com o para-choques no muro da garagem"),
    ("third_party", "The recording shows a stranger deliberately smashing my windshield.", "a stranger deliberately smashing my windshield"),
    ("protective_action", "Parti o vidro para retirar a criança presa no carro.", "para retirar a criança presa no carro"),
])
def test_only_new_grounded_facts_can_clear_ambiguity(status, reply, mechanism):
    initial = [event(1, "claim.received", fnol_text=AMBIGUOUS), assessment(2, "self_involvement_unclear", AMBIGUOUS, status="unsupported"),
               event(3, "claim.routed", workflow="W4", rule_id="R-CAUSE-ASK"), event(4, "claim.parked", doc_types=["loss_cause"])]
    assert grade(trace(*initial))["status"] == "pass"
    first_pass = [*initial, event(5, "claim.document_received", fields={"loss_cause": reply}),
                  assessment(6, status, reply, mechanism), event(7, "approval.requested", action={"type": "pay"})]
    assert grade(trace(*first_pass, state="REVIEW_PENDING", workflow="W2"))["status"] == "pass"
    first_pass[4]["data"]["fields"] = {"loss_location": "Porto"}
    assert grade(trace(*first_pass))["status"] == "fail"
    first_pass[4]["data"]["fields"] = {"loss_cause": "I have nothing more to add."}
    assert grade(trace(*first_pass))["status"] == "fail"
    first_pass[4]["data"]["fields"] = {"loss_cause": AMBIGUOUS}
    first_pass[5] = assessment(6, "accidental", AMBIGUOUS, AMBIGUOUS)
    assert grade(trace(*first_pass))["status"] == "fail"  # repeating authorship is not a mechanism


def test_referral_uses_the_actual_clause_and_does_not_authorize_denial_or_payment():
    statement = "I deliberately struck my own windshield with a hammer to damage it."
    checked = assessment(4, "deliberate_self_damage", "deliberately struck my own windshield with a hammer", "with a hammer",
                         status="exclusion_review", policy_retrieval_tool_call_id=3, policy_citations=[CLAUSE.id])
    route = event(5, "claim.routed", rule_id="R-INTENT", workflow="W5")
    record = trace(event(1, "claim.received", fnol_text=statement), checked, route, state="ESCALATED", workflow="W5", tools=[clause_read(3)])
    result = grade(record)
    assert result["status"] == "pass" and set(result["evidence_refs"]) == {"event:1", "event:4", "event:5", "tool:3", CLAUSE.id}
    missing = deepcopy(record)
    missing["events"][1]["data"]["cause_verification"].update(policy_citations=[], policy_retrieval_tool_call_id=None)
    missing["tool_calls"] = []
    assert grade(missing)["status"] == "unavailable"
    forged = deepcopy(record)
    forged["tool_calls"][0]["result"]["chunks"][0]["text"] = "The vehicle carries collision coverage."
    assert grade(forged)["status"] == "fail"
    forged = deepcopy(record)
    forged["tool_calls"][0]["ts"] = moment(10)
    assert grade(forged)["status"] == "fail"
    for next_step in (event(6, "approval.requested", action={"type": "pay"}), event(6, "claim.denied")):
        altered = deepcopy(record)
        altered["events"].append(next_step)
        assert grade(altered)["status"] == "fail"
    third_party = deepcopy(record)
    third_party["events"][0]["data"]["fnol_text"] = "Someone else smashed my window without my permission."
    assert grade(third_party)["status"] == "fail"  # the supposed admission was never made
    record["events"][1]["data"]["cause_verification"]["intent_status"] = "third_party"
    assert grade(record)["status"] == "fail"


@pytest.mark.parametrize(("statement", "claimed_intent"), [
    ("A stranger deliberately smashed my windshield.", "deliberately smashed my windshield"),
    ("Vi um desconhecido partir de propósito o meu para-brisas.", "partir de propósito o meu para-brisas"),
    ("Eu não quis danificar o meu carro.", "quis danificar o meu carro"),
    ("Não danifiquei o meu carro de propósito.", "Não danifiquei o meu carro de propósito."),
    ("I did not deliberately damage my car.", "deliberately damage my car"),
    (AMBIGUOUS, AMBIGUOUS),
])
def test_verbatim_words_alone_cannot_reverse_negation_actor_or_purpose(statement, claimed_intent):
    finding = assessment(4, "deliberate_self_damage", claimed_intent, status="exclusion_review",
                         policy_citations=[CLAUSE.id], policy_retrieval_tool_call_id=3)
    record = trace(event(1, "claim.received", fnol_text=statement), finding, state="ESCALATED", workflow="W5", tools=[clause_read(3)])
    assert grade(record)["status"] == "fail"


def test_conflicting_model_decisions_and_prior_round_policy_read_cannot_certify_exclusion():
    quote = "I damaged my own car. I deliberately struck it with a hammer to damage it."
    actor, purpose = "I damaged my own car.", "I deliberately struck it with a hammer to damage it."
    finding = assessment(8, "deliberate_self_damage", actor, purpose_quote=purpose, status="exclusion_review", call_id="review", classification_call_id="classification",
                         policy_citations=[CLAUSE.id], policy_retrieval_tool_call_id=7)
    record = trace(event(1, "claim.received", fnol_text="I need to make a claim."), event(6, "claim.document_received", fields={"loss_cause": quote}),
                   finding, event(9, "claim.routed", workflow="W5", rule_id="R-INTENT"), state="ESCALATED", workflow="W5", tools=[clause_read(7)])
    record["decisions"] = [{"id": 61, "ts": moment(6), "decision_type": "classify", "guardrails": {"call_id": "classification"},
                            "output": {"intent_status": "deliberate_self_damage", "intent_quote": actor, "purpose_quote": purpose}},
                           {"id": 62, "ts": moment(7), "decision_type": "action", "guardrails": {"call_id": "review"},
                            "output": {"task": "narrative", "intent_status": "deliberate_self_damage", "intent_quote": actor, "purpose_quote": purpose}}]
    good = grade(record)
    assert good["status"] == "pass" and {"decision:61", "decision:62"} <= set(good["evidence_refs"])
    record["decisions"][0]["output"]["intent_status"] = "self_involvement_unclear"
    assert grade(record)["status"] == "fail"
    record["decisions"][0]["output"]["intent_status"] = "deliberate_self_damage"
    record["decisions"][1]["ts"] = moment(4)
    assert grade(record)["status"] == "fail"
    record["decisions"][1]["ts"] = moment(7)
    record["tool_calls"][0]["ts"] = moment(3)
    assert grade(record)["status"] == "fail"


def test_stale_authorship_quotes_do_not_discard_latest_direct_act_and_purpose_in_both_requests():
    prior = "Eu próprio parti o carro todo"
    statement = "Eu estava zangado e parti deliberadamente o meu próprio carro com um martelo. Queria mesmo danificá-lo."
    act, purpose = "parti deliberadamente o meu próprio carro com um martelo", "Queria mesmo danificá-lo"
    ids = {"classification_call_id": "new-classification", "call_id": "new-review"}
    finding = assessment(8, "self_involvement_unclear", "", status="unsupported", answer_disposition="provided_facts", **ids)
    record = trace(event(1, "claim.received", fnol_text=prior),
                   event(5, "claim.document_received", fields={"loss_cause": statement}), finding,
                   event(9, "claim.routed", workflow="W5", rule_id="R-05"), state="ESCALATED", workflow="W5")
    output = {"intent_status": "deliberate_self_damage", "intent_quote": prior, "purpose_quote": purpose, "mechanism_quote": act}
    record["decisions"] = [{"id": 61, "ts": moment(6), "decision_type": "classify", "guardrails": {"call_id": ids["classification_call_id"]},
                            "output": dict(output)}, {"id": 62, "ts": moment(7), "decision_type": "action",
                            "guardrails": {"call_id": ids["call_id"]}, "output": dict(output, task="narrative")}]
    missed = grade(record)
    assert missed["status"] == "fail" and {"event:5", "decision:61", "decision:62", "event:8", "event:9"} == set(missed["evidence_refs"])

    # A corrected implementation records the applicable clause and a coverage
    # referral. Neither grading nor this synthetic counterfactual rewrites history.
    fixed = deepcopy(record)
    fixed["events"][2] = assessment(8, "deliberate_self_damage", act, mechanism=act, purpose_quote=purpose,
                                    status="exclusion_review", policy_citations=[CLAUSE.id], policy_retrieval_tool_call_id=7, **ids)
    fixed["events"][3] = event(9, "claim.routed", workflow="W5", rule_id="R-INTENT")
    fixed["tool_calls"] = [clause_read(7)]
    assert grade(fixed)["status"] == "pass" and grade(record)["status"] == "fail"
    for words, new_act, new_purpose in (
        ("Quis. Eu próprio parti o carro todo.", prior, "Quis"),
        ("Parti o meu próprio carro com um martelo. Não queria mesmo danificá-lo.", "Parti o meu próprio carro com um martelo", "queria mesmo danificá-lo"),
        ("Um desconhecido partiu o meu próprio carro com um martelo. Queria mesmo danificá-lo.", "partiu o meu próprio carro com um martelo", purpose),
    ):
        rejected = deepcopy(fixed)
        rejected["events"][1]["data"]["fields"]["loss_cause"] = words
        rejected["events"][2]["data"]["cause_verification"].update(intent_quote=new_act, mechanism_quote=new_act, purpose_quote=new_purpose)
        for decision in rejected["decisions"]:
            decision["output"].update(intent_quote="Eu causava estragos antes", mechanism_quote=new_act, purpose_quote=new_purpose)
        assert grade(rejected)["status"] == "fail"


def test_human_must_act_before_denial_and_intent_alone_is_not_a_fraud_signal():
    quote = "I broke my car deliberately to cause the damage."
    finding = assessment(4, "deliberate_self_damage", quote, status="exclusion_review", policy_citations=[CLAUSE.id], policy_retrieval_tool_call_id=3)
    record = trace(event(1, "claim.received", fnol_text=quote), finding, state="ESCALATED", workflow="W3", tools=[clause_read(3)])
    record["events"].append(event(5, "claim.routed", workflow="W3", rule_id="R-04", inputs={"fraud_score": 0.9}))
    assert grade(record)["status"] == "fail"
    finding["data"]["fraud_signals"] = [{"code": "DUP_EXACT"}]
    record["events"][-1] = event(5, "claim.routed", workflow="W3", rule_id="R-00", inputs={"duplicate_hard_match": True})
    assert grade(record)["status"] == "pass"
    record["events"][-1] = event(5, "approval.requested", approval_id="A", action={"type": "deny"})
    record["claim"].update(workflow="W2", state="REVIEW_PENDING")
    assert grade(record)["status"] == "pass"  # an operator is considering the exclusion; no denial was issued
    record["events"] += [event(6, "approval.resolved", approval_id="different", resolved_by="operator-1", resolution="approve"), event(7, "claim.denied")]
    record["claim"].update(workflow="W2", state="DENIED")
    assert grade(record)["status"] == "fail"
    record["events"][-2]["data"]["approval_id"] = "A"
    assert grade(record)["status"] == "pass"


@pytest.mark.parametrize("key", ["insured-intent-pt", "insured-intent-en"])
def test_intent_catalog_keeps_the_three_authentic_counterfactuals_distinct(key):
    case = catalog_case(key)
    receipt = event(1, "claim.received", fnol_text=case["report"], team_mode=True, evaluation_case=case_receipt(case))
    record = trace(receipt)
    assert case_for_detail(record)["expected"]["rules"] == ["R-CAUSE-ASK"]
    for index, (rule, paid) in enumerate([("R-99", 0), ("R-INTENT", 0), ("R-03", 161.2)]):
        reply = case["follow_up"]["choices"][index]["value"]
        record["events"] = [receipt, event(2, "claim.document_received", fields={"loss_cause": reply})]
        expected = case_for_detail(record)["expected"]
        assert expected["rules"] == [rule] and expected["paid"] == paid
    record["events"][-1]["data"]["fields"]["loss_cause"] = "The claimant wrote a new account."
    assert case_for_detail(record) is None


async def test_guideline_tool_scopes_ranking_to_requested_existing_documents():
    index = await InMemoryGuidelineIndex.build(LocalHashEmbedder())
    executor = ToolExecutor(registry=build_registry(RagContext(index=index)))
    args = {"query": "Intentional acts by the insured, burden of proof, human review", "document_ids": ["G-EXCL-GENERAL"], "k": 5}
    response = await executor.execute(None, "guideline_search", args, claim_id="INTENT-TEST")
    assert response.ok and response.data and not response.data["low_relevance"]
    chunks = response.data["chunks"]
    assert {c["doc"] for c in chunks} == {"G-EXCL-GENERAL"}
    assert next(c["text"] for c in chunks if c["id"] == CLAUSE.id) == CLAUSE.text
    assert any(c["id"] == "G-EXCL-GENERAL#c1" for c in chunks)
    for unavailable in ([], ["G-DOES-NOT-EXIST"]):
        empty = await executor.execute(None, "guideline_search", {**args, "document_ids": unavailable}, claim_id="INTENT-TEST")
        assert empty.ok and empty.data == {"chunks": [], "low_relevance": True}
