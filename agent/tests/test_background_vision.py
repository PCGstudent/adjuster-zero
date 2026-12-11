"""The HTTP client can inspect vision while the provider still holds its response."""

import asyncio
import json
from types import SimpleNamespace

import pytest
from httpx import ASGITransport, AsyncClient

from adjuster_zero.api import service
from adjuster_zero.graph.lifecycle import LifecycleDeps
from adjuster_zero.llm import GeminiClient
from adjuster_zero.main import app
from adjuster_zero.persistence import InMemoryClaimStore
from adjuster_zero.router import RoutingConfig
from adjuster_zero.seed.offline import OfflineGeminiClient
from adjuster_zero.tools import InMemoryIdempotencyStore, ToolExecutor, build_registry


@pytest.mark.parametrize("fails", [False, True])
async def test_background_photo_returns_before_vision_and_preserves_one_job(monkeypatch, fails):
    entered, release = asyncio.Event(), asyncio.Event()
    store = InMemoryClaimStore()
    model = GeminiClient(api_key="test-key")
    description = "A crack crosses the windshield. Only the windshield is damaged."
    graph_tasks = []

    async def provider(**_request):
        entered.set()
        await release.wait()
        if fails:
            raise TimeoutError("controlled provider failure")
        return SimpleNamespace(
            text=json.dumps({"description": description, "peril": "glass", "visible_damage": ["crack"]}),
            candidates=[SimpleNamespace(finish_reason="STOP")],
            usage_metadata=SimpleNamespace(prompt_token_count=28, candidates_token_count=16),
        )

    async def dependencies(claim_store, _planner):
        graph_tasks.append(asyncio.current_task())
        executor = ToolExecutor(build_registry(), idempotency=InMemoryIdempotencyStore(),
                                recorder=claim_store.record_tool_call)
        return LifecycleDeps(claim_store, OfflineGeminiClient(fnol_text=description), executor, RoutingConfig())

    model._client = SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=provider)))
    monkeypatch.setattr(service, "get_client", lambda: model)
    monkeypatch.setattr(service, "get_store", lambda: store)
    monkeypatch.setattr(service, "get_settings", lambda: SimpleNamespace(gemini_configured=True, db_configured=False))
    monkeypatch.setattr(service, "_build_deps", dependencies)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as api:
        try:
            async with asyncio.timeout(4):
                receipt = await api.post("/api/claims/inject_vision", headers={"Origin": "http://localhost:3001"}, json={
                    "background": True, "image_base64": "aGVsbG8=", "mime": "image/png",
                    "policy_number": "POL-88341", "loss_date": "2026-06-08", "loss_location": "Sacramento",
                })
                assert receipt.is_success and set(receipt.json()) == {"claim_id"}
                assert "x-claim-id" in receipt.headers["access-control-expose-headers"].lower()
                case = receipt.json()["claim_id"]
                job = service._claim_jobs[case]
                await entered.wait()
                pending = (await api.get(f"/api/claims/{case}")).json()
            assert pending["claim"]["state"] == "RECEIVED" and not pending["decisions"]
            assert [e["type"] for e in pending["events"]] == ["claim.received", "llm.started", "llm.attempt_started"]
            vision = pending["events"][1]["data"]
            assert vision["task"] == "vision" and vision["prompt"] and vision["attachments"][0]["mime_type"] == "image/png"
            assert not job.done() and not graph_tasks
        finally:
            release.set()
        await asyncio.wait_for(job, timeout=8)
        detail = (await api.get(f"/api/claims/{case}")).json()
    kinds = [e["type"] for e in detail["events"]]
    assert kinds.count("claim.received") == 1
    if fails:
        assert detail["claim"]["state"] == "ESCALATED"
        assert kinds.count("llm.failed") == kinds.count("claim.escalated") == 1
        assert not detail["decisions"] and not graph_tasks
    else:
        assert graph_tasks == [job]
        assert kinds.count("claim.vision_described") == 1 and kinds.index("claim.vision_described") < kinds.index("claim.extracted")
        assert detail["claim"]["state"] == "CLOSED" and detail["claim"]["workflow"] == "W1"
        decision = next(d for d in detail["decisions"] if d["output"].get("task") == "vision")
        assert decision["output"]["description"] == description and decision["guardrails"]["call_id"] == vision["call_id"]
