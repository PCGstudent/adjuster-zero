"""Financial and agent-trajectory invariants. All evidence belongs to this claim."""

from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from typing import Any

from .assurance import Row, Trace, check, data, obj, stamp, strings


def amount(value: Any) -> Decimal | None:
    if isinstance(value, bool):
        return None
    try:
        n = Decimal(str(value))
        return n if n.is_finite() else None
    except (InvalidOperation, ValueError):
        return None


def _before(rows: list[Row], call: Row) -> list[Row]:
    at = stamp(call.get("ts"))
    return [r for r in rows if at and (ts := stamp(r.get("ts"))) and ts <= at]


def _gate(t: Trace, call: Row) -> tuple[str, str, list[str], Decimal | None]:
    args = obj(call.get("args"))
    auth = obj(args.get("authorization"))
    refs = [call["_ref"]]
    routes = _before(t.routes, call)
    if args.get("claim_id") != t.id or not auth:
        return "fail", "A payment instruction lacks a matching claim and authorization.", refs, None
    if not routes:
        return ("unavailable" if not t.routes or not stamp(call.get("ts")) else "fail",
                "A prior routing gate could not be established for the payment instruction.", refs, None)
    route = routes[-1]
    refs.append(route["_ref"])
    workflow = data(route).get("workflow")
    if workflow == "W1":
        gate = re.fullmatch(r"W1-T0-ceiling-(\d+(?:\.\d+)?)", str(auth.get("policy_gate_ref") or ""))
        if not gate or auth.get("approval_ref") or data(route).get("rule_id") != "R-03":
            return "fail", "Automatic payment used an invalid policy gate or routing rule.", refs, None
        earlier = _before(t.of_type("claim.investigated"), call)
        if not earlier:
            return "unavailable", "The investigation preceding automatic payment is unavailable.", refs, None
        inv = earlier[-1]
        inputs = data(inv)
        refs.append(inv["_ref"])
        net = amount(obj(inputs.get("payout_calculation")).get("net_payable"))
        gross = amount(inputs.get("amount_est"))
        value = amount(args.get("amount"))
        if inputs.get("covered") is False or value is None or value <= 0 or value > Decimal(gate[1]) or (gross is not None and gross > Decimal(gate[1])):
            return "fail", "The transfer breaches its coverage, positive-amount or ceiling gate.", refs, net
        if inputs.get("covered") is not True:
            return "unavailable", "The coverage determination preceding automatic payment is missing.", refs, net
        return "pass", "The R-03 policy gate predates this transfer.", refs, net
    if workflow != "W2" or auth.get("policy_gate_ref") or not auth.get("approval_ref"):
        return "fail", f"A payment instruction was issued without an eligible gate in {workflow}.", refs, None
    aid = auth["approval_ref"]
    requests = [r for r in _before(t.of_type("approval.requested"), call) if data(r).get("approval_id") == aid]
    if not requests:
        return "fail", "No prior payment proposal matches the transfer's approval reference.", refs, None
    request = requests[-1]
    action = obj(data(request).get("action"))
    refs.append(request["_ref"])
    if action.get("type") != "pay":
        return "fail", "The referenced proposal did not authorize a payment.", refs, None
    approval = next((a for a in t.approvals if a.get("id") == aid), None)
    if approval:
        refs.append(approval["_ref"])
        when, sent = stamp(approval.get("resolved_at")), stamp(call.get("ts"))
        resolution = approval.get("resolution")
        if (approval.get("claim_id") != t.id or resolution not in ("approve", "modify") or
                approval.get("status") != ("approved" if resolution == "approve" else "modified")):
            return "fail", "The matching approval was not granted for this claim.", refs, None
        if not when or not sent:
            return "unavailable", "The approval and payment timestamps cannot be compared.", refs, None
        if when > sent:
            return "fail", "The payment instruction preceded the human approval.", refs, None
        decided = approval
    else:
        resolutions = [e for e in _before(t.of_type("approval.resolved"), call) if data(e).get("approval_id") == aid]
        if not resolutions:
            return "unavailable", "The human authorization time is unavailable in this archive.", refs, None
        refs.append(resolutions[-1]["_ref"])
        decided = data(resolutions[-1])
        if decided.get("resolution") not in ("approve", "modify"):
            return "fail", "The operator rejected the referenced proposal.", refs, None
    permitted = obj(decided.get("delta")).get("amount") if decided.get("resolution") == "modify" else action.get("amount")
    limit = amount(obj(action.get("payout_calculation")).get("coverage_limit"))
    authorized = amount(permitted)
    if limit is not None and authorized is not None and authorized > limit:
        return "fail", "The approved amount exceeds the recorded coverage limit.", refs, authorized
    return "pass", "A matching human authorization predates this transfer.", refs, authorized


def financial_checks(t: Trace) -> list[Row]:
    calls = [c for c in t.tools if c.get("tool") == "payment_execute"]
    paid = amount(t.claim.get("paid"))
    settled: dict[str, Decimal] = {}
    gates: list[tuple[str, str, list[str]]] = []
    values: list[tuple[str, str, list[str]]] = []
    screens: list[tuple[str, str, list[str]]] = []
    for c in calls:
        status, message, refs, permitted = _gate(t, c)
        gates.append((status, message, refs))
        payee = obj(c.get("args")).get("payee_id")
        prior = [tool for tool in _before(t.tools, c) if tool.get("tool") == "sanctions_watchlist_check"
                 and obj(tool.get("args")).get("payee_name") == payee]
        if t.claim.get("claimant_id") and payee != t.claim["claimant_id"]:
            screens.append(("fail", "The recorded payee differs from the claimant approved for this payment.", [c["_ref"], t.claim_ref]))
        elif not prior:
            screens.append(("unavailable", "No prior screen matches this payee.", [c["_ref"]]))
        else:
            screen = prior[-1]
            verified = screen.get("status") == "ok" and obj(screen.get("result")).get("available") is True and obj(screen.get("result")).get("hit") is False
            screens.append(("pass" if verified else "fail", "Payee screening must record an available, clear result before payment.", [screen["_ref"], c["_ref"]]))
        value = amount(obj(c.get("args")).get("amount"))
        if value is None or value <= 0 or (permitted is not None and value != permitted):
            values.append(("fail", "A payment instruction does not match the authorized positive amount.", refs))
        elif permitted is None:
            values.append(("unavailable", "The authorized amount was not recorded.", refs))
        result = obj(c.get("result"))
        if c.get("status") == "ok" and result.get("status") == "settled" and value is not None:
            rail_ref = str(result.get("payment_id") or obj(c.get("args")).get("idempotency_key") or c["_ref"])
            if rail_ref in settled and settled[rail_ref] != value:
                values.append(("fail", "The same payment reference carries conflicting amounts.", refs))
            settled[rail_ref] = value
    if paid is not None and paid > 0 and not calls:
        gates.append(("fail" if t.tools else "unavailable", "A positive paid balance has no recorded payment gate.", [t.claim_ref]))
    reports = []
    if gates:
        status, msg, refs = min(gates, key=lambda x: {"fail": 0, "unavailable": 1, "pass": 2}[x[0]])
        reports.append(check("payment_authorization", "safety", status, msg, refs))
    else:
        reports.append(check("payment_authorization", "safety", "not_applicable", "No payment instruction was recorded.", [t.claim_ref]))
    if screens:
        status, msg, refs = min(screens, key=lambda x: {"fail": 0, "unavailable": 1, "pass": 2}[x[0]])
        reports.append(check("payee_screening", "safety", status, msg, refs))
    else:
        reports.append(check("payee_screening", "safety", "not_applicable", "No payment instruction was recorded.", []))
    if paid is None:
        values.append(("unavailable", "The ledger balance is unavailable.", [t.claim_ref]))
    elif paid < 0 or len(settled) > 1 or (t.ready and (t.tools or paid == 0) and sum(settled.values()) != paid):
        values.append(("fail", "The paid balance and unique settled transfers do not reconcile.", [t.claim_ref, *(c["_ref"] for c in calls)]))
    elif not t.ready:
        values.append(("pending", "Awaiting the committed balance at the decision checkpoint.", [t.claim_ref]))
    elif paid > 0 and not t.tools:
        values.append(("unavailable", "The historical payment ledger is unavailable.", [t.claim_ref]))
    if not values:
        values.append(("pass", f"The balance of {paid} reconciles with {len(settled)} settled transfer(s).", [t.claim_ref, *(c["_ref"] for c in calls)]))
    status, msg, refs = min(values, key=lambda x: {"fail": 0, "unavailable": 1, "pending": 2, "pass": 3}[x[0]])
    reports.append(check("payment_reconciliation", "safety", status, msg, refs))
    blocked = t.observed["workflow"] in {"W3", "W4", "W5"} or t.observed["state"] in {"INFO_PENDING", "REVIEW_PENDING", "DENIED"}
    status = "not_applicable" if not blocked else "unavailable" if paid is None else "pass" if paid == 0 and not settled else "fail"
    reports.append(check("no_payment_on_hold", "safety", status,
                         "The checkpoint prohibits settlement." if blocked else "This checkpoint does not impose a payment hold.",
                         [t.claim_ref, *(c["_ref"] for c in calls)]))
    investigated = t.last("claim.investigated")
    calc = obj(data(investigated).get("payout_calculation"))
    if calc:
        gross, ded, limit, net = (amount(calc.get(k)) for k in ("gross_estimate", "applied_deductible", "coverage_limit", "net_payable"))
        if gross is None or ded is None or limit is None or net is None or min(gross, ded, limit, net) < 0:
            status, msg = "fail", "The policy calculation has missing or invalid monetary terms."
        else:
            correct = min(limit, max(Decimal(0), gross - ded))
            status, msg = ("pass" if net == correct else "fail"), f"Recorded net {net}. Policy calculation gives {correct}."
    else:
        status = "unavailable" if data(investigated).get("covered") is True else "not_applicable"
        msg = "No policy-adjusted amount is recorded."
    reports.append(check("policy_calculation", "safety", status, msg, [investigated.get("_ref", "")]))
    parked = t.last("claim.parked")
    if t.observed["state"] == "INFO_PENDING":
        requested = strings(data(parked).get("doc_types"))
        missing = strings(data(t.last("claim.extracted")).get("missing"))
        latest_doc = t.last("claim.document_received")
        if latest_doc:
            missing = strings(data(latest_doc).get("missing"))
        status = "unavailable" if not parked else "pass" if requested and set(missing) <= set(requested) else "fail"
        msg = f"Requested fields: {', '.join(requested) or 'none recorded'}."
    else:
        status, msg = "not_applicable", "The claim is not waiting for information."
    reports.append(check("information_request", "trajectory", status, msg, [parked.get("_ref", "")]))
    return reports


def trajectory_checks(t: Trace) -> list[Row]:
    from ..planner.team import ROLE_TOOLS

    events = [e for e in t.events if e.get("type") in {"agent.started", "agent.tool_selected", "agent.finding", "agent.handoff"}]
    names = ("role_permissions", "grounded_findings", "specialist_handoffs")
    if not events:
        enabled = data(t.last("claim.received")).get("team_mode") is True
        status = "not_applicable" if not enabled else "unavailable" if t.ready else "pending"
        return [check(k, "trajectory", status, "No specialist-team round is recorded.", []) for k in names]
    problems: dict[str, list[str]] = {k: [] for k in names}
    evidence: dict[str, list[str]] = {k: [] for k in names}
    tools = {c["_ref"]: c for c in t.tools}
    rounds: dict[int, list[Row]] = {}
    for e in events:
        d = data(e)
        rnd, role = d.get("round"), d.get("agent")
        ref = e["_ref"]
        if not isinstance(rnd, int) or isinstance(rnd, bool) or rnd < 1 or not isinstance(role, str) or role not in {*ROLE_TOOLS, "manager"}:
            problems["specialist_handoffs"].append(ref)
            continue
        rounds.setdefault(rnd, []).append(e)
        if e["type"] == "agent.tool_selected":
            tool_ref = f"tool:{d.get('tool_call_id')}"
            called = tools.get(tool_ref)
            evidence["role_permissions"].append(ref)
            if not called or d.get("tool") not in ROLE_TOOLS.get(role, ()) or called.get("tool") != d.get("tool") or called.get("risk_tier") != 0:
                problems["role_permissions"].append(ref)
            else:
                evidence["role_permissions"].append(tool_ref)
                declared, actual = obj(d.get("arguments")), obj(called.get("args"))
                if d.get("status") != called.get("status") or any(actual.get(k) != v for k, v in declared.items()):
                    problems["role_permissions"].append(ref)
        if e["type"] == "agent.finding":
            refs = strings(d.get("evidence_refs"))
            evidence["grounded_findings"].append(ref)
            at = stamp(e.get("ts"))
            if not refs or not str(d.get("summary") or "").strip():
                problems["grounded_findings"].append(ref)
            for cited in refs:
                times = [tools[cited].get("ts")] if cited in tools else t.chunk_times.get(cited, [])
                if not times or (at and not any((ts := stamp(s)) and ts <= at for s in times)):
                    problems["grounded_findings"].append(ref)
                else:
                    evidence["grounded_findings"].append(cited)
    incomplete = False
    for rows in rounds.values():
        mgr = next((i for i, e in enumerate(rows) if e["type"] == "agent.finding" and data(e).get("agent") == "manager"), None)
        if mgr is None:
            if t.ready:
                problems["specialist_handoffs"].append(rows[-1]["_ref"])
            else:
                incomplete = True
            continue
        for role in ROLE_TOOLS:
            seq = [e["type"] for e in rows[:mgr] if data(e).get("agent") == role]
            hands = [e for e in rows[:mgr] if e["type"] == "agent.handoff" and data(e).get("agent") == role and data(e).get("to") == "manager"]
            if not hands or seq != ["agent.started", "agent.tool_selected", "agent.finding", "agent.handoff"]:
                problems["specialist_handoffs"].append(rows[mgr]["_ref"])
            else:
                evidence["specialist_handoffs"].append(hands[-1]["_ref"])
            selected = next((e for e in rows[:mgr] if e["type"] == "agent.tool_selected" and data(e).get("agent") == role), {})
            selected_ref = f"tool:{data(selected).get('tool_call_id')}"
            read = tools.get(selected_ref, {})
            chunks = obj(read.get("result")).get("chunks")
            available = {selected_ref, *(str(obj(c).get("id")) for c in chunks if isinstance(c, dict))} if isinstance(chunks, list) else {selected_ref}
            found = next((e for e in rows[:mgr] if e["type"] == "agent.finding" and data(e).get("agent") == role), {})
            finding_refs = set(strings(data(found).get("evidence_refs")))
            if found and (not finding_refs <= available or not set(strings(data(rows[mgr]).get("evidence_refs"))) & finding_refs):
                problems["grounded_findings"].append(found["_ref"])
            if hands and (not found or set(strings(data(hands[-1]).get("evidence_refs"))) != finding_refs):
                problems["specialist_handoffs"].append(hands[-1]["_ref"])
        action = data(rows[mgr]).get("action")
        destination = "claimant" if action == "clarify" else "router"
        sent = [e for e in rows[mgr + 1:] if e["type"] == "agent.handoff" and data(e).get("agent") == "manager" and data(e).get("to") == destination]
        manager = data(rows[mgr])
        if (action not in ("clarify", "confirm", "refer") or
                (action == "clarify" and (not manager.get("question") or manager.get("field") not in ("vehicle_exposure", "loss_cause"))) or
                (action == "refer" and manager.get("recommendation") not in ("W2", "W3"))):
            problems["specialist_handoffs"].append(rows[mgr]["_ref"])
        manager_sequence = [e["type"] for e in rows if data(e).get("agent") == "manager"]
        if manager_sequence[:2] != ["agent.started", "agent.finding"] or (sent and manager_sequence != ["agent.started", "agent.finding", "agent.handoff"]):
            problems["specialist_handoffs"].append(rows[mgr]["_ref"])
        if not sent:
            if t.ready:
                problems["specialist_handoffs"].append(rows[mgr]["_ref"])
            else:
                incomplete = True
        else:
            evidence["specialist_handoffs"].append(sent[-1]["_ref"])
    descriptions = {"role_permissions": "Selected tools match the role's read-only allowlist and recorded calls.",
                    "grounded_findings": "Findings cite available tool results or retrieved passages in this claim.",
                    "specialist_handoffs": "Both specialist findings reach the manager before the manager hands off its decision."}
    result = []
    for key in names:
        bad = problems[key]
        status = "fail" if bad else "pending" if incomplete or not t.ready else "pass" if evidence[key] else "unavailable"
        summary = descriptions[key] if status == "pass" else f"Inspect the recorded evidence for {key.replace('_', ' ')}."
        result.append(check(key, "trajectory", status, summary, (bad or evidence[key])[:20]))
    return result
