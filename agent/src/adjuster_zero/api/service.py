"""Service layer: build lifecycle deps, run a claim, and resume a paused one.

With Supabase we use PostgresClaimStore + AsyncPostgresSaver (paused claims
survive a restart; the dashboard reads via Realtime). Without a DB we use a
process-local in-memory store + a shared MemorySaver so interrupt/resume still
works in-process for a local smoke test.
"""

from __future__ import annotations

import asyncio
import uuid
from collections import defaultdict
from collections.abc import Coroutine, Iterable
from datetime import date
from typing import Any

from langgraph.checkpoint.memory import MemorySaver

from ..config import get_settings
from ..domain.aggregate import ClaimAggregate
from ..domain.events import EventType, claim_event
from ..domain.states import ClaimState
from ..graph.lifecycle import (
    InvalidResolution,
    InvalidResume,
    LifecycleDeps,
    model_event_sink,
    record_run_failure,
    resume_claim,
    run_claim,
    validate_resolution,
)
from ..llm import GeminiClient, get_client
from ..llm.client import image_manifest
from ..llm.errors import EscalateToHuman
from ..persistence import InMemoryClaimStore, load_routing_config
from ..persistence.postgres import PostgresClaimStore, PostgresIdempotencyStore
from ..persistence.store import ClaimStore, DecisionRecord
from ..planner import describe_damage, explain_claim
from ..planner.narrative import payment_hold_from_trace
from ..rag.embed import get_embedder
from ..rag.index import build_index
from ..seed.data import CLAIM_HISTORY, SCENARIOS, Scenario, get_scenario
from ..seed.offline import OfflineGeminiClient
from ..tools import InMemoryIdempotencyStore, RagContext, ToolExecutor, build_registry

# Process-local store + checkpointer used only when no DATABASE_URL is configured.
_memory_store = InMemoryClaimStore()
_memory_saver = MemorySaver()
_running: set[asyncio.Task] = set()
_claim_jobs: dict[str, asyncio.Task] = {}
_resuming: set[str] = set()
_memory_idempotency = InMemoryIdempotencyStore()
_rag: RagContext | None = None
_rag_lock = asyncio.Lock()


def get_store() -> ClaimStore:
    return PostgresClaimStore() if get_settings().db_configured else _memory_store


def _narratives() -> dict[str, list[tuple[str, str]]]:
    return {
        cid: [(c["claim_id"], c.get("narrative", "")) for c in claims]
        for cid, claims in CLAIM_HISTORY.items()
    }


async def get_rag() -> RagContext:
    """Build the guideline index + embedder once and cache it for the process."""
    global _rag
    if _rag is None:
        async with _rag_lock:
            if _rag is None:
                _rag = RagContext(
                    index=await build_index(), embedder=get_embedder(),
                    narratives=_narratives(),
                )
    return _rag


async def _build_deps(store: ClaimStore, planner: GeminiClient) -> LifecycleDeps:
    cfg, version = await load_routing_config()
    settings = get_settings()
    idem = PostgresIdempotencyStore() if settings.db_configured else _memory_idempotency
    executor = ToolExecutor(build_registry(await get_rag()), idempotency=idem,
                            recorder=store.record_tool_call)
    return LifecycleDeps(
        store=store, planner=planner, executor=executor,
        routing_config=cfg, config_version=version,
        ground_coverage=settings.gemini_configured,
    )


def _planner(scenario: Scenario | None = None) -> GeminiClient:
    """Real Gemini when a key is configured; otherwise the deterministic offline
    planner (scenario-bound for a fresh run, generic for a resume)."""
    return get_client() if get_settings().gemini_configured else OfflineGeminiClient(
        fnol_text=scenario.fnol_text if scenario else "")


def _new_claim_id() -> str:
    return f"CLM-{date.today().year}-{uuid.uuid4().hex[:12].upper()}"


def _schedule(claim_id: str, store: ClaimStore, job: Coroutine[Any, Any, None], *,
              trace_id: str | None = None, resuming: bool = False) -> None:
    async def guarded() -> None:
        try:
            await job
        except (InvalidResume, InvalidResolution):
            return  # A newer checkpoint already consumed this action.
        except Exception as exc:
            await record_run_failure(store, claim_id, exc, trace_id)
        finally:
            _claim_jobs.pop(claim_id, None)
            _resuming.discard(claim_id)

    if resuming:
        _resuming.add(claim_id)
    task = asyncio.create_task(guarded())
    _claim_jobs[claim_id] = task
    _running.add(task)
    task.add_done_callback(_running.discard)


async def _ready_to_resume(store: ClaimStore, claim_id: str, expected: ClaimState) -> None:
    claim = await store.get_claim(claim_id)
    if claim is None:
        raise KeyError(claim_id)
    if claim_id in _resuming or claim["state"] != expected.value:
        raise InvalidResume("The claim is no longer waiting for this action.")
    # A projection may be visible just before LangGraph persists its interrupt.
    # Await the tail of that run before allowing a new one to operate on the checkpoint.
    if previous := _claim_jobs.get(claim_id):
        await asyncio.shield(previous)
        if claim_id in _resuming or (await store.get_claim(claim_id) or {}).get("state") != expected.value:
            raise InvalidResume("The claim is no longer waiting for this action.")


async def _run_fresh(agg: ClaimAggregate, store: ClaimStore, planner: GeminiClient) -> None:
    deps = await _build_deps(store, planner)
    # RECEIVED was already committed (event-backed) by inject_scenario.
    if get_settings().db_configured:
        from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

        async with AsyncPostgresSaver.from_conn_string(get_settings().database_url) as saver:
            await saver.setup()
            await run_claim(agg, deps, checkpointer=saver, thread_id=agg.id, emit_received=False)
    else:
        await run_claim(agg, deps, checkpointer=_memory_saver, thread_id=agg.id,
                        emit_received=False)


async def _resume(claim_id: str, resume_value: dict[str, Any]) -> None:
    store = get_store()
    deps = await _build_deps(store, _planner())
    if get_settings().db_configured:
        from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

        async with AsyncPostgresSaver.from_conn_string(get_settings().database_url) as saver:
            await saver.setup()
            await resume_claim(deps, checkpointer=saver, thread_id=claim_id, resume_value=resume_value)
    else:
        await resume_claim(deps, checkpointer=_memory_saver, thread_id=claim_id,
                           resume_value=resume_value)


async def inject_scenario(scenario_key: str) -> str:
    scenario = get_scenario(scenario_key)
    if scenario is None:
        raise ValueError(f"unknown scenario '{scenario_key}'")
    store = get_store()
    agg = ClaimAggregate(
        id=_new_claim_id(), fnol_text=scenario.fnol_text, document_ids=scenario.document_ids,
        claimant_id=scenario.claimant_id, policy_number=scenario.policy_number,
        intake_fields={"loss_date": scenario.loss_date} if scenario.loss_date else {},
        trace_id=f"trc_{uuid.uuid4().hex[:10]}",
    )
    # Commit RECEIVED (event-backed) synchronously so the queue shows it at once
    # AND the timeline's first event exists (thesis 5 — no projection without event).
    await store.commit_transition(
        agg.model_copy(update={"state": ClaimState.RECEIVED}),
        claim_event(agg.id, EventType.RECEIVED, component="api",
                    data={"injected": scenario_key, "fnol_chars": len(agg.fnol_text),
                          "fnol_text": agg.fnol_text, "intake_fields": agg.intake_fields},
                    trace_id=agg.trace_id))
    _schedule(agg.id, store, _run_fresh(agg, store, _planner(scenario)), trace_id=agg.trace_id)
    return agg.id


class TeamUnavailable(RuntimeError):
    """A specialist-team run requires a configured model provider."""


async def inject_custom(
    fnol_text: str, policy_number: str | None = None, claimant_id: str | None = None,
    loss_date: str = "", loss_location: str = "", *, team_mode: bool = False,
    evaluation_case: dict[str, str] | None = None,
) -> str:
    """Inject a claim from an arbitrary (user-edited) FNOL. The planner (real
    Gemini when configured) extracts + classifies from the text, so routing is
    genuinely driven by what the user wrote — the heart of the live flow demo."""
    store = get_store()
    settings = get_settings()
    if team_mode and not settings.gemini_configured:
        raise TeamUnavailable("Specialist team requires a live Gemini connection.")
    planner = get_client() if settings.gemini_configured else OfflineGeminiClient(fnol_text=fnol_text)
    intake_fields = _intake_fields(policy_number, loss_date, loss_location)
    agg = ClaimAggregate(
        id=_new_claim_id(), fnol_text=fnol_text.strip(), intake_fields=intake_fields, team_mode=team_mode,
        claimant_id=claimant_id or "CLMT-DEMO", policy_number=policy_number,
        trace_id=f"trc_{uuid.uuid4().hex[:10]}",
    )
    await store.commit_transition(
        agg.model_copy(update={"state": ClaimState.RECEIVED}),
        claim_event(agg.id, EventType.RECEIVED, component="api",
                    data={"custom": True, "team_mode": team_mode,
                          **({"evaluation_case": evaluation_case} if evaluation_case is not None else {}),
                          "fnol_chars": len(agg.fnol_text), "fnol_text": agg.fnol_text,
                          "intake_fields": intake_fields}, trace_id=agg.trace_id))
    _schedule(agg.id, store, _run_fresh(agg, store, planner), trace_id=agg.trace_id)
    return agg.id


def _intake_fields(policy_number: str | None, loss_date: str, loss_location: str) -> dict[str, str]:
    fields = {"policy_number": policy_number, "loss_date": loss_date, "loss_location": loss_location}
    if loss_date.strip():
        try:
            fields["loss_date"] = date.fromisoformat(loss_date.strip()).isoformat()
        except ValueError as exc:
            raise ValueError("Use a valid loss date in YYYY-MM-DD format.") from exc
    return {k: v.strip() for k, v in fields.items() if v and v.strip()}


async def inject_vision(
    image_bytes: bytes, mime: str, policy_number: str | None = None,
    claimant_id: str | None = None, note: str = "",
    loss_date: str = "", loss_location: str = "", *, background: bool = False, team_mode: bool = False,
) -> dict[str, Any]:
    """Record the photo and chosen mode, interpret it with Gemini, then run the
    claims graph. The photo supplies visible damage, while the claimant can
    supply policy, date and location in the form or note. Background requests
    return the claim ID immediately. Synchronous requests include the vision
    findings. Both start the same workflow only after vision succeeds."""
    if not get_settings().gemini_configured:
        if team_mode:
            raise TeamUnavailable("Specialist team requires a live Gemini connection.")
        raise RuntimeError("vision intake requires GEMINI_API_KEY")
    intake_fields = _intake_fields(policy_number, loss_date, loss_location)
    store = get_store()
    agg = ClaimAggregate(
        id=_new_claim_id(), fnol_text=note.strip(), intake_fields=intake_fields, claimant_id=claimant_id or "CLMT-DEMO",
        policy_number=policy_number, photo_note=note.strip(), team_mode=team_mode,
        trace_id=f"trc_{uuid.uuid4().hex[:10]}")
    await store.commit_transition(
        agg,
        claim_event(agg.id, EventType.RECEIVED, component="api",
                    data={"vision": True, "team_mode": team_mode, "fnol_text": agg.fnol_text,
                          "intake_fields": intake_fields, "attachments": [image_manifest(image_bytes, mime)]},
                    trace_id=agg.trace_id))

    if background:
        async def interpret_and_run() -> None:
            planner = get_client()
            await _interpret_photo(agg, store, planner, image_bytes, mime)
            await _run_fresh(agg, store, planner)

        _schedule(agg.id, store, interpret_and_run(), trace_id=agg.trace_id)
        return {"claim_id": agg.id}

    try:
        planner = get_client()
        result = await _interpret_photo(agg, store, planner, image_bytes, mime)
    except Exception as exc:
        reason = await record_run_failure(store, agg.id, exc, agg.trace_id)
        raise EscalateToHuman(reason, "The photograph could not be processed.", detail={"claim_id": agg.id}) from exc
    _schedule(agg.id, store, _run_fresh(agg, store, planner), trace_id=agg.trace_id)
    return result


async def _interpret_photo(
    agg: ClaimAggregate, store: ClaimStore, planner: GeminiClient, image_bytes: bytes, mime: str,
) -> dict[str, Any]:
    vf, meta = await describe_damage(planner, image_bytes, mime,
                                     event_sink=model_event_sink(store, agg.id, agg.trace_id))
    agg.fnol_text = " ".join(s.strip() for s in (vf.description, agg.fnol_text) if s.strip())
    await store.append_event(claim_event(agg.id, EventType.VISION_DESCRIBED, component="planner",
        data={"peril_seen": vf.peril, "fnol_text": agg.fnol_text, **meta.trace_refs()}, trace_id=agg.trace_id))
    await store.record_decision(DecisionRecord(
        claim_id=agg.id, decision_type="action", model=meta.model, prompt=meta.prompt,
        system_prompt=meta.system, output={"task": "vision", **vf.model_dump()},
        tokens_in=meta.tokens_in, tokens_out=meta.tokens_out, latency_ms=meta.latency_ms,
        guardrails={"schema_ok": True, "repaired": meta.repaired, **meta.trace_refs()}, trace_id=agg.trace_id))
    agg.token_budget_used = meta.tokens_in + meta.tokens_out
    return {"claim_id": agg.id, "description": vf.description, "peril": vf.peril,
            "visible_damage": vf.visible_damage, "severity_hint": vf.severity_hint}


def _explain_context(detail: dict[str, Any]) -> str:
    c = detail["claim"]
    lines = [f"Claim {c['id']}: final state={c['state']}, workflow={c.get('workflow')}, "
             f"peril={c.get('peril')}, severity={c.get('severity')}, fraud={c.get('fraud_score')}, "
             f"amount={c.get('amount_est')}, paid={c.get('paid')}."]
    events = detail.get("events", [])
    for kind in (EventType.ROUTED, EventType.INVESTIGATED, EventType.APPROVAL_RESOLVED):
        latest = next((e.get("data") or {} for e in reversed(events) if e["type"] == kind), None)
        if latest:
            facts = {k: latest[k] for k in ("rule_id", "workflow", "rationale", "citations", "payout_calculation",
                                            "resolution", "amount", "reason_code") if k in latest}
            lines.append(f"Latest {kind}: {facts}")
    for e in events:
        if not e["type"].startswith(("llm.", "evaluation.")):
            data = {k: v for k, v in (e.get("data") or {}).items() if k != "evaluation_case"}
            lines.append(f"event {e['type']}: {data}")
    for d in detail.get("decisions", []):
        if (d.get("output") or {}).get("task") in {"explain", "evaluation_judge"}:
            continue
        lines.append(f"decision {d.get('decision_type')} rule={d.get('rule_id')} "
                     f"conf={d.get('confidence')} citations={d.get('citations')}")
    return "\n".join(lines)[:6000]


async def explain(claim_id: str) -> dict[str, Any] | None:
    store = get_store()
    claim = await store.get_claim(claim_id)
    if claim is None:
        return None
    detail: dict[str, Any] = {"claim": claim, "events": await store.get_events(claim_id),
                              "decisions": await store.get_decisions(claim_id)}
    if get_settings().gemini_configured:
        trace_id = next((e.get("trace_id") for e in detail["events"] if e.get("trace_id")), None)
        expl, meta = await explain_claim(get_client(), context=_explain_context(detail),
                                         event_sink=model_event_sink(store, claim_id, trace_id))
        await store.record_decision(DecisionRecord(
            claim_id=claim_id, decision_type="action", model=meta.model, prompt=meta.prompt, system_prompt=meta.system,
            output={"task": "explain", **expl.model_dump()}, citations=expl.citations, tokens_in=meta.tokens_in,
            tokens_out=meta.tokens_out, latency_ms=meta.latency_ms, trace_id=trace_id,
            guardrails={"on_demand": True, "schema_ok": True, "repaired": meta.repaired, **meta.trace_refs()}))
        return expl.model_dump()
    # deterministic fallback (no key): summarize the trace without an LLM.
    routed = next((e for e in reversed(detail["events"]) if e["type"] == "claim.routed"), None)
    cites: list[Any] = next((d.get("citations") for d in detail["decisions"]
                             if d.get("citations")), []) or []
    rule = (routed or {}).get("data", {}).get("rule_id")
    rationale = (routed or {}).get("data", {}).get("rationale", "")
    return {
        "summary": f"Claim {claim['id']} ended in {claim['state']} on workflow "
                   f"{claim.get('workflow')}. Rule {rule} fired: {rationale}.",
        "steps": [{"label": e["type"], "detail": str(e.get("data"))} for e in detail["events"]
                  if not e["type"].startswith("llm.")],
        "citations": cites,
    }


async def journey(claim_id: str) -> dict[str, Any] | None:
    """Replay a claim's persisted trace as an ordered, step-by-step walkthrough
    (input → output → explanation per step). Pure: no LLM, no side effects."""
    from .journey import build_journey

    store = get_store()
    claim = await store.get_claim(claim_id)
    if claim is None:
        return None
    return build_journey(
        claim,
        await store.get_events(claim_id),
        await store.get_decisions(claim_id),
        await store.get_tool_calls(claim_id),
    )


async def storm(n: int) -> list[str]:
    """Inject N mixed synthetic claims at once — watch admission control queue them."""
    keys = [s.key for s in SCENARIOS]
    ids: list[str] = []
    for i in range(min(n, 60)):
        ids.append(await inject_scenario(keys[i % len(keys)]))
    return ids


async def stats() -> dict[str, Any]:
    by_state: dict[str, int] = {}
    for c in await get_store().list_claims():
        by_state[c["state"]] = by_state.get(c["state"], 0) + 1
    return {"in_flight": len(_running), "by_state": by_state}


async def resolve_approval(approval_id: str, payload: dict[str, Any]) -> str:
    """Resolve a pending approval and resume the paused claim (HITL)."""
    store = get_store()
    appr = await store.get_approval(approval_id)
    if appr is None:
        raise KeyError(approval_id)
    claim_id = appr["claim_id"]
    await _ready_to_resume(store, claim_id, ClaimState.REVIEW_PENDING)
    if appr["status"] != "pending" or claim_id in _resuming:
        raise InvalidResume("This proposal already has a resolution.")
    validate_resolution(appr["requested_action"], payload)
    if appr["requested_action"].get("type") == "pay" and payload.get("resolution") in {"approve", "modify"}:
        events, decisions = await store.get_payment_evidence([claim_id])
        if hold := approval_controls(appr, events, decisions)["payment_hold"]:
            raise InvalidResume(hold["reason"])
    resume_value = {
        "resolution": payload.get("resolution", "approve"),
        "delta": payload.get("delta"),
        "reason_code": payload.get("reason_code"),
        "resolved_by": payload.get("resolved_by"),
    }
    _schedule(claim_id, store, _resume(claim_id, resume_value), resuming=True)
    return claim_id


async def submit_documents(claim_id: str, fields: dict[str, Any]) -> None:
    """Simulated document upload: resume the W4 info-request loop with the
    newly provided fields (re-triage)."""
    store = get_store()
    await _ready_to_resume(store, claim_id, ClaimState.INFO_PENDING)
    events = await store.get_events(claim_id)
    if not get_settings().gemini_configured and any(
        e["type"] == EventType.RECEIVED and e.get("data", {}).get("team_mode") for e in events
    ):
        raise TeamUnavailable("Specialist team requires a live Gemini connection.")
    parked = next((e for e in reversed(events) if e["type"] == EventType.PARKED), {})
    requested = set(parked.get("data", {}).get("doc_types", []))
    if not fields or set(fields) - requested or any(
        not isinstance(v, str) or not v.strip() for v in fields.values()
    ):
        raise ValueError("Supply at least one requested field with a non-empty value.")
    if "loss_date" in fields:
        try:
            fields["loss_date"] = date.fromisoformat(fields["loss_date"].strip()).isoformat()
        except ValueError as exc:
            raise ValueError("Use a valid loss date in YYYY-MM-DD format.") from exc
    if "policy_number" in fields:
        fields["policy_number"] = fields["policy_number"].strip().upper()
    if claim_id in _resuming:
        raise InvalidResume("These documents are already being processed.")
    _schedule(claim_id, store, _resume(claim_id, {"fields": fields}), resuming=True)


def approval_controls(
    approval: dict[str, Any] | None, events: Iterable[dict[str, Any]], decisions: Iterable[dict[str, Any]],
) -> dict[str, Any]:
    """Derive the actions that can actually be authorised at this checkpoint."""
    if not approval or approval.get("status") != "pending":
        return {"allowed_resolutions": [], "payment_hold": None}
    action = approval["requested_action"].get("type")
    hold = None
    allowed = ["approve", "reject"]
    if action == "pay":
        hold = payment_hold_from_trace(events, decisions, evidence_refs=approval.get("evidence_refs") or ())
        allowed = ["reject"] if hold else ["approve", "modify", "reject"]
    return {"allowed_resolutions": allowed, "payment_hold": hold}


async def list_pending_approvals() -> list[dict[str, Any]]:
    store = get_store()
    approvals = await store.list_pending_approvals()
    pay_claims = [a["claim_id"] for a in approvals if a["requested_action"].get("type") == "pay"]
    events, decisions = await store.get_payment_evidence(pay_claims)
    by_event: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_decision: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for event in events:
        by_event[event["claim_id"]].append(event)
    for decision in decisions:
        by_decision[decision["claim_id"]].append(decision)
    result = []
    for a in approvals:
        claim_id = a["claim_id"]
        result.append({**a, **approval_controls(a, by_event[claim_id], by_decision[claim_id])})
    return result
