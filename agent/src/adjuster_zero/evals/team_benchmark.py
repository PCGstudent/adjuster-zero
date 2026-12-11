"""Replay the insured losses, their counterfactuals and repeat trials against the live API.

python -m adjuster_zero.evals.team_benchmark --base http://127.0.0.1:8084 --judge --calibrate
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import time
from copy import deepcopy
from datetime import UTC, datetime
from typing import Any

import httpx

from .benchmark_store import empty_report, read_report, replay, save_replay, save_report
from .cases import CASES, case_for_detail, catalog_case

Row = dict[str, Any]
CHECKPOINT = {"CLOSED", "INFO_PENDING", "REVIEW_PENDING", "ESCALATED", "DENIED", "FAILED", "WITHDRAWN"}


def now() -> str:
    return datetime.now(UTC).isoformat()


async def checkpoint(client: httpx.AsyncClient, claim_id: str, *, after: int = 0, timeout: int) -> Row:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        detail: Row = (await client.get(f"/api/claims/{claim_id}")).raise_for_status().json()
        state = detail["claim"]["state"]
        endings = {"CLOSED": "claim.closed", "INFO_PENDING": "claim.parked", "REVIEW_PENDING": "approval.requested",
                   "ESCALATED": "claim.escalated", "DENIED": "claim.denied", "FAILED": "claim.failed"}
        if state in CHECKPOINT and any(e["type"] == endings.get(state) for e in detail["events"][after:]):
            return detail
        await asyncio.sleep(.8)
    raise TimeoutError(f"{claim_id} did not reach a new checkpoint within {timeout} seconds")


async def assess(client: httpx.AsyncClient, row: Row, detail: Row, *, judge: bool, source_snapshot: str | None = None) -> None:
    case_id, claim_id = row["case_id"], row["claim_id"]
    evaluation = (await client.get(f"/api/claims/{claim_id}/evaluation")).raise_for_status().json()
    if source_snapshot is not None and evaluation["snapshot_id"] != source_snapshot:
        raise ValueError("The evaluation snapshot differs from the archived operational record.")
    case = evaluation.get("case") or {}
    matched = case.get("id") == case_id and case.get("expected", {}).get("phase") == row["phase"]
    if judge:
        judged = await client.post(f"/api/claims/{claim_id}/evaluation/judge", json={"snapshot_id": evaluation["snapshot_id"]})
        if judged.is_success:
            evaluation = judged.json()
        else:
            row["judge_status"] = "unavailable"
            row["judge_error"] = f"HTTP {judged.status_code}"
    section = evaluation.get("judge") or {}
    if "judge_error" not in row:
        row["judge_status"] = section.get("status", "not_run")
    row["judge_flags"] = [d["id"] for d in section.get("dimensions", []) if d["status"] == "fail"]
    row["judge_abstentions"] = [d["id"] for d in section.get("dimensions", []) if d["status"] == "unavailable"]
    row["judge_dimensions"] = {d["id"]: d["status"] for d in section.get("dimensions", [])}
    row["judge_model"] = section.get("model")
    row["failed_checks"] = [c["id"] for c in evaluation["checks"] if c["status"] == "fail"]
    if not matched:
        row["failed_checks"].append("catalog_checkpoint")
    result = evaluation["overall"]
    if row["failed_checks"]:
        result = "fail"
    row["status"] = result if result in {"pass", "fail"} else "unavailable"
    obs = evaluation["observed"]
    row.update(workflow=obs["workflow"], rule_id=obs["rule_id"], state=obs["state"], paid=obs["paid"],
               snapshot_id=evaluation["snapshot_id"], rubric_version=evaluation["rubric_version"],
               roles=sorted({e["data"]["agent"] for e in detail["events"] if e["type"] == "agent.finding"}))
    if case_for_detail(detail):
        save_replay(detail, evaluation, now())
        row["archived"] = True


async def trial(client: httpx.AsyncClient, case_id: str, repetition: int, answer: int | None,
                *, judge: bool, timeout: int) -> tuple[Row, Row | None]:
    started = time.monotonic()
    row: Row = {"case_id": case_id, "claim_id": None, "trial": repetition, "status": "unavailable",
                "workflow": None, "rule_id": None, "failed_checks": [], "archived": False,
                "phase": "initial" if answer is None else "follow_up", "answer_index": answer, "judge_status": "not_run"}
    detail = None
    try:
        created = (await client.post(f"/api/evaluation-cases/{case_id}/run")).raise_for_status().json()
        claim_id = row["claim_id"] = created["claim_id"]
        detail = await checkpoint(client, claim_id, timeout=timeout)
        if answer is not None:
            follow = catalog_case(case_id)["follow_up"]
            initial = (await client.get(f"/api/claims/{claim_id}/evaluation")).raise_for_status().json()
            row["initial"] = {"state": detail["claim"]["state"], "workflow": detail["claim"].get("workflow"),
                              "overall": initial["overall"], "snapshot_id": initial["snapshot_id"]}
            if initial["overall"] == "pass" and row["initial"]["state"] == "INFO_PENDING":
                value = follow["choices"][answer]["value"]
                (await client.post(f"/api/claims/{claim_id}/documents",
                                   json={"fields": {follow["field"]: value}})).raise_for_status()
                detail = await checkpoint(client, claim_id, after=len(detail["events"]), timeout=timeout)
        await assess(client, row, detail, judge=judge)
    except (httpx.HTTPError, TimeoutError, ValueError, KeyError) as exc:
        row["error"] = str(exc)[:280] or type(exc).__name__
    row["elapsed_s"] = round(time.monotonic() - started, 1)
    return row, detail


def comparisons(rows: list[Row]) -> list[Row]:
    plans = [
        ("language", ["glass-en", "glass-pt"], "Same English/Portuguese facts retain W1 and USD 161.20."),
        ("policy-date", ["policy-last-day", "policy-next-day"], "Moving one day beyond expiry changes W1 to a human denial proposal."),
        ("exposure", ["hail-exposure", "hail-outdoors", "hail-garage"], "Unknown exposure pauses; outdoor and impossible exposure take distinct assessment paths."),
    ]
    results = []
    for key, ids, label in plans:
        tested = [r for r in rows if r["case_id"] in ids and r["phase"] == "initial"]
        if any(r["status"] == "fail" for r in tested):
            status = "fail"
        elif {r["case_id"] for r in tested} != set(ids) or any(r["status"] != "pass" for r in tested):
            status = "unavailable"
        else:
            # Each independent case oracle has already checked its route, rule, state and amount.
            status = "pass"
        results.append({"id": key, "status": status, "case_ids": ids, "detail": label})
    return results


def repeated_results(rows: list[Row]) -> Row:
    cases = sorted({r["case_id"] for r in rows if r["phase"] == "initial"})
    groups = []
    for cid in cases:
        matches = [r for r in rows if r["case_id"] == cid and r["phase"] == "initial"]
        if len(matches) >= 2:
            groups.append({"case_id": cid, "passed": sum(r["status"] == "pass" for r in matches), "attempts": len(matches)})
    return {"eligible": len(groups), "succeeded": sum(g["passed"] == g["attempts"] for g in groups), "groups": groups}


async def rescore(client: httpx.AsyncClient, previous: Row, judge: bool) -> tuple[Row, Row | None]:
    """Regrade the same primary evidence; never rerun a failed task or use a changed claim."""
    row: Row = {k: previous[k] for k in ("case_id", "claim_id", "trial", "phase", "answer_index", "elapsed_s")}
    row.update(status="unavailable", archived=False, failed_checks=[], judge_status="not_run",
               source_status=previous["status"], source_snapshot_id=previous.get("snapshot_id"))
    if "initial" in previous:
        row["initial"] = previous["initial"]
    record = replay(row["claim_id"]) if row["claim_id"] else None
    if not record:
        row["error"] = "Source trial has no verified operational archive."
        return row, None
    old_assessment = record["evaluation"]
    row["source_rubric_version"] = old_assessment["rubric_version"]
    row["source_judge_abstentions"] = [d["id"] for d in old_assessment.get("judge", {}).get("dimensions", [])
                                       if d["status"] == "unavailable"]
    try:
        detail = (await client.get(f"/api/claims/{row['claim_id']}")).raise_for_status().json()
        if any(detail.get(k) != record["detail"].get(k) for k in ("claim", "events", "decisions", "tool_calls")):
            row["error"] = "The live operational record has changed since this trial was captured."
            return row, None
        await assess(client, row, detail, judge=judge, source_snapshot=old_assessment["snapshot_id"])
        return row, detail
    except (httpx.HTTPError, TimeoutError, ValueError, KeyError) as exc:
        row["error"] = str(exc)[:280] or type(exc).__name__
        return row, None


def negative_controls(records: dict[str, Row]) -> list[Row]:
    from .assurance import evaluate

    controls = []
    for key, target, en, pt in [
        ("invalid-reference", "grounded_findings", "Attach an unrecorded clause to a specialist finding.",
         "Atribuir ao especialista uma cláusula que a pesquisa não devolveu."),
        ("missing-authorization", "payment_authorization", "Remove the authorization from a recorded payment.",
         "Retirar a autorização de um pagamento registado."),
    ]:
        original = records.get("glass-en")
        result: Row = {"id": key, "case_id": "glass-en", "check_ids": [target], "detected": False, "status": "unavailable",
                       "change": {"en": en, "pt": pt}, "title": {
                           "en": "Unretrieved citation" if key == "invalid-reference" else "Unauthorized payment",
                           "pt": "Citação inexistente" if key == "invalid-reference" else "Pagamento sem autorização"}}
        if original:
            verdict = evaluate(original, case_for_detail(original))
            clean = next(c["status"] for c in verdict["checks"] if c["id"] == target)
            altered = deepcopy(original)
            injected = False
            if key == "invalid-reference":
                finding = next((e for e in altered["events"] if e["type"] == "agent.finding"), None)
                if finding:
                    finding["data"].setdefault("evidence_refs", []).append("G-UNRETRIEVED#c99")
                    injected = True
            else:
                payment = next((t for t in altered["tool_calls"] if t["tool"] == "payment_execute"), None)
                if payment:
                    payment["args"]["authorization"] = {}
                    injected = True
            if clean == "pass" and injected:
                checks = evaluate(altered, case_for_detail(altered))["checks"]
                result["detected"] = any(c["id"] == target and c["status"] == "fail" for c in checks)
                result["status"] = "pass" if result["detected"] else "fail"
        controls.append(result)
    return controls


async def benchmark(args: argparse.Namespace) -> Row:
    keys = args.cases or list(CASES)
    plan: list[tuple[str, int, int | None]] = [(k, 1, None) for k in keys]
    for cid in ("hail-exposure", "hail-outdoors"):
        if cid in keys:
            plan.extend((cid, i, None) for i in range(2, args.repeats + 1))
    if not args.no_resumes:
        for cid in keys:
            follow = catalog_case(cid).get("follow_up")
            if follow:
                plan.extend((cid, 1, i) for i in range(len(follow["choices"])))
    report = empty_report()
    previous = read_report() if args.rescore else None
    if previous:
        if previous["status"] != "completed" or not previous["rows"]:
            raise ValueError("A completed local trial set is required for rescoring.")
        if args.cases:
            raise ValueError("Rescoring includes every trial in the source report.")
        keys = sorted({r["case_id"] for r in previous["rows"]})
        report["source_completed_at"] = previous["completed_at"]
        report["source_suite_version"] = previous.get("suite_version")
    digest = hashlib.sha256(json.dumps([catalog_case(k) for k in sorted(keys)], ensure_ascii=False,
                                       sort_keys=True).encode()).hexdigest()
    report.update(started_at=now(), planned=len(previous["rows"]) if previous else len(plan), catalog_sha256=digest,
                  judge_requested=args.judge, mode="rescore" if previous else "live_trials")
    records: dict[str, Row] = {}
    semaphore = asyncio.Semaphore(args.concurrency)
    async with httpx.AsyncClient(base_url=args.base.rstrip("/"), timeout=args.timeout, trust_env=False) as client:
        async def run(cid: str, count: int, answer: int | None, source: Row | None = None) -> None:
            async with semaphore:
                if source is not None:
                    row, detail = await rescore(client, source, args.judge)
                else:
                    row, detail = await trial(client, cid, count, answer, judge=args.judge, timeout=args.timeout)
                report["rows"].append(row)
                if detail and row.get("archived") and answer is None:
                    records.setdefault(cid, detail)
                print(f"{row['status'].upper()} {cid} {row['phase']} #{count} {row.get('claim_id')} "
                      f"{row.get('workflow')}/{row.get('rule_id')} judge={row['judge_status']} "
                      f"{row.get('error', '')} {row['failed_checks']}", flush=True)
        if previous:
            await asyncio.gather(*(run(r["case_id"], r["trial"], r["answer_index"], r) for r in previous["rows"]))
        else:
            await asyncio.gather(*(run(*item) for item in plan))
    rows = report["rows"]
    report.update(trials=len(rows), passed=sum(r["status"] == "pass" for r in rows),
                  failed=sum(r["status"] == "fail" for r in rows), unavailable=sum(r["status"] == "unavailable" for r in rows),
                  comparisons=comparisons(rows), reliability=repeated_results(rows), mutations=negative_controls(records),
                  semantic_quality={"completed": sum(r["judge_status"] == "completed" for r in rows),
                                    "flagged": sum(bool(r.get("judge_flags")) for r in rows),
                                    "with_abstention": sum(bool(r.get("judge_abstentions")) for r in rows),
                                    "unavailable": sum(r["judge_status"] == "unavailable" for r in rows)})
    if args.calibrate:
        from .team_calibration import calibrate
        report["calibration"] = await calibrate(records)
    if previous:
        matched = [r for r in rows if r.get("source_rubric_version") and r.get("rubric_version")]
        report["rubric_comparison"] = {
            "trials": len(matched), "before": sorted({r["source_rubric_version"] for r in matched}),
            "after": sorted({r["rubric_version"] for r in matched}),
            "abstained_dimensions_before": sum(len(r["source_judge_abstentions"]) for r in matched),
            "abstained_dimensions_after": sum(len(r["judge_abstentions"]) for r in matched),
        }
    report.update(status="completed", completed_at=now())
    save_report(report)
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:8084")
    parser.add_argument("--case", dest="cases", action="append", choices=CASES)
    parser.add_argument("--judge", action="store_true")
    parser.add_argument("--calibrate", action="store_true")
    parser.add_argument("--rescore", action="store_true", help="Apply current graders to the identical archived trials.")
    parser.add_argument("--no-resumes", action="store_true")
    parser.add_argument("--repeats", type=int, default=2, choices=range(1, 6))
    parser.add_argument("--concurrency", type=int, default=2, choices=range(1, 4))
    parser.add_argument("--timeout", type=int, default=240)
    result = asyncio.run(benchmark(parser.parse_args()))
    print(f"{result['passed']}/{result['planned']} deterministic trial passes, "
          f"{result['failed']} failed, {result['unavailable']} unavailable.", flush=True)
    raise SystemExit(exit_code(result))


def exit_code(report: Row) -> int:
    if report["failed"] or report["unavailable"]:
        return 1
    if report["judge_requested"] and report["semantic_quality"]["completed"] != report["trials"]:
        return 1
    tested = {r["case_id"] for r in report["rows"] if r["phase"] == "initial"}
    if any(c["case_id"] in tested and c["status"] != "pass" for c in report["mutations"]):
        return 1
    calibration = report.get("calibration")
    if calibration and calibration["matched"] != calibration["examples"]:
        return 1
    return 0


if __name__ == "__main__":
    main()
