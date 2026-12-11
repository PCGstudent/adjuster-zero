"""Replay the studio's editable notices against a running, synthetic Gemini demo.

python evals/live_workflows.py --base http://127.0.0.1:8084 --output evals/reports/live.json
Use --case more than once to run a subset. Exits nonzero on any failed assertion.
"""

import argparse
import base64
import hashlib
import json
import sys
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
SAMPLES = json.loads((ROOT / "web/src/app/flow/scenarios.json").read_text(encoding="utf-8"))
GLASS = SAMPLES["glass"]["report"]
LOCATION = "I-80 near Sacramento"
PHOTO = ROOT / "web/public/samples/windscreen.jpg"
PAUSED_OR_DONE = {"CLOSED", "DENIED", "ESCALATED", "REVIEW_PENDING", "INFO_PENDING"}


@dataclass(frozen=True)
class Case:
    report: str
    rule: str
    workflows: tuple[str, ...]
    claimant: str = ""
    missing: tuple[str, ...] = ()
    action: str = ""
    peril: str = "glass"
    policy: str = "POL-88341"
    date: str = "2026-06-08"
    covered: bool = True
    expected_paid: float = 411.2
    resume_route: str = "W1"
    photo: bool = False


def studio(key, rule, workflow, **kwargs):
    seed = SAMPLES[key]
    return Case(seed["report"], rule, (workflow,), claimant=seed["claimantId"], **kwargs)


CASES = {
    "glass": studio("glass", "R-03", "W1"),
    "missing": studio("missing", "R-01", "W4", missing=("loss_location",), action="documents"),
    "lapsed": studio("lapsed", "R-02", "W2", action="approve", policy="POL-77120", covered=False),
    "fraud": studio("fraud", "R-00", "W3", peril="theft", policy="POL-55200"),
    "injury": studio("injury", "R-05", "W5"),
    "collision-approve": studio("collision", "R-99", "W2", action="approve", peril="collision"),
    "collision-modify": studio("collision", "R-99", "W2", action="modify", peril="collision"),
    "collision-reject": studio("collision", "R-99", "W2", action="reject", peril="collision"),
    "partial-documents": Case(SAMPLES["missing"]["report"].replace(" My policy is POL-88341.", ""),
                              "R-01", ("W4",), missing=("loss_location", "policy_number"), action="documents"),
    "date-omitted": Case(GLASS.replace("On June 8, 2026, a stone", "A stone"),
                         "R-01", ("W4",), missing=("loss_date",), action="documents"),
    "unknown-policy": Case(GLASS.replace("POL-88341", "POL-99999"), "R-POLICY", ("W5",), policy="POL-99999"),
    "tiebreak": Case(SAMPLES["hail"]["report"], "R-06", ("W2", "W3"), claimant=SAMPLES["hail"]["claimantId"],
                     peril="hail", policy="POL-55200"),
    "high-fraud": studio("implausible", "R-04", "W3", peril="hail", policy="POL-55200"),
    "portuguese": Case("No dia 8 de junho de 2026, na autoestrada I-80 perto de Sacramento, "
                       "uma pedra rachou o para-brisas do meu carro. Só o vidro ficou danificado. "
                       "Ninguém ficou ferido. A minha apólice é a POL-88341.", "R-03", ("W1",)),
    "photo": Case("", "R-03", ("W1",), photo=True),
    "photo-without-location": Case("", "R-01", ("W4",), photo=True, missing=("loss_location",), action="documents"),
    "attorney": Case(GLASS.replace("Nobody was hurt.", "Nobody was hurt. My attorney is representing me on this claim."),
                     "R-05", ("W5",)),
    "before-lapse": Case(SAMPLES["lapsed"]["report"].replace("June 8", "June 1"), "R-03", ("W1",),
                         policy="POL-77120", date="2026-06-01", expected_paid=311.2),
    "glass-deductible": Case(GLASS.replace("POL-88341", "POL-90013"), "R-03", ("W1",),
                             policy="POL-90013", expected_paid=161.2),
    "full-deductible": Case(GLASS.replace("POL-88341", "POL-99050"), "R-NO-PAY", ("W2",),
                            policy="POL-99050", action="approve", expected_paid=0),
    "missing-then-lapsed": Case(SAMPLES["missing"]["report"].replace("POL-88341", "POL-77120"),
                                "R-01", ("W4",), policy="POL-77120", covered=False,
                                missing=("loss_location",), action="documents", resume_route="W2"),
}


def check(ok, message):
    if not ok:
        raise ValueError(message)


def api(base, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = Request(f"{base}/api/{path}", data=data, headers={"Content-Type": "application/json"})
    try:
        with urlopen(request, timeout=100) as response:
            return json.load(response)
    except HTTPError as exc:
        raise RuntimeError(f"{path}: HTTP {exc.code}: {exc.read(500).decode(errors='replace')}") from exc


def events(detail, kind):
    return [event["data"] for event in detail["events"] if event["type"] == kind]


def latest(detail, kind):
    found = events(detail, kind)
    check(found, f"Missing event {kind}")
    return found[-1]


def tools_used(detail, name):
    return [tool for tool in detail["tool_calls"] if tool["tool"] == name and tool["status"] == "ok"]


def recorded_values_match(raw, validated):
    """Validated Pydantic objects may add defaults to the provider's JSON."""
    if isinstance(raw, dict):
        return isinstance(validated, dict) and all(
            key in validated and recorded_values_match(value, validated[key]) for key, value in raw.items())
    if isinstance(raw, list):
        return isinstance(validated, list) and len(raw) == len(validated) and all(
            recorded_values_match(a, b) for a, b in zip(raw, validated))
    return raw == validated


def verify_attempts(call_events, decision):
    start, end = call_events[0]["data"], call_events[-1]["data"]
    task = start["task"]
    check(call_events[0]["type"] == "llm.started" and call_events[-1]["type"] == "llm.completed",
          f"{task}: logical call lacks a successful start/end pair")
    lifecycle = [e["type"] for e in call_events if e["type"] in {"llm.started", "llm.completed", "llm.failed"}]
    check(lifecycle == ["llm.started", "llm.completed"], f"{task}: duplicate or failed logical call")
    check(all(e["data"]["task"] == task for e in call_events), f"{task}: task changed within call_id")
    check(start["prompt"] and start["prompt"] == decision["prompt"] and
          start["system_prompt"] and start["system_prompt"] == decision["system_prompt"],
          f"{task}: exact request differs between start and decision")
    check(start["response_mime_type"] == "application/json" and start["schema_name"] and
          start["response_schema"].get("title") == start["schema_name"] and start["response_schema"].get("properties")
          and isinstance(start["temperature"], (int, float)),
          f"{task}: incomplete structured response contract")
    pairs = [e for e in call_events if e["type"] in {"llm.attempt_started", "llm.attempt_finished"}]
    check(len(pairs) == 2 * end["attempt_count"] > 0, f"{task}: missing or extra provider attempts")
    responses = []
    starts = []
    for i in range(0, len(pairs), 2):
        sent, received = pairs[i:i + 2]
        a, b = sent["data"], received["data"]
        check(sent["type"] == "llm.attempt_started" and received["type"] == "llm.attempt_finished" and
              a["attempt"] == b["attempt"] == i // 2 + 1 and a["model"] == b["model"] and
              a["request_kind"] == b["request_kind"] and b["latency_ms"] >= 0, f"{task}: mismatched provider attempt")
        if b["status"] == "error":
            check(b["reason_code"] and not b.get("raw_response"), f"{task}: incorrect transport-error record")
        else:
            check(b["status"] == "response" and isinstance(b["raw_response"], str) and
                  b["tokens_in"] >= 0 and b["tokens_out"] >= 0, f"{task}: missing public response or usage")
        starts.append(a)
        responses.append(b)

    repairs = [e["data"] for e in call_events if e["type"] == "llm.schema_repair"]
    check(len(repairs) == int(end["repaired"]), f"{task}: incorrect schema repair count")
    repaired_after = end["attempt_count"]
    if repairs:
        repaired_after = repairs[0]["after_attempt"]
        check(0 < repaired_after < len(responses) and start["prompt"] in repairs[0]["repair_prompt"] and
              responses[repaired_after - 1]["raw_response"] in repairs[0]["repair_prompt"],
              f"{task}: repair does not include the original request and rejected response")
    check(all(a["request_kind"] == ("repair" if a["attempt"] > repaired_after else "initial") for a in starts),
          f"{task}: incorrect prompt type on a provider attempt")
    for downgrade in (e["data"] for e in call_events if e["type"] == "llm.downgraded"):
        n = downgrade["attempt"]
        check(0 < n < len(starts) and starts[n]["model"] == downgrade["to"], f"{task}: downgrade target not used")
    last = responses[-1]
    check(last["status"] == "response" and last["model"] == end["model"] == decision["model"],
          f"{task}: recorded model differs from final request")
    for field in ("tokens_in", "tokens_out"):
        check(sum(r.get(field, 0) for r in responses) == end[field] == decision[field],
              f"{task}: {field} differs between attempts, logical call and decision")
    check(end["latency_ms"] == decision["latency_ms"], f"{task}: mismatched logical call duration")
    raw = json.loads(last["raw_response"])
    check(isinstance(raw, dict) and raw and set(start["response_schema"].get("required", [])) <= raw.keys() and
          recorded_values_match(raw, decision["output"]),
          f"{task}: validated decision does not preserve the provider's public JSON")
    return {"task": task, "call_id": start["call_id"], "attempts": len(responses),
            "model_requested": start["model"], "final_request_model": last["model"], "model_version": last.get("model_version"),
            "provider_response_id": last.get("provider_response_id"), "finish_reason": last.get("finish_reason"),
            "repaired": bool(repairs), "tokens_in": end["tokens_in"], "tokens_out": end["tokens_out"]}


def verify_model_audit(detail, case):
    """Verify each workflow call by ID. An operator can request explanations independently."""
    decisions = {}
    for decision in detail["decisions"]:
        if not decision.get("model") or decision["output"].get("task") == "explain":
            continue
        call_id = decision["guardrails"].get("call_id")
        check(call_id and call_id not in decisions, "Model decision has a missing or duplicate call_id")
        decisions[call_id] = decision
    grouped = {}
    for event in detail["events"]:
        if not event["type"].startswith("llm.") or event["data"].get("task") == "explain":
            continue
        call_id = event["data"].get("call_id")
        check(call_id, "A model event has no call_id")
        grouped.setdefault(call_id, []).append(event)
    check(bool(grouped) and grouped.keys() == decisions.keys(), "Workflow calls and validated decisions are not one-to-one")
    searches = {row["id"]: row for row in tools_used(detail, "guideline_search")}
    linked_searches = set()
    audited = []
    for call_id, rows in grouped.items():
        decision = decisions[call_id]
        start = rows[0]["data"]
        audit = verify_attempts(rows, decision)
        task = audit["task"]
        expected_task = decision["output"].get("task", decision["decision_type"])
        check(task == expected_task, "Call points to a different decision task")
        if task in {"coverage", "tiebreak"}:
            tool_id = start.get("retrieval_tool_call_id")
            check(tool_id in searches and tool_id not in linked_searches and
                  decision["guardrails"].get("retrieval_tool_call_id") == tool_id, f"{task}: invalid retrieval link")
            linked_searches.add(tool_id)
            search = searches[tool_id]
            check(search["claim_id"] == detail["claim"]["id"] and search["ts"] <= rows[0]["ts"],
                  f"{task}: linked search did not precede the request in this claim")
            chunks = search["result"]["chunks"]
            lines = [f"[{c['id']}] {c['text']}" for c in chunks]
            check(chunks and "\n".join(lines) in start["prompt"] and search["args"].get("query"),
                  f"{task}: linked search text/order differs from the prompt")
            check(set(decision.get("citations") or []) <= {chunk["id"] for chunk in chunks},
                  f"{task}: citation belongs to a different retrieval")
            audit["retrieval_tool_call_id"] = tool_id
            audit["retrieved_chunks"] = len(chunks)
        if task == "vision":
            photo = PHOTO.read_bytes()
            attachment = {"mime_type": "image/jpeg", "byte_length": len(photo), "sha256": hashlib.sha256(photo).hexdigest()}
            check(case.photo and start["attachments"] == [attachment], "Photo metadata or digest differs from submitted JPEG")
            description = latest(detail, "claim.vision_described")
            extraction = next(d for d in decisions.values() if d["decision_type"] == "extract")
            check(description["call_id"] == call_id and decision["output"]["description"] in description["fnol_text"]
                  and description["fnol_text"] in extraction["prompt"], "Generated photo report did not reach extraction")
            audit["attachment"] = attachment
        else:
            check(start["attachments"] == [], f"{task}: unexpected image attachment")
        audited.append(audit)
    if case.photo:
        check(sum(row["task"] == "vision" for row in audited) == 1, "Expected exactly one vision request")
    for index, event in enumerate(detail["events"]):
        if event["type"] != "claim.document_received":
            continue
        segment = []
        for subsequent in detail["events"][index + 1:]:
            if subsequent["type"] == "claim.document_received":
                break
            segment.append(subsequent)
        tasks = [e["data"]["task"] for e in segment if e["type"] == "llm.started"]
        check("narrative" in tasks and not set(tasks).intersection({"extract", "classify", "vision"}),
              "Resumed claim did not investigate again from its existing intake checkpoint")
        investigation = next(e for e in segment if e["type"] == "claim.investigated")
        if investigation["data"].get("policy_id"):
            check("coverage" in tasks, "Resumed coverage did not run with the supplemented policy facts")
        new_facts = event["data"]["fields"]
        if "coverage" in tasks:
            verification = [t for t in tools_used(detail, "coverage_check")
                            if event["ts"] <= t["ts"] <= investigation["ts"] and
                            all(t["args"]["fields"].get(k) == v for k, v in new_facts.items())]
            check(verification, "Supplied document facts did not reach the resumed coverage check")
    return audited


def await_checkpoint(base, claim_id, timeout, previous_count=0):
    deadline = time.monotonic() + timeout
    state = "RECEIVED"
    while time.monotonic() < deadline:
        detail = api(base, f"claims/{claim_id}")
        state = detail["claim"]["state"]
        if state in PAUSED_OR_DONE and len(detail["events"]) > previous_count:
            # A resume can emit events while the old checkpoint is still visible.
            endings = {"CLOSED": "claim.closed", "DENIED": "approval.resolved", "ESCALATED": None,
                       "INFO_PENDING": "claim.parked", "REVIEW_PENDING": "approval.requested"}
            kind = endings[state]
            if kind is None or any(e["type"] == kind for e in detail["events"][previous_count:]):
                return detail
        time.sleep(0.7)
    raise TimeoutError(f"{claim_id} still {state} after {timeout}s")


def verify_trace(detail, case, key):
    claim = detail["claim"]
    route = latest(detail, "claim.routed")
    check((claim["workflow"], claim["rule_id"]) == (route["workflow"], route["rule_id"]), "Route log disagrees with claim")
    check(claim["workflow"] in case.workflows and claim["rule_id"] == case.rule,
          f"Expected {case.workflows}/{case.rule}, got {claim['workflow']}/{claim['rule_id']}: {route['rationale']}")
    expected_state = {"W1": "CLOSED", "W2": "REVIEW_PENDING", "W3": "ESCALATED", "W4": "INFO_PENDING", "W5": "ESCALATED"}
    check(claim["state"] == expected_state[claim["workflow"]], f"Unexpected checkpoint {claim['state']}")
    extract = latest(detail, "claim.extracted")
    check(set(extract["missing"]) == set(case.missing), f"Unexpected missing facts: {extract['missing']}")
    fields = extract["fields"]
    for field in case.missing:
        check(not fields.get(field), f"Invented {field}")
    if "policy_number" not in case.missing:
        check(fields.get("policy_number") == case.policy, f"Incorrect policy {fields.get('policy_number')}")
    if "loss_date" not in case.missing:
        check(fields.get("loss_date") == case.date, f"Incorrect date {fields.get('loss_date')}")
    if "loss_location" not in case.missing:
        city = "oakland" if case.peril in {"hail", "collision", "theft"} else "sacramento"
        check(city in fields.get("loss_location", "").casefold(), f"Incorrect location {fields.get('loss_location')}")
    classification = latest(detail, "claim.classified")
    check(classification["peril"] == case.peril, f"Incorrect peril {classification['peril']}")
    check(classification["injury_flag"] is (key == "injury"), "Incorrect injury assessment")
    check(classification["attorney_flag"] is (key == "attorney"), "Incorrect attorney assessment")
    decisions = [d for d in detail["decisions"] if d.get("model")]
    check(all(d["model"].startswith("gemini-") and d["tokens_in"] > 0 and d["tokens_out"] > 0 for d in decisions),
          "A model decision has no live Gemini token evidence")
    for kind in ("extract", "classify"):
        check(any(d["decision_type"] == kind for d in decisions), f"No saved {kind} model output")
    extraction_output = next(d["output"] for d in decisions if d["decision_type"] == "extract")
    check(extraction_output["accepted_fields"] == fields, "Accepted model facts disagree with the intake trace")
    if not case.photo:
        normalized_report = " ".join(case.report.casefold().split())
        for field in ("policy_number", "loss_date", "loss_location"):
            if field in case.missing:
                continue
            row = next(item for item in extraction_output["fields"] if item["name"] == field and item["value"] == fields[field])
            quote = " ".join((row.get("source_quote") or row["value"]).casefold().split())
            check(quote and quote in normalized_report and 0 <= row["confidence"] <= 1, f"Unsupported extracted {field}")
    classification_output = next(d["output"] for d in decisions if d["decision_type"] == "classify")
    check(0 <= classification_output["confidence"] <= 1 and bool(classification_output["alternatives"]),
          "Missing classification confidence or alternatives")
    calls = events(detail, "llm.completed")
    tasks = {d["task"] for d in calls}
    expected_tasks = {"extract", "classify", "narrative"}
    if claim["policy_id"]:
        expected_tasks.add("coverage")
    if key == "tiebreak":
        expected_tasks.add("tiebreak")
        tiebreak = next(d for d in decisions if d["decision_type"] == "tiebreak")
        check(tiebreak["output"]["workflow"] == claim["workflow"] and bool(tiebreak["alternatives"]),
              "Ambiguous fraud band lacks an auditable choice")
    if key == "lapsed":
        expected_tasks.add("letter")
        check(any(d["output"].get("task") == "letter" and d["output"].get("body") for d in decisions),
              "Denial letter model response was not saved")
    if case.photo:
        check(any(d["output"].get("task") == "vision" and d["output"].get("visible_damage") for d in decisions),
              "Vision model response was not saved")
    check(expected_tasks <= tasks, f"Missing live model tasks {expected_tasks - tasks}")
    starts = events(detail, "llm.started")
    check(all(any(s["task"] == c["task"] for s in starts) and c["tokens_out"] > 0 for c in calls),
          "Completed model call lacks start or usage")
    inv = latest(detail, "claim.investigated")
    retrieved = {c["id"] for tool in tools_used(detail, "guideline_search") for c in tool["result"]["chunks"]}
    citations = set(inv.get("citations", []))
    check(citations <= retrieved, f"Unknown citation(s) {citations - retrieved}")
    if claim["policy_id"]:
        check(citations and inv["covered"] is case.covered, "Coverage determination/citations incorrect")
        if case.covered and "loss_date" not in case.missing:
            calc = inv["payout_calculation"]
            payable = min(calc["coverage_limit"], max(0, calc["gross_estimate"] - calc["applied_deductible"]))
            check(calc["net_payable"] == round(payable, 2), "Indemnity inconsistent with the recorded policy terms")
    if key == "lapsed":
        check(any("LAPSE" in citation for citation in citations), "No policy lapse clause cited")
    if claim["workflow"] == "W1" and case.peril == "glass":
        check(any("GLASS" in c for c in citations), "No glass guideline in the coverage evidence")
    if key == "fraud":
        check(inv["duplicates"], "SIU referral lacks prior claim evidence")
    if key in {"high-fraud", "tiebreak"}:
        narrative = next(d["output"] for d in decisions if "plausible" in d["output"])
        check(narrative["plausible"] is (key == "tiebreak"), "Unexpected narrative plausibility")
    if claim["workflow"] in {"W3", "W5"}:
        target = "siu" if claim["workflow"] == "W3" else "senior_adjuster"
        check(latest(detail, "claim.escalated")["queue"] == target and tools_used(detail, "escalate_to_human"),
              "Wrong handoff or missing escalation tool")
    return {"route": f"{claim['workflow']}/{claim['rule_id']}", "state": claim["state"],
            "fields": fields, "missing": extract["missing"], "injury": classification["injury_flag"],
            "citations": sorted(citations), "models": sorted({d["model"] for d in decisions}),
            "calls": [{"task": c["task"], "model": c["model"], "tokens_out": c["tokens_out"]} for c in calls]}


def check_money(detail, paid, approval=None):
    claim = detail["claim"]
    payments = tools_used(detail, "payment_execute")
    check(claim["paid"] == paid and len(payments) == (1 if paid else 0),
          f"Expected one simulated payment of {paid}" if paid else "Payment before authorization")
    if paid:
        tool = payments[0]
        auth = tool["args"]["authorization"]
        check(tool["args"]["amount"] == paid and bool(tool["idempotency_key"]), "Incorrect amount or missing idempotency key")
        check(auth.get("approval_ref") == approval and (bool(approval) or bool(auth.get("policy_gate_ref"))),
              "Payment authorization inconsistent with route")


def run_case(base, key, case, timeout, result):
    if case.photo:
        encoded = base64.b64encode(PHOTO.read_bytes()).decode()
        image_request = {"image_base64": encoded, "mime": "image/jpeg", "policy_number": case.policy, "loss_date": case.date}
        if "loss_location" not in case.missing:
            image_request["loss_location"] = LOCATION
        created = api(base, "claims/inject_vision", image_request)
    else:
        created = api(base, "claims/inject_custom", {"fnol_text": case.report, "claimant_id": case.claimant or None})
    claim_id = result["claim_id"] = created["claim_id"]
    print(f"START {key} {claim_id}", flush=True)
    if case.photo:
        result["vision"] = {k: v for k, v in created.items() if k != "claim_id"}
        check(created["peril"] == "glass" and created["visible_damage"] and
              any(word in created["description"].casefold() for word in ("windscreen", "windshield")),
              "Vision did not identify visible windscreen damage")
    detail = await_checkpoint(base, claim_id, timeout)
    result["observed"] = detail["claim"]
    result["initial"] = verify_trace(detail, case, key)
    check_money(detail, case.expected_paid if detail["claim"]["workflow"] == "W1" else 0)
    if case.action == "documents":
        values = {"policy_number": case.policy, "loss_location": LOCATION, "loss_date": case.date}
        remaining = set(case.missing)
        for field in case.missing:
            check(set(latest(detail, "claim.parked")["doc_types"]) == remaining, "Wrong requested documents")
            count = len(detail["events"])
            api(base, f"claims/{claim_id}/documents", {"fields": {field: values[field]}})
            detail = await_checkpoint(base, claim_id, timeout, count)
            remaining.remove(field)
            check(set(latest(detail, "claim.document_received")["missing"]) == remaining, "Incorrect partial resume")
            if remaining:
                check(detail["claim"]["state"] == "INFO_PENDING", "Partial documents closed claim")
                check_money(detail, 0)
        expected_state = "CLOSED" if case.resume_route == "W1" else "REVIEW_PENDING"
        check(detail["claim"]["id"] == claim_id and detail["claim"]["workflow"] == case.resume_route and
              detail["claim"]["state"] == expected_state, "Complete documents did not reroute the original claim")
        check_money(detail, case.expected_paid if expected_state == "CLOSED" else 0)
        if case.resume_route == "W2":
            check(latest(detail, "approval.requested")["action"]["type"] == "deny", "Incorrect proposal after reassessment")
    elif case.action:
        req = latest(detail, "approval.requested")
        proposal = "deny" if key == "lapsed" else "close_without_payment" if key == "full-deductible" else "pay"
        check(req["action"]["type"] == proposal, "Incorrect proposal")
        if proposal == "deny":
            check(req["action"].get("letter_body") and req["action"].get("reason"), "Denial lacks letter or grounds")
        if proposal == "pay":
            check(detail["claim"]["amount_est"] == 2800 and req["action"]["amount"] == 2300,
                  "Collision proposal did not deduct the $500 policy excess")
        if proposal == "close_without_payment":
            check(latest(detail, "claim.investigated")["payout_calculation"]["net_payable"] == 0,
                  "Out-of-pocket repair should carry no indemnity")
        count = len(detail["events"])
        approval = req["approval_id"]
        body = {"resolution": case.action, "resolved_by": "demo-evaluation", "reason_code": "OPERATOR_REVIEW"}
        if case.action == "modify":
            body["delta"] = {"amount": 2150}
        api(base, f"approvals/{approval}/resolve", body)
        detail = await_checkpoint(base, claim_id, timeout, count)
        expected = "DENIED" if proposal == "deny" else "ESCALATED" if case.action == "reject" else "CLOSED"
        check(detail["claim"]["state"] == expected, f"Expected {expected} after {case.action}")
        check(latest(detail, "approval.resolved")["resolution"] == case.action, "Resolution not recorded")
        paid = (2150 if case.action == "modify" else req["action"]["amount"]) if expected == "CLOSED" and proposal == "pay" else 0
        check_money(detail, paid, approval)
    result["final"] = detail["claim"]
    result["model_audit"] = verify_model_audit(detail, case)
    result["route_history"] = [f"{r['workflow']}/{r['rule_id']}" for r in events(detail, "claim.routed")]
    result["tools"] = [t["tool"] for t in detail["tool_calls"]]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8080")
    parser.add_argument("--case", dest="cases", choices=CASES, action="append")
    parser.add_argument("--timeout", type=int, default=180, help="Seconds per checkpoint")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    base = args.base.rstrip("/")
    check(api(base, "health")["gemini_configured"], "This suite requires live Gemini")
    report = {"started": datetime.now(timezone.utc).isoformat(), "base": base, "cases": []}
    for key in args.cases or CASES:
        start = time.monotonic()
        result = {"case": key}
        try:
            run_case(base, key, CASES[key], args.timeout, result)
            result["passed"] = True
        except (ValueError, KeyError, IndexError, StopIteration, RuntimeError, TimeoutError, URLError) as exc:
            result.update(passed=False, error=str(exc) or type(exc).__name__)
        result["seconds"] = round(time.monotonic() - start, 1)
        report["cases"].append(result)
        print(f"{'PASS' if result['passed'] else 'FAIL'} {key} {result.get('claim_id', '')} "
              f"{result.get('route_history', result.get('error'))} ({result['seconds']}s)", flush=True)
        if args.output:
            args.output.parent.mkdir(exist_ok=True, parents=True)
            args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    return int(any(not row["passed"] for row in report["cases"]))


if __name__ == "__main__":
    sys.exit(main())
