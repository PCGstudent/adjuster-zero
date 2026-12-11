"""Local, read-only replay files for the synthetic evaluation suite."""

from __future__ import annotations

import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any

from .cases import SUITE_VERSION

REPORTS = Path(__file__).resolve().parents[4] / "evals" / "reports" / "team-assurance"
_CLAIM_ID = re.compile(r"CLM-[0-9]{4}-[A-F0-9]{12}")


def empty_report() -> dict[str, Any]:
    return {"status": "not_run", "suite_version": SUITE_VERSION, "completed_at": None, "planned": 0,
            "trials": 0, "passed": 0, "failed": 0, "unavailable": 0, "rows": [], "comparisons": [],
            "calibration": None, "reliability": {"eligible": 0, "succeeded": 0, "groups": []}}


def read_report() -> dict[str, Any]:
    try:
        report: dict[str, Any] = json.loads((REPORTS / "latest.json").read_text(encoding="utf-8"))
    except FileNotFoundError:
        return empty_report()
    return report


def replay(claim_id: str) -> dict[str, Any] | None:
    if not _CLAIM_ID.fullmatch(claim_id):
        return None
    try:
        record: dict[str, Any] = json.loads((REPORTS / "runs" / f"{claim_id}.json").read_text(encoding="utf-8"))
        return record
    except FileNotFoundError:
        return None


def _write(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as handle:
        tmp = Path(handle.name)
        try:
            json.dump(data, handle, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        except BaseException:
            handle.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def save_report(report: dict[str, Any]) -> None:
    for version in (read_report(), report):
        if version.get("completed_at"):
            stamp = re.sub(r"[^0-9A-Za-z-]", "", version["completed_at"])
            _write(REPORTS / "history" / f"{stamp}.json", version)
    _write(REPORTS / "latest.json", report)


def save_replay(detail: dict[str, Any], evaluation: dict[str, Any], timestamp: str) -> None:
    from .cases import case_for_detail

    claim_id = detail["claim"]["id"]
    if (not _CLAIM_ID.fullmatch(claim_id) or not case_for_detail(detail)
            or claim_id != evaluation.get("claim_id")):
        raise ValueError("Only verified synthetic suite runs can be archived")
    previous = replay(claim_id)
    if previous:
        old = previous["evaluation"]
        if (old.get("rubric_version"), old.get("snapshot_id")) != (evaluation.get("rubric_version"), evaluation.get("snapshot_id")):
            stamp = re.sub(r"[^0-9A-Za-z-]", "", previous["archived_at"])
            _write(REPORTS / "history" / "runs" / claim_id / f"{stamp}.json", previous)
    _write(REPORTS / "runs" / f"{claim_id}.json",
           {"detail": detail, "evaluation": evaluation, "archived_at": timestamp})
