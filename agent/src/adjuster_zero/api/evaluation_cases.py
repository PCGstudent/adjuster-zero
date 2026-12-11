"""Synthetic cases with reference outcomes and recorded evaluation replays."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException

from ..evals.benchmark_store import read_report, replay
from ..evals.cases import CASES, SUITE_VERSION, case_receipt, catalog_case
from . import service

router = APIRouter(prefix="/api", tags=["evaluation cases"])


@router.get("/evaluation-cases")
async def list_cases() -> dict[str, Any]:
    return {"version": SUITE_VERSION, "cases": [catalog_case(key) for key in CASES]}


@router.post("/evaluation-cases/{case_id}/run")
async def run_case(case_id: str) -> dict[str, str]:
    case = CASES.get(case_id)
    if not case:
        raise HTTPException(404, "Unknown evaluation case")
    try:
        claim_id = await service.inject_custom(case["report"], claimant_id=case["claimant_id"],
                                               team_mode=True, evaluation_case=case_receipt(case))
    except service.TeamUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    return {"claim_id": claim_id}


@router.get("/evaluation-benchmark")
def latest_benchmark() -> dict[str, Any]:
    return read_report()


@router.get("/evaluation-benchmark/runs/{claim_id}")
def archived_trial(claim_id: str) -> dict[str, Any]:
    result = replay(claim_id)
    if result is None:
        raise HTTPException(404, "No evaluation archive for this claim")
    return result
