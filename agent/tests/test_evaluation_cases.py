from copy import deepcopy

from adjuster_zero.evals import benchmark_store
from adjuster_zero.evals.cases import CASES, case_for_detail, case_receipt, catalog_case


def receipt_detail(key):
    case = CASES[key]
    return {"claim": {"id": "CLM-2026-0123456789AB", "claimant_id": case["claimant_id"]},
            "events": [{"type": "claim.received", "data": {"fnol_text": case["report"], "team_mode": True,
                                                           "evaluation_case": case_receipt(case)}}]}


def test_reference_requires_original_server_receipt_and_matching_input():
    real = receipt_detail("policy-next-day")
    assert case_for_detail(real)["expected"]["proposal"] == "deny"
    for key, value in (("fnol_text", CASES["policy-last-day"]["report"]), ("evaluation_case", {}),
                       ("intake_fields", {"loss_location": "elsewhere"}), ("team_mode", False)):
        changed = deepcopy(real)
        changed["events"][0]["data"][key] = value
        assert case_for_detail(changed) is None
    real["claim"]["claimant_id"] = "CLMT-OTHER"
    assert case_for_detail(real) is None


def test_only_prelabelled_followups_enable_reference_comparison():
    detail = receipt_detail("hail-exposure")
    before = case_for_detail(detail)
    assert before["expected"]["required_fields"] == ["vehicle_exposure"]
    answer = catalog_case("hail-exposure")["follow_up"]["choices"][0]["value"]
    detail["events"].append({"type": "claim.document_received", "data": {"fields": {"vehicle_exposure": answer}}})
    assert case_for_detail(detail)["expected"]["phase"] == "follow_up"
    assert before["expected"]["phase"] == "initial"
    edited = deepcopy(detail)
    edited["events"][-1]["data"]["fields"]["loss_date"] = "2026-07-04"
    assert case_for_detail(edited) is None
    detail["events"][-1]["data"]["fields"]["vehicle_exposure"] = "We are waiting for our repairer."
    assert case_for_detail(detail) is None


def test_cause_case_tracks_only_prelabelled_replies_on_the_same_claim():
    case = "cause-clarification"
    initial = receipt_detail(case)
    assert case_receipt(CASES["glass-en"])["version"] == "claims-team-2026-12-v1"
    assert initial["events"][0]["data"]["evaluation_case"]["version"] == "claims-team-2026-12-v2"
    pilot = deepcopy(initial)
    pilot["events"][0]["data"]["evaluation_case"]["version"] = "claims-team-2026-12-v1"
    assert case_for_detail(pilot)["version"] == "claims-team-2026-12-v1"
    pilot["events"][0]["data"]["evaluation_case"]["input_sha256"] = "unmatched"
    assert case_for_detail(pilot) is None
    options = [option["value"] for option in catalog_case(case)["follow_up"]["choices"]]

    def replied(*values):
        trial = deepcopy(initial)
        trial["events"].extend({"type": "claim.document_received", "data": {"fields": {"loss_cause": v}}} for v in values)
        return case_for_detail(trial)

    first = replied()["expected"]
    assert first["required_fields"] == ["loss_cause"] and first["rules"] == ["R-CAUSE-ASK"] and first["paid"] == 0
    still_looking = replied(options[0])["expected"]
    assert still_looking["phase"] == "follow_up" and still_looking["states"] == ["INFO_PENDING"]
    definitive = replied(options[0], options[1])["expected"]
    assert definitive["workflows"] == ["W1"] and definitive["paid"] == 161.20 and definitive["reference_docs"] == ["G-AUTO-GLASS"]
    for history in [(options[2],), (options[0], options[0]), (options[0], options[2])]:
        stopped = replied(*history)["expected"]
        assert stopped["workflows"] == ["W5"] and stopped["paid"] == 0
    assert replied("The claimant supplied a different account.", options[1]) is None
    assert replied(options[1], options[0]) is None


def test_review_changes_scope_of_checkpoint_oracle():
    detail = receipt_detail("policy-next-day")
    detail["events"].append({"type": "approval.resolved", "data": {"resolution": "approve"}})
    assert case_for_detail(detail)["expected"]["states"] == []
    assert case_for_detail(detail)["expected"]["paid"] is None
    assert CASES["policy-next-day"]["expected"]["states"] == ["REVIEW_PENDING"]


def test_archive_replays_verified_synthetic_runs_after_restart(tmp_path, monkeypatch):
    monkeypatch.setattr(benchmark_store, "REPORTS", tmp_path)
    assert benchmark_store.read_report()["status"] == "not_run"
    detail = receipt_detail("glass-pt")
    claim_id = detail["claim"]["id"]
    benchmark_store.save_replay(detail, {"claim_id": claim_id}, "recorded")
    assert benchmark_store.replay(claim_id)["detail"] == detail
    assert benchmark_store.replay("unknown") is None
    benchmark_store.save_report({"status": "completed", "trials": 2})
    assert benchmark_store.read_report()["trials"] == 2


def test_regrading_preserves_original_report_and_rubric(tmp_path, monkeypatch):
    monkeypatch.setattr(benchmark_store, "REPORTS", tmp_path)
    detail = receipt_detail("glass-en")
    cid = detail["claim"]["id"]
    for version in (1, 2):
        bench = {"status": "completed", "completed_at": f"2026-12-10T12:0{version}:00Z", "rubric": version}
        benchmark_store.save_replay(detail, {"claim_id": cid, "snapshot_id": "same", "rubric_version": str(version)},
                                    bench["completed_at"])
        benchmark_store.save_report(bench)
    assert len(list((tmp_path / "history").glob("*.json"))) == 2
    assert len(list((tmp_path / "history" / "runs" / cid).glob("*.json"))) == 1
    assert benchmark_store.replay(cid)["evaluation"]["rubric_version"] == "2"
