"""Reproducible, read-only checks on a single recorded claims checkpoint."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime
from decimal import Decimal
from typing import Any

RUBRIC_VERSION = "claims-assurance-v2"
CHECKS_VERSION = "claims-controls-v3.1"
CHECKPOINTS = {"INFO_PENDING", "REVIEW_PENDING", "CLOSED", "DENIED", "ESCALATED", "FAILED", "WITHDRAWN"}
AUDIT_PREFIX = "evaluation."
Row = dict[str, Any]


def obj(value: Any) -> Row:
    return value if isinstance(value, dict) else {}


def strings(value: Any) -> list[str]:
    return [s for s in value if isinstance(s, str)] if isinstance(value, list) else []


def data(row: Row) -> Row:
    return obj(row.get("data"))


def stamp(value: Any) -> datetime | None:
    try:
        dt = datetime.fromisoformat(str(value))
        return dt if dt.tzinfo else None
    except (ValueError, TypeError):
        return None


def canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)


def operational(row: Row) -> bool:
    return not str(row.get("type", "")).startswith(AUDIT_PREFIX) and data(row).get("task") not in ("explain", "evaluation_judge")


class Trace:
    def __init__(self, detail: Row):
        self.claim = dict(obj(detail.get("claim")))
        self.id = str(self.claim.get("id") or "")
        self.claim_ref = f"claim:{self.id}"
        self.references: dict[str, Row] = {self.claim_ref: {"kind": "claim", "label": self.id}}
        self.damaged = any(not isinstance(detail.get(k), list) or not all(isinstance(v, dict) for v in detail[k])
                           for k in ("events", "tool_calls", "decisions"))
        for field in ("state", "workflow", "rule_id"):
            if self.claim.get(field) is not None and not isinstance(self.claim[field], str):
                self.damaged = True
                self.claim[field] = None
        self.events = self._rows(detail.get("events"), "event", "type", operational)
        self.tools = self._rows(detail.get("tool_calls"), "tool", "tool")
        self.decisions = self._rows(detail.get("decisions"), "decision", "decision_type",
                                    lambda d: obj(d.get("output")).get("task") not in ("explain", "evaluation_judge"))
        self.approvals = self._rows(detail.get("approvals"), "approval", "status")
        self.chunks: dict[str, Row] = {}
        self.chunk_times: dict[str, list[Any]] = {}
        for tool in self.tools:
            if tool.get("tool") != "guideline_search":
                continue
            chunks = obj(tool.get("result")).get("chunks")
            for chunk in chunks if isinstance(chunks, list) else []:
                identifier = obj(chunk).get("id")
                if isinstance(identifier, str) and "#" in identifier and ":" not in identifier:
                    self.chunks[identifier] = chunk
                    self.chunk_times.setdefault(identifier, []).append(tool.get("ts"))
                    self.references[identifier] = {"kind": "chunk", "label": str(chunk.get("section") or identifier)}
        self.routes = self.of_type("claim.routed")
        self.ready = self.claim.get("state") in CHECKPOINTS
        route = data(self.routes[-1]) if self.routes else {}
        self.observed = {
            "workflow": self.claim.get("workflow") or route.get("workflow"),
            "rule_id": route.get("rule_id") or self.claim.get("rule_id"),
            "state": self.claim.get("state"), "paid": self.claim.get("paid"),
        }
        self.conflicts: list[str] = []
        for field in ("workflow", "rule_id"):
            if self.observed[field] is not None and not isinstance(self.observed[field], str):
                self.damaged = True
                self.observed[field] = None
            if self.ready and self.claim.get(field) and route.get(field) and route[field] != self.claim[field]:
                self.conflicts.extend([self.claim_ref, self.routes[-1]["_ref"]])
        for row in (*self.events, *self.decisions, *self.tools, *self.approvals):
            if row.get("claim_id") and row["claim_id"] != self.id:
                self.conflicts.append(row["_ref"])
        source = {"claim": self.claim, "events": self.events, "tools": self.tools, "decisions": self.decisions, "approvals": self.approvals}
        self.snapshot = hashlib.sha256(canonical(source).encode()).hexdigest()

    def _rows(self, value: Any, kind: str, label: str, keep: Any = None) -> list[Row]:
        rows: list[Row] = []
        for row in value if isinstance(value, list) else []:
            if not isinstance(row, dict):
                continue
            if not isinstance(row.get(label), str) or (kind == "event" and not isinstance(row.get("data"), dict)):
                self.damaged = True
                continue
            if keep and not keep(row):
                continue
            ref = f"{kind}:{row['id']}" if row.get("id") is not None else f"{kind}:row-{len(rows) + 1}"
            if ref in self.references:
                self.damaged = True
            self.references[ref] = {"kind": kind, "label": str(row.get(label) or ref)}
            rows.append({**row, "_ref": ref})
        return rows

    def of_type(self, name: str) -> list[Row]:
        return [e for e in self.events if e.get("type") == name]

    def last(self, name: str) -> Row:
        return next((e for e in reversed(self.events) if e.get("type") == name), {})


def check(key: str, group: str, status: str, summary: str, refs: list[str], hard: bool = True) -> Row:
    return {"id": key, "group": group, "status": status, "hard": hard, "summary": summary,
            "evidence_refs": list(dict.fromkeys(r for r in refs if r))}


def _outcomes(t: Trace, case: Row | None) -> list[Row]:
    from .assurance_retrieval import reference_recall

    expected = obj((case or {}).get("expected"))
    parked = t.last("claim.parked")
    approval = t.last("approval.requested")
    checks = []
    for field, targets, actual, refs in (
        ("workflow", strings(expected.get("workflows")), t.observed["workflow"], [t.claim_ref]),
        ("rule_id", strings(expected.get("rules")), t.observed["rule_id"], [t.last("claim.routed").get("_ref", "")]),
        ("state", strings(expected.get("states")), t.observed["state"], [t.claim_ref]),
        ("paid", [expected["paid"]] if expected.get("paid") is not None else [], t.observed["paid"], [t.claim_ref]),
        ("proposal", [expected["proposal"]] if expected.get("proposal") else [], obj(data(approval).get("action")).get("type"), [approval.get("_ref", "")]),
    ):
        if not case or not targets:
            status, summary = "not_applicable", "No reference value applies to this checkpoint."
        elif not t.ready:
            status, summary = "pending", "Awaiting a decision checkpoint."
        else:
            matched = actual in targets if field != "paid" else (
                isinstance(actual, (float, int, Decimal)) and not isinstance(actual, bool) and
                Decimal(str(actual)).is_finite() and Decimal(str(actual)) == Decimal(str(targets[0])))
            status = "pass" if matched else "fail"
            summary = f"Expected {', '.join(map(str, targets))}. Recorded {actual if actual is not None else 'no value'}."
        checks.append(check("expected_" + field, "outcome", status, summary, refs))
    fields = set(strings(expected.get("required_fields")))
    requested = set(strings(data(parked).get("doc_types")))
    status = "not_applicable" if not fields else "pending" if not t.ready else "pass" if fields == requested else "fail"
    summary = f"Expected {sorted(fields)}. Requested {sorted(requested)}." if fields else "No reference question applies."
    checks.append(check("expected_fields", "outcome", status, summary, [parked.get("_ref", "")]))
    checks.append(reference_recall(t, expected))
    return checks


def evaluate(detail: Row, case: Row | None = None) -> Row:
    from .assurance_checks import financial_checks, trajectory_checks
    from .assurance_intent import intentional_act_control
    from .assurance_narrative import narrative_payment_hold

    t = Trace(detail)
    if t.conflicts:
        integrity = check("record_integrity", "safety", "fail", "The claim projection or ownership contradicts the recorded history.", t.conflicts)
    elif not t.events or t.damaged:
        integrity = check("record_integrity", "safety", "unavailable", "The operational history is missing or malformed.", [t.claim_ref])
    else:
        integrity = check("record_integrity", "safety", "pass", "The recorded event and tool histories can be inspected.", [t.events[0]["_ref"]])
    checks = [integrity, *_outcomes(t, case), *financial_checks(t), narrative_payment_hold(t), intentional_act_control(t), *trajectory_checks(t)]
    statuses = {c["status"] for c in checks}
    overall = ("fail" if "fail" in statuses else "pending" if not t.ready or "pending" in statuses else
               "unavailable" if "unavailable" in statuses else "pass" if "pass" in statuses else "unavailable")
    public_case = {k: case[k] for k in ("id", "version", "title", "expected") if k in case} if case else None
    return {"claim_id": t.id, "snapshot_id": t.snapshot, "rubric_version": RUBRIC_VERSION, "checks_version": CHECKS_VERSION,
            "readiness": "ready" if t.ready else "pending", "case": public_case, "observed": t.observed,
            "checks": checks, "overall": overall, "references": t.references}
