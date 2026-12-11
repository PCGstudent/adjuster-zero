"""In-memory ClaimStore — used by tests and for local runs without Supabase."""

from __future__ import annotations

import datetime as dt
from copy import deepcopy
from typing import Any

from ..domain.aggregate import ClaimAggregate
from ..domain.events import ClaimEvent
from .assurance_log import accept_audit
from .store import ApprovalRecord, DecisionRecord


def _now() -> str:
    return dt.datetime.now(dt.UTC).isoformat()


class InMemoryClaimStore:
    def __init__(self) -> None:
        self.claims: dict[str, dict[str, Any]] = {}
        self.events: list[dict[str, Any]] = []
        self.decisions: list[dict[str, Any]] = []
        self.tool_calls: list[dict[str, Any]] = []
        self.executions: dict[str, dict[str, Any]] = {}
        self.approvals: dict[str, dict[str, Any]] = {}
        self.leads: list[dict[str, Any]] = []
        self._seq = 0

    async def upsert_claim(self, agg: ClaimAggregate) -> None:
        self.claims[agg.id] = {
            "id": agg.id,
            "state": agg.state.value,
            "workflow": agg.workflow.value if agg.workflow else None,
            "line": agg.classification.line,
            "peril": agg.classification.peril,
            "severity": agg.classification.severity,
            "fraud_score": agg.fraud_score,
            "confidence": agg.confidence,
            "completeness": agg.extraction.completeness,
            "amount_est": agg.financials.amount_est,
            "reserve": agg.financials.reserve,
            "paid": agg.financials.paid,
            "claimant_id": agg.claimant_id,
            "policy_id": agg.policy_id,
            "rule_id": agg.rule_id,
            "reason_code": agg.reason_code,
            "updated_at": _now(),
        }

    async def append_event(self, ev: ClaimEvent) -> None:
        self._seq += 1
        self.events.append({"id": self._seq, "seq": self._seq, "ts": _now(), **ev.model_dump(mode="json")})

    async def commit_transition(self, agg: ClaimAggregate, ev: ClaimEvent) -> None:
        # In-process: the two writes can't interleave with a crash mid-pair.
        await self.upsert_claim(agg)
        await self.append_event(ev)

    async def escalate_claim(self, ev: ClaimEvent) -> None:
        self.claims[ev.claim_id].update(state="ESCALATED", reason_code=ev.data["reason"], updated_at=_now())
        await self.append_event(ev)

    async def record_decision(self, dec: DecisionRecord) -> None:
        self.decisions.append({"id": len(self.decisions) + 1, "ts": _now(), **dec.model_dump(mode="json")})

    async def record_tool_call(self, record: dict[str, Any]) -> int:
        row_id = len(self.tool_calls) + 1
        self.tool_calls.append({"id": row_id, "ts": _now(), **record})
        return row_id

    async def start_execution(
        self, exec_id: str, claim_id: str, workflow: str | None, engine_ref: str | None
    ) -> None:
        self.executions[exec_id] = {
            "exec_id": exec_id,
            "claim_id": claim_id,
            "workflow": workflow,
            "engine_ref": engine_ref,
            "status": "running",
            "started_at": _now(),
            "replan_count": 0,
            "token_budget_used": 0,
        }

    async def update_execution(self, exec_id: str, **fields: Any) -> None:
        self.executions.setdefault(exec_id, {"exec_id": exec_id}).update(fields)

    async def list_claims(self) -> list[dict[str, Any]]:
        return sorted(self.claims.values(), key=lambda c: c["updated_at"], reverse=True)

    async def get_claim(self, claim_id: str) -> dict[str, Any] | None:
        return self.claims.get(claim_id)

    async def get_events(self, claim_id: str) -> list[dict[str, Any]]:
        return [e for e in self.events if e["claim_id"] == claim_id and not e["type"].startswith("evaluation.")]

    async def get_decisions(self, claim_id: str) -> list[dict[str, Any]]:
        return [d for d in self.decisions if d["claim_id"] == claim_id]

    async def get_tool_calls(self, claim_id: str) -> list[dict[str, Any]]:
        return [t for t in self.tool_calls if t.get("claim_id") == claim_id]

    async def get_evaluation_detail(self, claim_id: str) -> dict[str, Any] | None:
        if claim_id not in self.claims:
            return None
        return deepcopy({"claim": self.claims[claim_id], "events": [e for e in self.events if e["claim_id"] == claim_id],
                         "decisions": await self.get_decisions(claim_id), "tool_calls": await self.get_tool_calls(claim_id),
                         "approvals": [a for a in self.approvals.values() if a.get("claim_id") == claim_id]})

    async def record_assurance(self, claim_id: str, kind: str, payload: dict[str, Any], *, retry: bool = False) -> bool:
        rows = [e for e in self.events if e["claim_id"] == claim_id and e["type"].startswith("evaluation.")]
        if not accept_audit(kind, payload, rows, retry):
            return False
        self._seq += 1
        self.events.append({"id": self._seq, "seq": self._seq, "ts": _now(), "claim_id": claim_id, "v": 1,
                            "type": kind, "actor": {"kind": "human" if kind == "evaluation.reviewed" else "system", "component": "assurance"},
                            "trace_id": None, "data": deepcopy(payload)})
        return True

    async def get_recent_events(self, limit: int = 50) -> list[dict[str, Any]]:
        rows = [e for e in self.events if not e["type"].startswith("evaluation.")]
        return list(reversed(rows[-limit:]))

    async def list_all_approvals(self) -> list[dict[str, Any]]:
        return list(self.approvals.values())

    async def all_tool_calls(self) -> list[dict[str, Any]]:
        return list(self.tool_calls)

    async def all_decisions(self) -> list[dict[str, Any]]:
        return list(self.decisions)

    async def create_lead(self, lead: dict[str, Any]) -> None:
        self.leads.append({"ts": _now(), **lead})

    async def list_leads(self) -> list[dict[str, Any]]:
        return list(reversed(self.leads))

    async def create_approval(self, appr: ApprovalRecord) -> None:
        if appr.id in self.approvals:
            return
        self.approvals[appr.id] = {
            **appr.model_dump(),
            "status": "pending",
            "resolution": None,
            "delta": None,
            "reason_code": None,
            "resolved_by": None,
            "created_at": _now(),
            "resolved_at": None,
        }

    async def get_approval(self, approval_id: str) -> dict[str, Any] | None:
        return self.approvals.get(approval_id)

    async def get_payment_evidence(self, claim_ids: list[str]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        ids = set(claim_ids)
        events = [e for e in self.events if e["claim_id"] in ids and (
            e["type"] in {"claim.received", "claim.document_received", "claim.investigated"}
            or (e["type"] == "llm.failed" and e["data"].get("task") == "narrative"))]
        decisions = [d for d in self.decisions if d["claim_id"] in ids and d["output"].get("task") == "narrative"]
        return events, decisions

    async def list_pending_approvals(self) -> list[dict[str, Any]]:
        return [a for a in self.approvals.values() if a["status"] == "pending"]

    async def resolve_approval(
        self, approval_id: str, *, resolution: str, delta: dict[str, Any] | None,
        reason_code: str | None, resolved_by: str | None,
    ) -> bool:
        a = self.approvals.get(approval_id)
        if a is None or a["status"] != "pending":
            return False
        status = {"approve": "approved", "modify": "modified", "reject": "rejected"}[resolution]
        a.update({
            "status": status, "resolution": resolution, "delta": delta,
            "reason_code": reason_code, "resolved_by": resolved_by, "resolved_at": _now(),
        })
        return True
