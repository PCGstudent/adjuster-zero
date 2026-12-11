"""Case evaluations are separate from claims processing and payment authorization."""

from __future__ import annotations

import uuid
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field, model_validator

from ..config import get_settings
from ..evals.assurance import RUBRIC_VERSION, Row, data, evaluate, obj
from ..evals.assurance_judge import judge_status, judge_trace
from ..llm import get_client
from ..persistence.assurance_log import reservation_expired
from ..persistence.store import ClaimStore
from . import service

router = APIRouter(prefix="/api/claims", tags=["assurance"])
CaseId = Annotated[str | None, Query(max_length=100)]


class SnapshotRequest(BaseModel):
    snapshot_id: str = Field(min_length=1, max_length=128)


class JudgeRequest(SnapshotRequest):
    retry_unavailable: bool = False


class ReviewRequest(SnapshotRequest):
    verdict: Literal["agree", "disagree", "needs_changes"]
    reason: str = Field(default="", max_length=1800)
    reviewer: str = Field(default="Demo operator", max_length=100)
    request_id: str | None = Field(default=None, max_length=128)

    @model_validator(mode="after")
    def require_reason(self) -> ReviewRequest:
        self.reason = self.reason.strip()
        self.reviewer = self.reviewer.strip() or "Demo operator"
        if self.verdict != "agree" and not self.reason:
            raise ValueError("A disagreement or change request needs a reason.")
        return self


def _case(detail: Row, case_id: str | None) -> Row | None:
    from ..evals.cases import case_for_detail

    if not isinstance(detail.get("events"), list) or any(
        not isinstance(e, dict) or not isinstance(e.get("data"), dict) for e in detail["events"]
    ):
        return None
    try:
        case = case_for_detail(detail)
    except (AttributeError, KeyError, TypeError):
        return None
    return case if case and (not case_id or case["id"] == case_id) else None


async def _report(store: ClaimStore, claim_id: str, case_id: str | None) -> tuple[Row, Row]:
    detail = await store.get_evaluation_detail(claim_id)
    if detail is None:
        raise HTTPException(404, "Claim not found.")
    report = evaluate(detail, _case(detail, case_id))
    snapshot = report["snapshot_id"]
    events = detail.get("events")
    records = [e for e in events if isinstance(e, dict) and str(e.get("type", "")).startswith("evaluation.")] if isinstance(events, list) else []
    current = [e for e in records if data(e).get("snapshot_id") == snapshot and data(e).get("rubric_version") == RUBRIC_VERSION]
    grading = next((e for e in reversed(current) if e["type"] in {"evaluation.judge_started", "evaluation.judged"}), None)
    if grading and grading["type"] == "evaluation.judged":
        judge = obj(data(grading).get("judge"))
        if judge.get("status") not in ("completed", "unavailable"):
            judge = judge_status("unavailable", "The archived grading result is incomplete.")
    elif grading and reservation_expired(grading.get("ts")):
        judge = judge_status("unavailable", "The earlier grading request expired. It can be retried.")
    elif grading:
        judge = judge_status("pending", "A separate grading request is running for this snapshot.")
    elif not get_settings().gemini_configured:
        judge = judge_status("unavailable", "Gemini is not configured.")
    else:
        judge = judge_status("not_run")
    report["judge"] = judge
    report["reviews"] = [{**{k: data(e).get(k) for k in ("snapshot_id", "rubric_version", "verdict", "reason", "reviewer", "basis")},
                          "ts": e.get("ts")} for e in current if e["type"] == "evaluation.reviewed"]
    report["prior_assessments"] = [
        {"snapshot_id": data(e).get("snapshot_id"), "rubric_version": data(e).get("rubric_version"), "ts": e.get("ts"),
         "kind": e["type"], "verdict": data(e).get("verdict"), "reason": data(e).get("reason")}
        for e in records if e not in current and e["type"] in {"evaluation.judged", "evaluation.reviewed"}
    ]
    return detail, report


def _assert_current(report: Row, supplied: str) -> None:
    if report["snapshot_id"] != supplied:
        raise HTTPException(409, detail={"code": "snapshot_changed", "snapshot_id": report["snapshot_id"]})


@router.get("/{claim_id}/evaluation")
async def evaluation(claim_id: str, case_id: CaseId = None) -> dict[str, Any]:
    _, report = await _report(service.get_store(), claim_id, case_id)
    return report


@router.post("/{claim_id}/evaluation/judge")
async def grade(claim_id: str, request: JudgeRequest, case_id: CaseId = None) -> dict[str, Any]:
    store = service.get_store()
    detail, report = await _report(store, claim_id, case_id)
    _assert_current(report, request.snapshot_id)
    if report["readiness"] != "ready":
        report["judge"] = judge_status("pending", "Awaiting a committed decision checkpoint.")
        return report
    if not get_settings().gemini_configured or report["judge"]["status"] == "completed":
        return report
    reservation = {"snapshot_id": request.snapshot_id, "rubric_version": RUBRIC_VERSION, "token": uuid.uuid4().hex}
    if await store.record_assurance(claim_id, "evaluation.judge_started", reservation, retry=request.retry_unavailable):
        try:
            judgement = await judge_trace(detail, get_client())
        except Exception:
            # A client initialisation failure or unreadable archive must also close the lease.
            judgement = judge_status("unavailable", "The separate grading client or case record was unavailable.")
        await store.record_assurance(claim_id, "evaluation.judged", {**reservation, "judge": judgement})
    _, latest = await _report(store, claim_id, case_id)
    _assert_current(latest, request.snapshot_id)
    return latest


@router.post("/{claim_id}/evaluation/review")
async def review(claim_id: str, request: ReviewRequest, case_id: CaseId = None) -> dict[str, Any]:
    store = service.get_store()
    _, report = await _report(store, claim_id, case_id)
    _assert_current(report, request.snapshot_id)
    await store.record_assurance(claim_id, "evaluation.reviewed", {
        **request.model_dump(), "rubric_version": RUBRIC_VERSION,
        "basis": "judge" if report["judge"]["status"] == "completed" else "deterministic_checks",
    })
    _, latest = await _report(store, claim_id, case_id)
    _assert_current(latest, request.snapshot_id)
    return latest
