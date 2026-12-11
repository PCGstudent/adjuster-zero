"""Idempotency for assurance audit events, shared by both stores."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any


def reservation_expired(ts: Any) -> bool:
    try:
        created = datetime.fromisoformat(str(ts))
        return created.tzinfo is None or datetime.now(UTC) - created >= timedelta(minutes=15)
    except (ValueError, TypeError):
        return True


def accept_audit(kind: str, payload: dict[str, Any], rows: list[dict[str, Any]], retry: bool) -> bool:
    same = [r for r in rows if isinstance(r.get("data"), dict) and r["data"].get("snapshot_id") == payload["snapshot_id"]
            and r["data"].get("rubric_version") == payload["rubric_version"]]
    if kind == "evaluation.reviewed":
        reviews = [r["data"] for r in same if r.get("type") == kind]
        if payload.get("request_id") and any(r.get("request_id") == payload["request_id"] for r in reviews):
            return False
        return not reviews or any(reviews[-1].get(k) != payload.get(k) for k in ("reviewer", "verdict", "reason", "basis"))
    prior = next((r for r in reversed(same) if r.get("type") in {"evaluation.judge_started", "evaluation.judged"}), None)
    if kind == "evaluation.judged":
        return bool(prior and prior["type"] == "evaluation.judge_started" and prior["data"].get("token") == payload["token"])
    if kind != "evaluation.judge_started":
        raise ValueError("Unknown assurance audit event")
    if not prior:
        return True
    if prior["type"] == "evaluation.judged":
        result = prior["data"].get("judge")
        return retry and (not isinstance(result, dict) or result.get("status") != "completed")
    return reservation_expired(prior.get("ts"))
