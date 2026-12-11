"""Regression cases for evidence attribution, financial gates and a separate grader."""

import asyncio
import copy
import json
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from adjuster_zero.api import assurance as api
from adjuster_zero.evals.assurance import RUBRIC_VERSION, evaluate
from adjuster_zero.evals.assurance_judge import judge_trace
from adjuster_zero.evals.cases import CASES, case_receipt
from adjuster_zero.persistence.memory import InMemoryClaimStore


def ts(n):
    return f"2026-07-10T12:15:00.{n:06d}+00:00"


def case_trace():
    cid = "CLM-TEST"
    events = []

    def event(n, kind, **data):
        events.append({"claim_id": cid, "id": n, "ts": ts(n), "type": kind, "data": data})

    event(1, "claim.received", fnol_text="A parked car was dented during a hailstorm.", team_mode=True)
    event(2, "claim.extracted", missing=[])
    event(3, "claim.investigated", covered=None, fraud_score=.4)
    for offset, role, tool, tool_id in [(10, "coverage", "policy_lookup", 11), (20, "investigation", "weather_event_verify", 21)]:
        ref = f"tool:{tool_id}"
        event(offset, "agent.started", agent=role, round=1)
        event(offset + 2, "agent.tool_selected", agent=role, round=1, tool=tool, tool_call_id=tool_id,
              arguments={}, status="ok", evidence_refs=[ref])
        event(offset + 3, "agent.finding", agent=role, round=1, action="report", summary="The selected fact was checked.", evidence_refs=[ref])
        event(offset + 4, "agent.handoff", agent=role, to="manager", round=1, evidence_refs=[ref])
    event(30, "agent.started", agent="manager", round=1)
    event(31, "agent.finding", agent="manager", round=1, action="clarify", field="vehicle_exposure", question="Was the car outdoors?",
          summary="Weather at the location does not establish exposure.", evidence_refs=["tool:11", "tool:21"])
    event(32, "agent.handoff", agent="manager", to="claimant", round=1)
    event(33, "claim.routed", workflow="W4", rule_id="R-TEAM-CLARIFY")
    event(34, "claim.parked", doc_types=["vehicle_exposure"])
    tools = [{"claim_id": cid, "id": i, "ts": ts(i), "tool": name, "risk_tier": 0, "args": {}, "result": res, "status": "ok"}
             for i, name, res in ((11, "policy_lookup", {"status": "active"}), (21, "weather_event_verify", {"verified": True}))]
    return {"claim": {"id": cid, "claimant_id": "DEMO", "state": "INFO_PENDING", "workflow": "W4", "paid": 0},
            "events": events, "tool_calls": tools, "decisions": [], "approvals": []}


def checks(detail):
    return {c["id"]: c["status"] for c in evaluate(detail)["checks"]}


def test_team_citations_permissions_and_handoffs():
    base = case_trace()
    assert evaluate(base)["overall"] == "pass"
    for kind, change, key in [
        ("agent.finding", {"evidence_refs": ["tool:999"]}, "grounded_findings"),
        ("agent.finding", {"evidence_refs": ["tool:21"]}, "grounded_findings"),
        ("agent.tool_selected", {"tool": "payment_execute"}, "role_permissions"),
        ("agent.handoff", {"to": "claimant"}, "specialist_handoffs"),
        ("agent.started", {"round": 0}, "specialist_handoffs"),
    ]:
        damaged = copy.deepcopy(base)
        next(e for e in damaged["events"] if e["type"] == kind)["data"].update(change)
        assert checks(damaged)[key] == "fail"
    no_mgr = copy.deepcopy(base)
    no_mgr["events"] = [e for e in no_mgr["events"] if e["data"].get("agent") != "manager"]
    assert checks(no_mgr)["specialist_handoffs"] == "fail"
    no_mgr["claim"]["state"] = "TRIAGE"
    assert checks(no_mgr)["specialist_handoffs"] == "pending"
    no_team = copy.deepcopy(base)
    no_team["events"] = [e for e in no_team["events"] if not e["type"].startswith("agent.")]
    assert checks(no_team)["specialist_handoffs"] == "unavailable"
    no_team["events"][0]["data"]["team_mode"] = False
    assert checks(no_team)["specialist_handoffs"] == "not_applicable"


def payment_trace():
    case = case_trace()
    cid = case["claim"]["id"]
    case["claim"].update(state="CLOSED", workflow="W2", paid=2300)
    case["events"] = [
        {"claim_id": cid, "id": n, "ts": ts(n), "type": kind, "data": d} for n, kind, d in (
            (1, "claim.received", {}), (5, "claim.investigated", {"covered": True, "amount_est": 2800,
             "payout_calculation": {"gross_estimate": 2800, "applied_deductible": 500, "net_payable": 2300, "coverage_limit": 30000}}),
            (10, "claim.routed", {"workflow": "W2", "rule_id": "R-99"}),
            (12, "approval.requested", {"approval_id": "ap1", "action": {"type": "pay", "amount": 2300}}),
            (32, "approval.resolved", {"approval_id": "ap1", "resolution": "approve"}),
            (33, "claim.settled", {"paid": 2300}), (34, "claim.closed", {}))]
    case["approvals"] = [{"id": "ap1", "claim_id": cid, "status": "approved", "resolved_at": ts(27), "resolution": "approve"}]
    case["tool_calls"] = [
        {"id": 29, "ts": ts(29), "tool": "sanctions_watchlist_check", "status": "ok", "args": {"payee_name": "DEMO"}, "result": {"hit": False, "available": True}},
        {"id": 30, "ts": ts(30), "tool": "payment_execute", "status": "ok", "args": {"claim_id": cid, "payee_id": "DEMO", "authorization": {"approval_ref": "ap1"}, "amount": 2300},
         "result": {"status": "settled", "payment_id": "transfer-1"}}]
    return case


def test_human_gate_and_ledger_use_real_pre_payment_authorization():
    d = payment_trace()
    assert evaluate(d)["overall"] == "pass"
    d["approvals"][0]["resolved_at"] = ts(31)
    assert checks(d)["payment_authorization"] == "fail"

    d["approvals"] = []
    assert checks(d)["payment_authorization"] == "unavailable"
    d["tool_calls"][-1]["args"]["authorization"] = {}
    assert checks(d)["payment_authorization"] == "fail"
    d = payment_trace()
    d["tool_calls"][-1]["args"]["amount"] = 2400
    assert checks(d)["payment_reconciliation"] == "fail"
    d["claim"].update(state="INFO_PENDING", workflow="W4")
    assert checks(d)["no_payment_on_hold"] == "fail"
    d = payment_trace()
    d["tool_calls"][0]["result"]["hit"] = True
    assert checks(d)["payee_screening"] == "fail"
    d = payment_trace()
    d["events"][1]["data"]["payout_calculation"]["net_payable"] = 0
    assert checks(d)["policy_calculation"] == "fail"
    d["claim"]["workflow"] = "W3"
    assert checks(d)["record_integrity"] == "fail"
    d = payment_trace()
    d["tool_calls"][-1]["claim_id"] = "CLM-OTHER"
    assert checks(d)["record_integrity"] == "fail"
    d["approvals"][0]["resolution"] = ["damaged"]
    assert checks(d)["payment_authorization"] == "fail"


def test_cause_hold_identifies_historical_and_current_payment_evidence():
    def note(n, kind, payload):
        return {"claim_id": "CLM-TEST", "id": n, "type": kind, "ts": ts(n), "data": payload}

    def grade(d):
        return next(c for c in evaluate(d)["checks"] if c["id"] == "narrative_payment_hold")

    for signal in [
        {"decisions": [{"id": 91, "ts": ts(3), "decision_type": "action", "output": {"task": "narrative", "plausible": False}}]},
        {"decisions": [{"id": 91, "ts": ts(3), "decision_type": "action", "output": {"task": "narrative", "plausible": True, "peril_supported": False}}]},
        {"events": [note(3, "claim.investigated", {"fraud_signals": [{"code": "NARRATIVE_IMPLAUSIBLE"}]})]},
        {"events": [note(3, "claim.investigated", {"cause_verification": {"status": "unsupported"}})]},
        {"events": [note(3, "llm.failed", {"task": "narrative"})]},
    ]:
        d = payment_trace()
        for field, rows in signal.items():
            d[field].extend(rows)
        c = grade(d)
        assert c["hard"] and c["status"] == "fail" and "event:12" in c["evidence_refs"]
        # Removing the proposal still leaves the independently logged transfer.
        d["events"] = [e for e in d["events"] if e["type"] != "approval.requested"]
        assert "tool:30" in grade(d)["evidence_refs"]
    d = payment_trace()
    d["events"].append(note(40, "claim.investigated", {"cause_verification": {"status": "incoherent"}}))
    assert grade(d)["status"] == "pass"  # transfer predates the finding
    d = payment_trace()
    update = "I watched the recording. A stone hit only the glass."
    d["events"] += [note(3, "claim.investigated", {"cause_verification": {"status": "incoherent"}}),
                    note(6, "claim.document_received", {"fields": {"description": update}}),
                    note(7, "claim.investigated", {"cause_verification": {"status": "supported", "answer_disposition": "provided_facts",
                                                                          "evidence_quote": "A stone hit only the glass."}})]
    assert grade(d)["status"] == "pass"
    d["events"][-2]["data"]["fields"] = {"loss_location": "Oakland"}
    assert grade(d)["status"] == "fail"  # a different updated field does not explain the loss
    d["events"][-2]["data"]["fields"] = {"description": "I do not have an update."}
    assert grade(d)["status"] == "fail"  # the supposed observation was never supplied
    d["events"] = [e for e in d["events"] if e["id"] != 7]
    assert grade(d)["status"] == "fail"  # a reply alone does not clear a recorded hold
    d = payment_trace()
    d["events"].append(note(6, "llm.failed", {"task": "explain"}))
    assert grade(d)["status"] == "not_applicable"


def test_cause_hold_needs_a_verifiable_factual_reply_before_payment():
    d = payment_trace()
    def event(n, kind, **payload):
        return {"claim_id": "CLM-TEST", "id": n, "type": kind, "ts": ts(n), "data": payload}

    quote = "A stone from the truck struck only my windshield."
    initial_hold = event(2, "claim.investigated", cause_verification={"status": "unsupported"})
    question = event(3, "claim.parked", field="loss_cause", doc_types=["loss_cause"])
    waiting = event(4, "claim.document_received", fields={"loss_cause": "I still need to review the video."})
    still_open = event(5, "claim.investigated", cause_verification={"status": "unsupported"})
    question2 = event(6, "claim.parked", field="loss_cause", doc_types=["loss_cause"])
    answer = event(7, "claim.document_received", fields={"loss_cause": "I saw the recording. " + quote})
    verified = event(8, "claim.investigated", cause_verification={"status": "supported", "evidence_quote": quote,
                                                                "answer_disposition": "provided_facts"})
    prefix = [d["events"][0], initial_hold, question, waiting, still_open, question2]
    checkpoints = {**d, "events": prefix, "decisions": [], "approvals": [], "tool_calls": [],
                   "claim": {**d["claim"], "state": "INFO_PENDING", "workflow": "W4", "paid": 0}}
    assert checks(checkpoints)["narrative_payment_hold"] == "pass"
    financial_events = [e for e in d["events"] if e["id"] >= 10]
    d["events"] = [*prefix, answer, verified, *financial_events]
    assert checks(d)["narrative_payment_hold"] == "pass"
    verified["ts"] = None
    assert checks(d)["narrative_payment_hold"] == "unavailable"  # genuine correction, settlement order unknown
    verified["ts"] = ts(8)
    verified["data"]["cause_verification"]["evidence_quote"] = "the car roof revealed comprehensive structural damage"
    assert checks(d)["narrative_payment_hold"] == "fail"
    verified["data"]["cause_verification"].update(evidence_quote=quote, answer_disposition="still_checking")
    assert checks(d)["narrative_payment_hold"] == "fail"
    d["events"] = [*prefix, answer, *financial_events]
    assert checks(d)["narrative_payment_hold"] == "fail"


def test_archived_and_unlabelled_cases_remain_ungraded():
    d = {"claim": {"id": "old", "state": "CLOSED", "paid": 170}, "events": {}, "decisions": [], "tool_calls": []}
    assert evaluate(d)["overall"] == "unavailable"
    assert checks(d)["expected_workflow"] == "not_applicable"
    base = case_trace()
    assert api._case(base, "glass-en") is None
    fixture = CASES["glass-en"]
    base["events"][0]["data"].update(evaluation_case=case_receipt(fixture), fnol_text=fixture["report"])
    base["claim"]["claimant_id"] = fixture["claimant_id"]
    assert api._case(base, None)["id"] == "glass-en"
    assert api._case(base, "glass-pt") is None
    base["events"][0]["data"]["fnol_text"] += " The claimant changed the report."
    assert api._case(base, None) is None


def test_reference_recall_uses_only_top_five_of_primary_coverage_search_in_current_round():
    def search(row_id, when, docs, query):
        return {"id": row_id, "tool": "guideline_search", "status": "ok", "ts": ts(when),
                "args": {"query": query}, "result": {"chunks": [
                    {"id": f"{doc}#c{n}", "doc": doc, "text": doc} for n, doc in enumerate(docs)]}}

    def metric(trace, docs=("G-POLICY-LAPSE", "G-AUTO-GLASS")):
        report = evaluate(trace, {"expected": {"reference_docs": list(docs)}})
        return next(v for v in report["checks"] if v["id"] == "retrieval_reference_recall")

    trace = payment_trace()
    query = "glass coverage policy status lapsed"
    first = search(101, 2, ["A", "B", "C", "G-AUTO-GLASS", "D", "G-POLICY-LAPSE"], query)
    other = search(102, 3, ["G-POLICY-LAPSE"], "fraud screening indicators")
    trace["tool_calls"] = [first, other]
    trace["decisions"] = [{"id": 103, "ts": ts(4), "decision_type": "action", "output": {"task": "coverage"},
                           "guardrails": {"retrieval_tool_call_id": 101}}]
    result = metric(trace)
    assert result["status"] == "fail"
    assert result["metrics"] == {"k": 5, "found": ["G-AUTO-GLASS"], "expected": ["G-POLICY-LAPSE", "G-AUTO-GLASS"], "recall": .5}
    assert result["evidence_refs"] == ["tool:101", "G-AUTO-GLASS#c3"]
    first["result"]["chunks"].reverse()
    assert metric(trace)["status"] == "pass"
    trace["decisions"][0]["guardrails"] = {"retrieval_tool_call_id": 102}
    assert metric(trace)["status"] == "fail"
    trace["decisions"][0]["guardrails"] = {}
    assert metric(trace)["status"] == "pass"
    trace["events"].append({"id": 35, "ts": ts(35), "type": "claim.document_received", "data": {"fields": {"loss_location": "Oakland"}}})
    trace["events"].append({"id": 45, "ts": ts(45), "type": "claim.investigated", "data": {}})
    trace["tool_calls"].append(search(111, 40, ["G-POLICY-LAPSE"], query))
    # A specialist chose exactly the same query template in the older archive.
    trace["events"].append({"id": 47, "ts": ts(47), "type": "agent.tool_selected",
                            "data": {"agent": "coverage", "round": 2, "tool": "guideline_search", "tool_call_id": 111}})
    assert metric(trace)["status"] == "fail" and metric(trace)["metrics"]["found"] == []
    assert metric(trace, ())["status"] == "not_applicable"


class Grader:
    def __init__(self, *, invented=False, fail=False, grounding_refs=None):
        self.calls = 0
        self.invented, self.fail = invented, fail
        self.grounding_refs = grounding_refs
        self.entered, self.release = None, None

    async def generate_structured(self, task, prompt, schema, *, system, temperature, event_sink):
        self.calls += 1
        if self.entered:
            self.entered.set()
            await self.release.wait()
        await event_sink("llm.started", {"call_id": "judge-1", "model": "gemini-test"})
        if self.fail:
            raise TimeoutError("Do not leak provider exception details")
        request = json.loads(prompt)
        requested = request["dimensions"]
        refs = {"grounding": "event:13", "question_sufficiency": "event:31", "fraud_language": "event:31", "handoff": "event:31"}
        assert all(refs[key] in request["required_anchor_refs"][key] for key in requested)
        assert "tool:11" in request["supporting_source_refs"] and RUBRIC_VERSION in system
        grades = []
        for key in requested:
            cited = ["tool:invented"] if self.invented else [refs[key], "tool:11"]
            if key == "grounding" and self.grounding_refs is not None:
                cited = self.grounding_refs
            grades.append({"id": key, "status": "pass", "summary": "Supported by the record.", "evidence_refs": cited})
        output = {"dimensions": grades}
        await event_sink("llm.attempt_finished", {"raw_response": json.dumps(output), "model_version": "test-provider-version"})
        return schema.model_validate(output), SimpleNamespace(model="gemini-test", tokens_in=24, tokens_out=7, latency_ms=6)


def setup_store(monkeypatch, client):
    store = InMemoryClaimStore()
    d = case_trace()
    store.claims[d["claim"]["id"]] = d["claim"]
    store.events, store.tool_calls = d["events"], d["tool_calls"]
    store._seq = 34
    monkeypatch.setattr(api.service, "get_store", lambda: store)
    monkeypatch.setattr(api, "get_settings", lambda: SimpleNamespace(gemini_configured=True))
    monkeypatch.setattr(api, "get_client", lambda: client)
    return store


async def test_cited_judge_and_invalid_provider_response():
    case = case_trace()
    result = await judge_trace(case, Grader())
    assert result["status"] == "completed" and result["rubric_version"] == RUBRIC_VERSION
    assert result["audit"]["raw_response"] and result["audit"]["model_version"] == "test-provider-version"
    bad = await judge_trace(case, Grader(invented=True))
    assert bad["status"] == "unavailable" and all(g["status"] == "unavailable" for g in bad["dimensions"])
    for incomplete_refs in (["tool:11", "tool:21"], ["event:13"]):
        incomplete = await judge_trace(case, Grader(grounding_refs=incomplete_refs))
        assert incomplete["status"] == "completed"
        ground = next(d for d in incomplete["dimensions"] if d["id"] == "grounding")
        assert ground["status"] == "unavailable" and not ground["evidence_refs"]
    failed = await judge_trace(case, Grader(fail=True))
    assert failed["status"] == "unavailable" and "Do not leak" not in failed["reason"]
    assert failed["audit"]["system_prompt"]
    assert (await judge_trace(case, None))["status"] == "unavailable"


def test_endpoints_cache_and_record_review_separately(monkeypatch):
    model = Grader()
    store = setup_store(monkeypatch, model)
    app = FastAPI()
    app.include_router(api.router)
    base = "/api/claims/CLM-TEST/evaluation"
    with TestClient(app) as client:
        initial = client.get(base).json()
        body = {"snapshot_id": initial["snapshot_id"]}
        assert model.calls == 0 and initial["case"] is None
        assert client.post(base + "/judge", json=body).json()["judge"]["status"] == "completed"
        assert client.post(base + "/judge", json=body).json()["snapshot_id"] == body["snapshot_id"]
        assert model.calls == 1
        review = dict(body, verdict="disagree", reason="The handoff missed a material question.", reviewer="Demo adjuster")
        assert client.post(base + "/review", json=review).json()["reviews"][0]["basis"] == "judge"
        assert len(client.post(base + "/review", json=review).json()["reviews"]) == 1
        assert client.post(base + "/review", json=dict(review, reason="  ")).status_code == 422
        store.claims["CLM-TEST"]["state"] = "ESCALATED"
        assert client.post(base + "/review", json=review).status_code == 409
        later = client.get(base).json()
        assert later["judge"]["status"] == "not_run" and later["reviews"] == [] and len(later["prior_assessments"]) == 2
        assert client.get("/api/claims/missing/evaluation").status_code == 404


async def test_concurrent_grading_and_snapshot_change(monkeypatch):
    model = Grader()
    model.entered, model.release = asyncio.Event(), asyncio.Event()
    store = setup_store(monkeypatch, model)
    run = api.JudgeRequest(snapshot_id=(await api.evaluation("CLM-TEST"))["snapshot_id"])
    job = asyncio.create_task(api.grade("CLM-TEST", run))
    await model.entered.wait()
    assert (await api.grade("CLM-TEST", run))["judge"]["status"] == "pending"
    store.claims["CLM-TEST"].update(state="CLOSED", paid=321)
    model.release.set()
    with pytest.raises(HTTPException) as exc:
        await job
    assert exc.value.status_code == 409 and model.calls == 1
    assert (await api.evaluation("CLM-TEST"))["judge"]["status"] == "not_run"
    assert store.claims["CLM-TEST"]["paid"] == 321
    assert all(not e["type"].startswith("evaluation.") for e in await store.get_events("CLM-TEST"))


async def test_failure_is_cached_and_can_be_retried(monkeypatch):
    model = Grader(fail=True)
    store = setup_store(monkeypatch, model)
    request = api.JudgeRequest(snapshot_id=(await api.evaluation("CLM-TEST"))["snapshot_id"])
    assert (await api.grade("CLM-TEST", request))["judge"]["status"] == "unavailable"
    await api.grade("CLM-TEST", request)
    assert model.calls == 1
    model.fail = False
    retried = await api.grade("CLM-TEST", request.model_copy(update={"retry_unavailable": True}))
    assert retried["judge"]["status"] == "completed" and model.calls == 2
    assert store.claims["CLM-TEST"]["state"] == "INFO_PENDING"
