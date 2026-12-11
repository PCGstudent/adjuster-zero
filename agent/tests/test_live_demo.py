"""Editable FNOLs through the HTTP API, plus the real model client's audit boundary."""

import asyncio
import time

import pytest
from fastapi.testclient import TestClient

from adjuster_zero.api import service
from adjuster_zero.domain.aggregate import PayoutCalculation
from adjuster_zero.llm import GeminiClient, TaskKind
from adjuster_zero.llm.errors import EscalateToHuman
from adjuster_zero.main import app
from adjuster_zero.planner.extract import intake_facts
from adjuster_zero.planner.schemas import ExtractedField, FnolExtraction, LetterDraft
from adjuster_zero.seed.data import CLAIM_HISTORY

BASE = ("On June 8, 2026, a stone cracked my windshield on I-80 near Sacramento. "
        "Only the windshield was damaged. Nobody was hurt. My policy is POL-88341.")
MISSING = BASE.replace(" on I-80 near Sacramento", "")
INJURY = BASE.replace("Nobody was hurt.", "My passenger suffered a deep cut and was taken to hospital.")
FRAUD = CLAIM_HISTORY["CLMT-004"][0]["narrative"] + " This happened on June 8, 2026 in Oakland, California. Policy POL-55200."


def _detail(client, claim_id, predicate):
    deadline = time.monotonic() + 6
    while time.monotonic() < deadline:
        detail = client.get(f"/api/claims/{claim_id}").json()
        if predicate(detail):
            return detail
        time.sleep(0.02)
    pytest.fail(f"{claim_id} did not reach the expected condition: {detail['claim']['state']}")


def _submit(client, text, **metadata):
    response = client.post("/api/claims/inject_custom", json={"fnol_text": text, **metadata})
    assert response.status_code == 200
    return response.json()["claim_id"]


@pytest.mark.parametrize(("text", "metadata", "workflow", "state", "rule"), [
    (BASE, {}, "W1", "CLOSED", "R-03"),
    (BASE.replace("88341", "77120"), {}, "W2", "REVIEW_PENDING", "R-02"),
    (BASE, {"policy_number": "POL-77120"}, "W2", "REVIEW_PENDING", "R-02"),
    (MISSING, {}, "W4", "INFO_PENDING", "R-01"),
    (INJURY, {}, "W5", "ESCALATED", "R-05"),
    (FRAUD, {"claimant_id": "CLMT-004"}, "W3", "ESCALATED", "R-00"),
    (BASE.replace("88341", "00000"), {}, "W5", "ESCALATED", "R-POLICY"),
])
def test_edits_drive_the_recorded_route(text, metadata, workflow, state, rule):
    with TestClient(app) as client:
        claim_id = _submit(client, text, **metadata)
        detail = _detail(client, claim_id, lambda d: d["claim"]["state"] == state)
        assert detail["claim"]["workflow"] == workflow
        events = {e["type"]: e["data"] for e in detail["events"]}
        assert events["claim.received"]["fnol_text"] == text
        assert events["claim.routed"]["rule_id"] == rule
        assert events["claim.classified"]["injury_flag"] == (text == INJURY)
        assert events["claim.extracted"]["missing"] == (["loss_location"] if text == MISSING else [])
        if "policy_number" in metadata:
            assert events["claim.extracted"]["fields"]["policy_number"] == metadata["policy_number"]
        for rows in ("events", "decisions", "tool_calls"):
            ids = [row["id"] for row in detail[rows]]
            assert len(ids) == len(set(ids)) and ids
        assert all(not e["type"].startswith("llm.") for e in detail["events"])
        if workflow != "W1":
            assert "payment_execute" not in [call["tool"] for call in detail["tool_calls"]]


def test_partial_documents_repark_then_resume_same_claim_once():
    with TestClient(app) as client:
        claim_id = _submit(client, MISSING.replace("On June 8, 2026, ", ""))
        documents = f"/api/claims/{claim_id}/documents"
        paused = _detail(client, claim_id, lambda d: d["claim"]["state"] == "INFO_PENDING")
        requested = next(e["data"]["doc_types"] for e in paused["events"] if e["type"] == "claim.parked")
        assert requested == ["loss_date", "loss_location"]
        for fields in ({}, {"loss_location": " "}, {"loss_date": "2026-02-31"}, {"policy_number": "POL-77120"}):
            assert client.post(documents, json={"fields": fields}).status_code == 422
        assert client.post(documents, json={"fields": {"loss_date": "2026-06-08"}}).is_success
        partial = _detail(client, claim_id, lambda d: sum(e["type"] == "claim.parked" for e in d["events"]) == 2)
        assert partial["events"][-1]["data"]["doc_types"] == ["loss_location"]
        assert partial["claim"]["paid"] == 0
        assert client.post(documents, json={"fields": {"loss_date": "2026-06-08"}}).status_code == 422
        assert client.post(documents, json={"fields": {"loss_location": "Sacramento"}}).is_success
        final = _detail(client, claim_id, lambda d: d["claim"]["state"] == "CLOSED")
        assert [e["data"]["workflow"] for e in final["events"] if e["type"] == "claim.routed"] == ["W4", "W4", "W1"]
        assert client.post(documents, json={"fields": {"loss_location": "Sacramento"}}).status_code == 409
        assert sum(t["tool"] == "payment_execute" for t in final["tool_calls"]) == 1


@pytest.mark.parametrize(("reply", "rule", "intent"), [
    ("Ao fazer marcha-atrás, bati sem querer num pilar de betão e amolguei a porta.", "R-99", "accidental"),
    ("Eu parti de propósito o meu carro com um martelo.", "R-INTENT", "deliberate_self_damage"),
    ("Não sei explicar melhor.", "R-CAUSE", "not_indicated"),
])
def test_offline_request_for_money_needs_an_incident_even_after_the_driver_accepts_responsibility(reply, rule, intent):
    with TestClient(app) as client:
        cid = _submit(client, "quero dinheiro para um carro novo POL-55200")
        endpoint = f"/api/claims/{cid}/documents"
        initial = _detail(client, cid, lambda d: d["claim"]["state"] == "INFO_PENDING")
        assert initial["events"][-1]["data"]["doc_types"] == ["loss_date", "loss_location"]
        for n, fields in enumerate((
            {"loss_date": "2026-12-09", "loss_location": "Porto"},
            {"loss_cause": "Eu proprio parti o carro todo"},
        ), start=2):
            assert client.post(endpoint, json={"fields": fields}).is_success
            paused = _detail(client, cid, lambda d, count=n: sum(e["type"] == "claim.parked" for e in d["events"]) == count)
            assert paused["claim"]["rule_id"] == "R-CAUSE-ASK"
            assert paused["events"][-1]["data"]["doc_types"] == ["loss_cause"]
            assert paused["claim"]["amount_est"] is None and paused["claim"]["paid"] == 0
            assert not any(e["type"] == "approval.requested" for e in paused["events"])
            assert not any(t["tool"] in {"repair_cost_estimator", "reserve_set", "payment_execute"} for t in paused["tool_calls"])
        cause = next(e["data"]["cause_verification"] for e in reversed(paused["events"]) if e["type"] == "claim.investigated")
        assert cause["intent_status"] == "self_involvement_unclear" and not cause["mechanism_quote"]
        assert client.post(endpoint, json={"fields": {"loss_cause": reply}}).is_success
        end = _detail(client, cid, lambda d: d["claim"]["state"] in {"REVIEW_PENDING", "ESCALATED"})
        assert end["claim"]["rule_id"] == rule and end["claim"]["paid"] == 0
        last = next(e["data"]["cause_verification"] for e in reversed(end["events"]) if e["type"] == "claim.investigated")
        assert last["intent_status"] == intent
        if rule == "R-INTENT":
            assert "G-EXCL-GENERAL#c0" in last["policy_citations"]
        if rule == "R-99":
            assert end["allowed_resolutions"] == ["approve", "modify", "reject"] and end["payment_hold"] is None
        else:
            assert not any(e["type"] == "approval.requested" for e in end["events"])


@pytest.mark.parametrize(("resolution", "delta", "state", "paid"),
                         [("approve", None, "CLOSED", 2300), ("modify", {"amount": 2100}, "CLOSED", 2100),
                          ("reject", None, "ESCALATED", 0)])
def test_payment_requires_the_correct_pending_approval(resolution, delta, state, paid):
    with TestClient(app) as client:
        claim_id = client.post("/api/claims/inject", json={"scenario_key": "standard_collision"}).json()["claim_id"]
        _detail(client, claim_id, lambda d: d["claim"]["state"] == "REVIEW_PENDING")
        approval = next(a for a in client.get("/api/approvals").json() if a["claim_id"] == claim_id)
        assert approval["requested_action"]["amount"] == 2300
        calculation = approval["requested_action"]["payout_calculation"]
        assert calculation == {"gross_estimate": 2800, "coverage_code": "AUTO-COLL",
                               "policy_deductible": 500, "applied_deductible": 500,
                               "coverage_limit": 50000, "endorsement": None, "net_payable": 2300}
        resolve = f"/api/approvals/{approval['id']}/resolve"
        docs = f"/api/claims/{claim_id}/documents"
        assert client.post(docs, json={"fields": {"loss_date": "2026-06-08"}}).status_code == 409
        for invalid in ({"resolution": "modify"}, {"resolution": "modify", "delta": {"amount": -1}},
                        {"resolution": "modify", "delta": {"amount": 50001}},
                        {"resolution": "approve", "delta": {"amount": 200}}):
            assert client.post(resolve, json=invalid).status_code == 422
        response = client.post(resolve, json={"resolution": resolution, "delta": delta})
        assert response.is_success
        final = _detail(client, claim_id, lambda d: d["claim"]["state"] == state)
        assert final["claim"]["paid"] == paid
        assert sum(t["tool"] == "payment_execute" for t in final["tool_calls"]) == int(paid > 0)
        assert client.post(resolve, json={"resolution": "approve"}).status_code == 409


@pytest.mark.parametrize(("policy_number", "deductible", "net", "workflow"), [
    ("POL-88341", 0, 411.2, "W1"), ("POL-90013", 250, 161.2, "W1"), ("POL-99050", 500, 0, "W2"),
])
def test_policy_deductibles_and_zero_balance_review(policy_number, deductible, net, workflow):
    with TestClient(app) as client:
        claim_id = _submit(client, BASE.replace("POL-88341", policy_number))
        target = "CLOSED" if net else "REVIEW_PENDING"
        detail = _detail(client, claim_id, lambda d: d["claim"]["state"] == target)
        assert detail["claim"]["amount_est"] == 411.2
        assert detail["claim"]["workflow"] == workflow
        investigation = next(e["data"] for e in detail["events"] if e["type"] == "claim.investigated")
        calculation = investigation["payout_calculation"]
        assert calculation["gross_estimate"] == 411.2
        assert calculation["net_payable"] == net and calculation["applied_deductible"] == deductible
        assert calculation["endorsement"] == ("GLASS-ZERO-DED" if policy_number == "POL-88341" else None)
        if net == 0:
            assert detail["claim"]["rule_id"] == "R-NO-PAY"
            action = next(e["data"] for e in detail["events"] if e["type"] == "approval.requested")
            assert action["action"]["type"] == "close_without_payment"
            assert action["action"]["payout_calculation"] == calculation
            resolve = f"/api/approvals/{action['approval_id']}/resolve"
            assert client.post(resolve, json={"resolution": "modify", "delta": {"amount": 1}}).status_code == 422
            assert client.post(resolve, json={"resolution": "approve"}).is_success
            detail = _detail(client, claim_id, lambda d: d["claim"]["state"] == "CLOSED")
            assert all(t["tool"] != "payment_execute" for t in detail["tool_calls"])
        assert detail["claim"]["paid"] == net


def test_limit_and_glass_endorsement_apply_to_the_correct_coverage():
    waiver = ["GLASS-ZERO-DED"]
    glass = PayoutCalculation.calculate(1400, "glass", "AUTO-COMP", 500, 1000, waiver)
    assert glass.applied_deductible == 0 and glass.net_payable == 1000
    collision = PayoutCalculation.calculate(1400, "collision", "AUTO-COLL", 500, 1000, waiver)
    assert collision.endorsement is None and collision.net_payable == 900


def test_missing_fact_cannot_be_filled_from_an_ungrounded_model_guess():
    guessed = ExtractedField(name="loss_location", value="Oakland", source_quote="in Oakland", confidence=1)
    date = ExtractedField(name="loss_date", value="2026-06-08", source_quote="June 8, 2026", confidence=0.98)
    fields, conf = intake_facts(FnolExtraction(fields=[guessed, date], overall_completeness=1),
                                MISSING, {"policy_number": "POL-88341"}, verify_source=True)
    assert fields == {"loss_date": "2026-06-08", "policy_number": "POL-88341"}
    assert conf["policy_number"] == 1


def test_setup_error_leaves_visible_escalation(monkeypatch):
    async def unavailable(*_args):
        raise RuntimeError("internal provider error detail")
    monkeypatch.setattr(service, "_build_deps", unavailable)
    with TestClient(app) as client:
        claim_id = _submit(client, BASE)
        detail = _detail(client, claim_id, lambda d: d["claim"]["state"] == "ESCALATED")
        assert detail["events"][-1]["data"]["reason"] == "PROCESSING_FAILURE"
        assert "internal provider error detail" not in str(detail)


@pytest.mark.parametrize("fail", [False, True])
def test_real_client_emits_a_bounded_call_trace_without_exposing_provider_errors(monkeypatch, fail):
    async def simulate_transport(*args):
        if fail:
            raise TimeoutError("private transport detail")
        return '{"subject": "Claim update", "body": "Ready for review."}'
    client = GeminiClient(api_key="test")
    monkeypatch.setattr(client, "_invoke", simulate_transport)
    events = []
    async def sink(kind, data):
        events.append((kind, data))
    async def run():
        return await client.generate_structured(TaskKind.LETTER, "draft", LetterDraft, event_sink=sink)
    if fail:
        with pytest.raises(EscalateToHuman):
            asyncio.run(run())
    else:
        asyncio.run(run())
    assert [kind for kind, _ in events] == ["llm.started", "llm.failed" if fail else "llm.completed"]
    assert all(data["task"] == "letter" for _, data in events)
    assert "private transport detail" not in str(events)
