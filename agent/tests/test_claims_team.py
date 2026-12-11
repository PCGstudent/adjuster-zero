"""Exercise specialist tool selection, grounded handoffs and resume at the SDK boundary."""

import asyncio
import base64
import hashlib
from pathlib import Path
from types import SimpleNamespace

import pytest
from httpx import ASGITransport, AsyncClient
from langgraph.checkpoint.memory import MemorySaver

from adjuster_zero.api import service
from adjuster_zero.domain.aggregate import ClaimAggregate
from adjuster_zero.domain.states import ClaimState, Workflow
from adjuster_zero.graph.lifecycle import resume_claim, run_claim
from adjuster_zero.main import app
from adjuster_zero.persistence import InMemoryClaimStore
from adjuster_zero.planner.team import ROLE_TOOLS

from .claims_sdk import ScriptedProvider, _dependencies

NOTICE = "On 2026-06-08, hail dented the roof of my parked car in Oakland. Policy POL-55200."


async def _start(provider, *, claimant="CLMT-004", notice=NOTICE):
    store = InMemoryClaimStore()
    deps = await _dependencies(store, provider.client)
    saver = MemorySaver()
    claim = ClaimAggregate(id="TEAM-TEST", claimant_id=claimant, fnol_text=notice, team_mode=True)
    final = await run_claim(claim, deps, checkpointer=saver)
    return final, store, deps, saver


def _events(store, name):
    return [e["data"] for e in store.events if e["type"] == name]


@pytest.mark.parametrize(("reply", "end_state", "end_rule"), [
    ("outdoors on the street throughout the storm", ClaimState.REVIEW_PENDING, "R-06"),
    ("inside a sealed garage throughout", ClaimState.ESCALATED, "R-04"),
    ("I honestly don't know", ClaimState.REVIEW_PENDING, "R-06"),
])
def test_hail_clarification_and_current_finding_provenance(reply, end_state, end_rule):
    planner = ScriptedProvider()

    async def run():
        initial, store, deps, saver = await _start(planner)
        assert initial.state == ClaimState.INFO_PENDING, initial.reason_code
        assert initial.rule_id == "R-TEAM-CLARIFY" and initial.workflow == Workflow.W4
        [parked] = _events(store, "claim.parked")
        assert parked["doc_types"] == ["vehicle_exposure"] and "?" in parked["question"]
        end = await resume_claim(deps, checkpointer=saver, thread_id=initial.id,
                                 resume_value={"fields": {"vehicle_exposure": reply}})
        assert (end.id, end.state, end.rule_id) == (initial.id, end_state, end_rule)
        assert end.team_mode and end.team_exposure_reply == reply and end.replan_count == 1
        assert len([e for e in _events(store, "agent.finding") if e["action"] == "clarify"]) == 1
        assert end.financials.paid == 0 and not any(t["tool"] == "payment_execute" for t in store.tool_calls)
        decisions = {d["guardrails"]["call_id"]: d for d in store.decisions if "call_id" in d["guardrails"]}
        starts = {s["call_id"]: s for s in _events(store, "llm.started")}
        tools = {t["id"]: t for t in store.tool_calls}
        assert "TiebreakDecision" not in planner.schemas
        for round_no in (1, 2):
            findings = {e["agent"]: e for e in _events(store, "agent.finding") if e["round"] == round_no}
            assert set(findings) == {"coverage", "investigation", "manager"}
            selections = [e for e in _events(store, "agent.tool_selected") if e["round"] == round_no]
            assert len(selections) == 2
            for selection in selections:
                role = selection["agent"]
                actual_tool = tools[selection["tool_call_id"]]
                assert actual_tool["tool"] == selection["tool"] and actual_tool["tool"] in ROLE_TOOLS[role]
                assert actual_tool["risk_tier"] == 0
                assert f"tool:{actual_tool['id']}" in findings[role]["evidence_refs"]
                assert set(findings[role]["evidence_refs"]) <= set(selection["evidence_refs"])
            for role, finding in findings.items():
                header = starts[finding["call_id"]]
                record = decisions[finding["call_id"]]
                assert header["agent"] == role and header["round"] == round_no
                assert record["prompt"] == header["prompt"] and record["system_prompt"] == header["system_prompt"]
            handoffs = {e["agent"]: e["to"] for e in _events(store, "agent.handoff") if e["round"] == round_no}
            assert handoffs == {"coverage": "manager", "investigation": "manager", "manager": "claimant" if round_no == 1 else "router"}
        assert [e["manager_call_id"] for e in _events(store, "claim.routed")] == [
            f["call_id"] for f in _events(store, "agent.finding") if f["agent"] == "manager"]
    asyncio.run(run())


@pytest.mark.parametrize(("kwargs", "reason"), [
    ({"bad_tool": True}, "AGENT_TOOL_NOT_ALLOWED"),
    ({"bad_ref": True}, "AGENT_EVIDENCE_UNVERIFIED"),
])
def test_prohibited_read_or_fabricated_reference_cannot_authorize_an_action(kwargs, reason):
    async def run():
        result, store, *_ = await _start(ScriptedProvider(**kwargs))
        assert result.state == ClaimState.ESCALATED and result.reason_code == reason
        assert not _events(store, "claim.routed")
        assert not any(t["tool"] == "payment_execute" for t in store.tool_calls)
    asyncio.run(run())


async def test_mixed_real_and_invented_citations_repair_against_the_current_read_before_handoff():
    result, store, *_ = await _start(ScriptedProvider(bad_ref_once=True))
    assert result.state == ClaimState.INFO_PENDING
    for role in ("coverage", "investigation"):
        [selected] = [e for e in _events(store, "agent.tool_selected") if e["agent"] == role]
        [finding] = [e for e in _events(store, "agent.finding") if e["agent"] == role]
        [header] = [e for e in _events(store, "llm.started") if e["call_id"] == finding["call_id"]]
        allowed = header["response_schema"]["properties"]["evidence_refs"]["items"]["enum"]
        assert allowed == selected["evidence_refs"] and set(finding["evidence_refs"]) <= set(allowed)
        attempts = [e for e in _events(store, "llm.attempt_finished") if e["call_id"] == finding["call_id"]]
        assert len(attempts) == 2 and "made-up" in attempts[0]["raw_response"] and "made-up" not in attempts[1]["raw_response"]


def test_injury_rule_precedes_unauthorized_team_vote():
    async def run():
        result, store, *_ = await _start(ScriptedProvider(injury=True, ignore_authority=True))
        assert (result.workflow, result.rule_id) == (Workflow.W5, "R-05")
        manager = next(f for f in _events(store, "agent.finding") if f["agent"] == "manager")
        assert manager["action"] == "confirm" and "recommendation" not in manager
        raw = next(d for d in store.decisions if d["output"].get("task") == "team_manager")
        assert raw["output"]["recommendation"] == "W3"
    asyncio.run(run())


@pytest.mark.parametrize(("notice", "claimant", "workflow", "rule"), [
    (NOTICE.replace(" in Oakland", ""), "CLMT-004", Workflow.W4, "R-01"),
    (NOTICE.replace("POL-55200", "POL-77120"), "CLMT-002", Workflow.W2, "R-02"),
    ("On 2026-01-15, windshield cracked by a rock on the freeway in Oakland. Policy POL-55200.",
     "CLMT-004", Workflow.W3, "R-00"),
    ("On 2026-06-08, a stone cracked my windshield in Oakland. Policy POL-88341.",
     "CLMT-001", Workflow.W1, "R-03"),
])
def test_model_cannot_overrule_required_intake_denial_duplicate_or_clean_glass(notice, claimant, workflow, rule):
    async def run():
        result, store, *_ = await _start(ScriptedProvider(ignore_authority=True), claimant=claimant, notice=notice)
        assert (result.workflow, result.rule_id) == (workflow, rule), result.reason_code
        assert (result.financials.paid > 0) == (workflow == Workflow.W1)
        if workflow == Workflow.W4:
            assert _events(store, "claim.parked")[-1]["doc_types"] == ["loss_location"]
        finding = next(f for f in _events(store, "agent.finding") if f["agent"] == "manager")
        assert finding["action"] == "confirm" and "recommendation" not in finding
    asyncio.run(run())


def test_team_intake_availability_and_evaluation_provenance(monkeypatch):
    store = InMemoryClaimStore()
    settings = SimpleNamespace(gemini_configured=False)
    monkeypatch.setattr(service, "get_settings", lambda: settings)
    monkeypatch.setattr(service, "get_store", lambda: store)
    monkeypatch.setattr(service, "get_client", lambda: ScriptedProvider().client)
    entered = []
    async def intake(agg, *_):
        entered.append(agg)
    monkeypatch.setattr(service, "_run_fresh", intake)
    provenance = {"id": "benchmark-only-id", "version": "1", "input_sha256": "benchmark-only-hash"}

    async def run():
        with pytest.raises(service.TeamUnavailable):
            await service.inject_custom(NOTICE, team_mode=True)
        assert not store.events
        settings.gemini_configured = True
        cid = await service.inject_custom(NOTICE, team_mode=True, evaluation_case=provenance)
        await asyncio.gather(*service._running)
        [received] = _events(store, "claim.received")
        assert received["evaluation_case"] == provenance and entered[0].team_mode
        assert provenance["id"] not in str(entered[0].model_dump())
        assert provenance["id"] not in service._explain_context({
            "claim": await store.get_claim(cid), "events": store.events})
    asyncio.run(run())


def _wire_photo_api(monkeypatch, provider, *, configured=True):
    store = InMemoryClaimStore()
    settings = SimpleNamespace(gemini_configured=configured, db_configured=False)
    monkeypatch.setattr(service, "get_settings", lambda: settings)
    monkeypatch.setattr(service, "get_store", lambda: store)
    monkeypatch.setattr(service, "get_client", lambda: provider.client)
    monkeypatch.setattr(service, "_build_deps", _dependencies)
    monkeypatch.setattr(service, "_memory_saver", MemorySaver())
    return store, settings


async def _await_claim_job(claim_id):
    if job := service._claim_jobs.get(claim_id):
        await asyncio.wait_for(asyncio.shield(job), timeout=12)


@pytest.mark.parametrize("background", [False, True])
async def test_team_sample_photo_missing_location_resumes_same_claim_and_model_trace(monkeypatch, background):
    photo = (Path(__file__).resolve().parents[2] / "web/public/samples/windscreen.jpg").read_bytes()
    # Simulate a model transcribing a city from the photo. The location of the
    # insured event must still come from the claimant or the submitted form.
    description = "The windshield shows a large crack. A visible sign reads Oakland."
    provider = ScriptedProvider(photo=description)
    store, settings = _wire_photo_api(monkeypatch, provider)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
        response = await api.post("/api/claims/inject_vision", json={
            "team_mode": True, "background": background, "image_base64": base64.b64encode(photo).decode(),
            "mime": "image/jpeg", "policy_number": "POL-88341", "loss_date": "2026-06-08",
        })
        assert response.is_success
        receipt = response.json()
        claim_id = receipt["claim_id"]
        if background:
            assert set(receipt) == {"claim_id"}
        else:
            assert receipt["description"] == description and receipt["peril"] == "glass"
        await _await_claim_job(claim_id)
        first = (await api.get(f"/api/claims/{claim_id}")).json()
        assert (first["claim"]["id"], first["claim"]["state"]) == (claim_id, "INFO_PENDING")
        assert _events(store, "claim.parked")[-1]["doc_types"] == ["loss_location"]
        [start] = _events(store, "claim.received")
        manifest = [{"mime_type": "image/jpeg", "byte_length": len(photo), "sha256": hashlib.sha256(photo).hexdigest()}]
        assert start["team_mode"] and start["vision"] and start["attachments"] == manifest
        assert start["fnol_text"] == "" and start["intake_fields"]["loss_date"] == "2026-06-08"
        [vision] = [e for e in _events(store, "llm.started") if e["task"] == "vision"]
        assert vision["attachments"] == manifest
        [decision] = [d for d in first["decisions"] if d["output"].get("task") == "vision"]
        assert decision["guardrails"]["call_id"] == _events(store, "claim.vision_described")[0]["call_id"] == vision["call_id"]
        kinds = [e["type"] for e in first["events"]]
        assert kinds.index("claim.vision_described") < kinds.index("agent.started")
        assert len({e["trace_id"] for e in first["events"]}) == 1
        assert all(e["claim_id"] == claim_id for e in first["events"])
        assert len(_events(store, "agent.finding")) == 3 and first["claim"]["paid"] == 0

        payload = {"fields": {"loss_location": "I-80 near Sacramento"}}
        settings.gemini_configured = False
        unavailable = await api.post(f"/api/claims/{claim_id}/documents", json=payload)
        assert unavailable.status_code == 503 and not _events(store, "claim.document_received")
        settings.gemini_configured = True
        resumed = await api.post(f"/api/claims/{claim_id}/documents", json=payload)
        assert resumed.is_success and resumed.json()["claim_id"] == claim_id
        await _await_claim_job(claim_id)
        second = (await api.get(f"/api/claims/{claim_id}")).json()
    assert second["claim"]["state"] == "CLOSED" and second["claim"]["workflow"] == "W1"
    assert second["claim"]["paid"] == 411.20
    assert len(_events(store, "claim.received")) == len(_events(store, "claim.vision_described")) == 1
    assert provider.schemas.count("VisionFnol") == 1
    assert sorted(f["round"] for f in _events(store, "agent.finding")) == [1, 1, 1, 2, 2, 2]
    assert [r["rule_id"] for r in _events(store, "claim.routed")] == ["R-01", "R-03"]


async def test_hail_photo_does_not_establish_where_vehicle_was_during_the_storm(monkeypatch):
    provider = ScriptedProvider(photo="Round dents are visible on the vehicle outdoors.")
    store, _ = _wire_photo_api(monkeypatch, provider)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
        outcome = await api.post("/api/claims/inject_vision", json={
            "team_mode": True, "background": True, "image_base64": "cGhvdG8=", "mime": "image/png",
            "note": "The roof was dented after the hailstorm.", "claimant_id": "CLMT-004",
            "policy_number": "POL-55200", "loss_location": "Oakland", "loss_date": "2026-06-08",
        })
        assert outcome.is_success
        claim_id = outcome.json()["claim_id"]
        await _await_claim_job(claim_id)
        [parked] = _events(store, "claim.parked")
        assert parked["doc_types"] == ["vehicle_exposure"]
        [investigator] = [e for e in _events(store, "agent.finding") if e["agent"] == "investigation"]
        assert investigator["exposure_status"] == "uncertain" and investigator["exposure_quote"] == ""
        submitted = await api.post(f"/api/claims/{claim_id}/documents",
                                   json={"fields": {"vehicle_exposure": "inside a sealed garage throughout"}})
        assert submitted.is_success
        await _await_claim_job(claim_id)
        final = (await api.get(f"/api/claims/{claim_id}")).json()
    assert final["claim"]["state"] == "ESCALATED" and final["claim"]["workflow"] == "W3"
    assert [e["rule_id"] for e in _events(store, "claim.routed")] == ["R-TEAM-CLARIFY", "R-04"]
    assert provider.schemas.count("VisionFnol") == 1


@pytest.mark.parametrize("background", [False, True])
async def test_failed_team_photo_has_a_correlated_vision_call_and_no_specialist_activity(monkeypatch, background):
    provider = ScriptedProvider()
    store, settings = _wire_photo_api(monkeypatch, provider, configured=False)
    body = {"image_base64": "cGhvdG8=", "team_mode": True, "background": background}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
        unavailable = await api.post("/api/claims/inject_vision", json=body)
        assert unavailable.status_code == 503 and not store.claims and not provider.schemas
        settings.gemini_configured = True
        response = await api.post("/api/claims/inject_vision", json=body)
        if background:
            assert response.is_success
            claim_id = response.json()["claim_id"]
        else:
            assert response.status_code == 503
            claim_id = response.headers["X-Claim-ID"]
        await _await_claim_job(claim_id)
        trace = (await api.get(f"/api/claims/{claim_id}")).json()
    assert trace["claim"]["id"] == claim_id and trace["claim"]["state"] == "ESCALATED"
    assert [e["task"] for e in _events(store, "llm.started")] == ["vision"]
    [receipt] = _events(store, "claim.received")
    [vision] = _events(store, "llm.started")
    assert receipt["team_mode"] and vision["attachments"] == receipt["attachments"]
    assert _events(store, "llm.failed")[0]["call_id"] == vision["call_id"]
    assert len(_events(store, "claim.escalated")) == 1 and not trace["decisions"] and not trace["tool_calls"]
    assert not any(e["type"].startswith("agent.") for e in trace["events"])
