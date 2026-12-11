"""Verify the stored model trace at the provider boundary without a network or database."""

import asyncio
import hashlib
import json
import re
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from google.genai import types
from google.genai.errors import ClientError
from langgraph.checkpoint.memory import MemorySaver

from adjuster_zero.api import service
from adjuster_zero.domain.aggregate import ClaimAggregate
from adjuster_zero.graph.lifecycle import run_claim
from adjuster_zero.llm import GeminiClient, TaskKind
from adjuster_zero.llm.errors import EscalateToHuman
from adjuster_zero.main import app
from adjuster_zero.persistence import InMemoryClaimStore
from adjuster_zero.planner.schemas import LetterDraft


def _client(responder):
    calls = []

    async def generate_content(**request):
        calls.append(request)
        text = responder(request, len(calls))
        if isinstance(text, types.GenerateContentResponse):
            return text
        return SimpleNamespace(text=text, model_version="test-version", response_id=f"reply-{len(calls)}",
                               candidates=[SimpleNamespace(finish_reason="STOP")],
                               usage_metadata=SimpleNamespace(prompt_token_count=70, candidates_token_count=9))

    client = GeminiClient(api_key="test-key")
    client._client = SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=generate_content)))
    return client, calls


def test_retry_downgrade_and_repair_preserve_each_public_response_and_exact_request(monkeypatch):
    monkeypatch.setattr("adjuster_zero.llm.client._BASE_BACKOFF_SEC", 0)
    invalid = ' {"subject": 19} '
    valid = '{\n  "subject": "Claim update", "body": "Ready for review."\n}'

    def respond(_request, n):
        if n <= 2:
            raise ClientError(429, {"error": {"message": "provider-private"}})
        return invalid if n == 3 else valid

    client, calls = _client(respond)
    events = []
    async def sink(kind, data):
        events.append((kind, data))

    result, meta = asyncio.run(client.generate_structured(
        TaskKind.LETTER, "write the draft", LetterDraft, system="Use the file.", event_sink=sink))
    assert result.body == "Ready for review."
    assert meta.call_id and {data["call_id"] for _, data in events} == {meta.call_id}
    starts = [d for kind, d in events if kind == "llm.attempt_started"]
    ends = [d for kind, d in events if kind == "llm.attempt_finished"]
    assert [s["attempt"] for s in starts] == [1, 2, 3, 4]
    assert [s["model"] for s in starts] == [c["model"] for c in calls]
    # Each fresh validation request starts at the configured task tier. A
    # downgrade during the initial request remains visible even if repair succeeds on flash.
    assert starts[0]["model"] == starts[3]["model"] != starts[2]["model"]
    assert [s["request_kind"] for s in starts] == ["initial", "initial", "initial", "repair"]
    assert [e["status"] for e in ends] == ["error", "error", "response", "response"]
    assert [e.get("http_status") for e in ends[:2]] == [429, 429]
    assert [e["raw_response"] for e in ends[2:]] == [invalid, valid]
    assert ends[-1]["provider_response_id"] == "reply-4" and ends[-1]["model_version"] == "test-version"
    assert ends[-1]["finish_reason"] == "STOP"
    header = events[0][1]
    assert header["response_schema"] == LetterDraft.model_json_schema() and header["response_mime_type"] == "application/json"
    assert header["prompt"] == calls[0]["contents"] and header["system_prompt"] == calls[0]["config"].system_instruction
    repair = next(d["repair_prompt"] for k, d in events if k == "llm.schema_repair")
    assert repair == calls[3]["contents"] and invalid in repair
    assert events[-1][1]["tokens_in"] == 140 and events[-1][1]["tokens_out"] == 18
    assert events[-1][1]["attempt_count"] == 4
    assert "provider-private" not in repr(events)


@pytest.mark.parametrize("outputs, reason", [(["bad", "still bad"], "SCHEMA_VIOLATION"), ([None], "LLM_EMPTY")])
def test_failed_validation_or_empty_output_is_preserved(outputs, reason):
    client, _ = _client(lambda _request, n: outputs[n - 1])
    events = []
    async def sink(kind, data):
        events.append((kind, data))
    with pytest.raises(EscalateToHuman):
        asyncio.run(client.generate_structured(TaskKind.LETTER, "draft", LetterDraft, event_sink=sink))
    assert events[-1][0] == "llm.failed" and events[-1][1]["reason_code"] == reason
    assert [d["raw_response"] for k, d in events if k == "llm.attempt_finished"] == outputs


def test_provider_private_parts_are_excluded_from_the_public_trace():
    public = '{"subject":"Update","body":"Ready for review."}'
    response = types.GenerateContentResponse(candidates=[types.Candidate(
        finish_reason=types.FinishReason.STOP, content=types.Content(parts=[
            types.Part(text="PRIVATE_PART_SENTINEL", thought=True), types.Part(text=public)]))])
    client, _ = _client(lambda *_: response)
    events = []
    async def sink(kind, data):
        events.append((kind, data))
    asyncio.run(client.generate_structured(TaskKind.LETTER, "draft", LetterDraft, event_sink=sink))
    assert next(d["raw_response"] for k, d in events if k == "llm.attempt_finished") == public
    assert "PRIVATE_PART_SENTINEL" not in repr(events)


def test_photo_and_on_demand_explanation_share_the_claim_trace_without_storing_image_bytes(monkeypatch):
    store = InMemoryClaimStore()
    photo = b"private-test-photo-payload"
    outputs = [{"peril": "glass", "description": "A cracked windshield.", "visible_damage": ["glass crack"]},
               {"summary": "The claim arrived.", "steps": [], "citations": []}]
    def respond(_request, n):
        if n == 4:
            raise TimeoutError("test")
        return json.dumps(outputs[0 if n == 1 else 1])
    client, calls = _client(respond)
    monkeypatch.setattr(service, "get_client", lambda: client)
    monkeypatch.setattr(service, "get_store", lambda: store)
    monkeypatch.setattr(service, "get_settings", lambda: SimpleNamespace(gemini_configured=True))
    async def stop_after_intake(*_args):
        pass
    monkeypatch.setattr(service, "_run_fresh", stop_after_intake)

    async def run():
        result = await service.inject_vision(photo, "image/jpeg", "POL-88341")
        await asyncio.gather(*service._running)
        assert await service.explain(result["claim_id"]) == outputs[1]
        assert await service.explain(result["claim_id"]) == outputs[1]
        with pytest.raises(EscalateToHuman):
            await service.explain(result["claim_id"])
        assert (await store.get_claim(result["claim_id"]))["state"] == "RECEIVED"
    asyncio.run(run())
    starts = [e["data"] for e in store.events if e["type"] == "llm.started"]
    assert [d["task"] for d in starts] == ["vision", "explain", "explain", "explain"]
    assert len({d["call_id"] for d in starts}) == len(starts)
    assert [d["guardrails"]["call_id"] for d in store.decisions] == [s["call_id"] for s in starts[:3]]
    assert starts[0]["attachments"] == [{"mime_type": "image/jpeg", "byte_length": len(photo),
                                        "sha256": hashlib.sha256(photo).hexdigest()}]
    assert starts[0]["prompt"] == calls[0]["contents"][-1]
    assert starts[1]["prompt"] == calls[1]["contents"] and "llm.attempt_finished" not in starts[1]["prompt"]
    assert starts[1]["prompt"] == starts[2]["prompt"] == starts[3]["prompt"]
    assert "private-test-photo-payload" not in repr(store.events) and "private-test-photo-payload" not in repr(store.decisions)


def test_failed_photo_is_findable_without_an_unhandled_received_claim(monkeypatch):
    store = InMemoryClaimStore()
    def timeout(*_args):
        raise TimeoutError("private-provider-details")
    client, _ = _client(timeout)
    monkeypatch.setattr(service, "get_client", lambda: client)
    monkeypatch.setattr(service, "get_store", lambda: store)
    monkeypatch.setattr(service, "get_settings", lambda: SimpleNamespace(gemini_configured=True))
    with TestClient(app) as http:
        failure = http.post("/api/claims/inject_vision", json={"image_base64": "aGVsbG8=", "mime": "image/png"})
        assert failure.status_code == 503
        detail = http.get(f"/api/claims/{failure.headers['X-Claim-ID']}").json()
        assert detail["claim"]["state"] == "ESCALATED"
        assert [e["type"] for e in detail["events"]] == [
            "claim.received", "llm.started", "llm.attempt_started", "llm.attempt_finished", "llm.failed", "claim.escalated"]
        assert "private-provider-details" not in str(detail)


def test_rag_decisions_point_to_the_specific_search_used():
    store = InMemoryClaimStore()
    fnol = "On 2026-06-08 hail dented my parked car in Oakland. Policy POL-55200."

    def respond(request, _n):
        schema = request["config"].response_schema.__name__
        if schema == "FnolExtraction":
            facts = {"policy_number": "POL-55200", "loss_location": "Oakland", "loss_date": "2026-06-08"}
            return json.dumps({"fields": [{"name": k, "value": v, "confidence": 0.99} for k, v in facts.items()],
                               "overall_completeness": 1})
        if schema == "LiveClaimClassification":
            return json.dumps({"line": "auto", "peril": "hail", "severity": 2, "complexity": "low", "confidence": 0.98,
                               "reported_event": True, "intent_status": "not_indicated", "intent_quote": "", "mechanism_quote": "hail dented"})
        if schema == "CoverageDetermination":
            chunk = re.search(r"Guideline chunks:\n\[([^\]]+)\]", request["contents"]).group(1)
            return json.dumps({"covered": True, "confidence": 0.98, "applicable_coverage": "AUTO-COMP", "citations": [chunk]})
        if schema == "LiveNarrativeAssessment":
            return json.dumps({"plausible": True, "coherence": 0.99, "peril_supported": True, "evidence_quote": "hail dented",
                               "question": "Where was the vehicle during the hailstorm?", "reported_event": True,
                               "intent_status": "not_indicated", "intent_quote": "", "mechanism_quote": "hail dented"})
        assert schema == "TiebreakDecision"
        return json.dumps({"workflow": "W3", "confidence": 0.8, "rationale": "Review the prior history."})

    client, _ = _client(respond)
    async def run():
        deps = await service._build_deps(store, client)
        deps.ground_coverage = True
        result = await run_claim(ClaimAggregate(id="TRACE-RAG", claimant_id="CLMT-004", fnol_text=fnol),
                                 deps, checkpointer=MemorySaver())
        assert result.rule_id == "R-06"
    asyncio.run(run())
    decisions = [d for d in store.decisions if "retrieval_tool_call_id" in d["guardrails"]]
    assert len(decisions) == 2
    ids = {d["guardrails"]["retrieval_tool_call_id"] for d in decisions}
    assert ids == {t["id"] for t in store.tool_calls if t["tool"] == "guideline_search"}
    for decision in decisions:
        refs = decision["guardrails"]
        header = next(e["data"] for e in store.events if e["type"] == "llm.started" and e["data"]["call_id"] == refs["call_id"])
        assert header["retrieval_tool_call_id"] == refs["retrieval_tool_call_id"]
        tool = next(t for t in store.tool_calls if t["id"] == refs["retrieval_tool_call_id"])
        assert all(chunk["id"] in header["prompt"] for chunk in tool["result"]["chunks"])
