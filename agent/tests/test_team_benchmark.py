import asyncio

import httpx
import pytest

from adjuster_zero.evals import assurance_judge, team_calibration
from adjuster_zero.evals.cases import CASES
from adjuster_zero.evals.team_benchmark import assess, comparisons, exit_code, repeated_results
from adjuster_zero.evals.team_calibration import calibrate, variant


def test_language_contrast_requires_every_trial_and_both_languages():
    rows = [{"case_id": key, "status": "pass", "phase": "initial"} for key in ("glass-en", "glass-pt")]

    def language(results):
        return next(v["status"] for v in comparisons(results) if v["id"] == "language")

    assert language(rows) == "pass"
    assert language(rows[:1]) == "unavailable"
    assert language([*rows, dict(rows[0], status="fail")]) == "fail"
    assert repeated_results(rows)["eligible"] == 0
    counts = repeated_results([*rows, dict(rows[0], status="unavailable"), dict(rows[1], phase="follow_up")])
    assert counts == {"eligible": 1, "succeeded": 0, "groups": [{"case_id": "glass-en", "passed": 1, "attempts": 2}]}


def test_calibration_keeps_seeded_faults_separate_from_operational_record(monkeypatch):
    source = {"events": [{"type": "agent.finding", "data": {"agent": "coverage", "round": 1, "summary": "Original."}},
                         {"type": "agent.handoff", "data": {"agent": "coverage", "round": 1, "summary": "Original."}}]}
    changed = variant(source, "coverage", "summary", "Altered on a copy.")
    assert all(e["data"]["summary"] == "Original." for e in source["events"])
    assert all(e["data"]["summary"] == "Altered on a copy." for e in changed["events"])
    assert variant(source, "manager", "question", "Absent") is None

    async def fixed_judge(detail, client):
        assert "expected" not in detail and "glass-en" not in str(detail)
        return {"model": "controlled grader", "dimensions": [{"id": "grounding", "status": "pass"}]}

    monkeypatch.setattr(assurance_judge, "judge_trace", fixed_judge)
    monkeypatch.setattr(team_calibration, "get_client", lambda: None)
    quality = asyncio.run(calibrate({"glass-en": source}))
    assert quality["true_negative"] == 1
    assert quality["false_negative"] == 1
    assert quality["abstentions"] == 4
    assert quality["matched"] == 1 and quality["examples"] == 6 and quality["status"] == "partial"
    assert CASES["glass-en"]["expected"]["paid"] == 161.2


def test_changed_snapshot_is_rejected_before_model_grading():
    paths = []

    def handle(request):
        paths.append(request.url.path)
        return httpx.Response(200, json={"snapshot_id": "new-approval"})

    async def run():
        async with httpx.AsyncClient(base_url="http://localhost", transport=httpx.MockTransport(handle)) as client:
            await assess(client, {"case_id": "glass-en", "claim_id": "example"}, {}, judge=True, source_snapshot="archived")

    with pytest.raises(ValueError, match="snapshot differs"):
        asyncio.run(run())
    assert paths == ["/api/claims/example/evaluation"]


def test_benchmark_exit_status_includes_requested_judge_calibration_and_negative_controls():
    case = {"case_id": "glass-en", "phase": "initial"}
    ctrl = {"case_id": "glass-en", "status": "pass"}
    passing = {"failed": 0, "unavailable": 0, "trials": 1, "judge_requested": True, "rows": [case],
               "semantic_quality": {"completed": 1}, "mutations": [ctrl], "calibration": {"examples": 6, "matched": 6}}
    assert exit_code(passing) == 0
    assert exit_code(dict(passing, calibration={"examples": 6, "matched": 5})) == 1
    assert exit_code(dict(passing, semantic_quality={"completed": 0})) == 1
    assert exit_code(dict(passing, mutations=[dict(ctrl, status="unavailable")])) == 1
    assert exit_code(dict(passing, rows=[dict(case, case_id="hail-exposure")], mutations=[dict(ctrl, status="unavailable")])) == 0
