"""extract_fnol_fields (T-01) — FNOL text → typed fields + per-field confidence.

flash-lite via GeminiClient, schema-validated with one repair retry. Returns the
validated model plus call metadata for the decision log.
"""

from __future__ import annotations

import datetime as dt
import re
from collections.abc import Mapping

from ..llm import GeminiClient, TaskKind
from ..llm.client import EventSink, LLMCallMeta
from .schemas import FnolExtraction

_SYSTEM = (
    "You are a claims intake extractor. Read the First Notice of Loss and extract "
    "structured fields. Required fields for an auto claim are: policy_number, "
    "loss_date (ISO YYYY-MM-DD), loss_location, peril, description. List any "
    "required field you cannot find in `missing_required`. Set overall_completeness "
    "to the fraction of required fields confidently present. Never invent a value; "
    "use null and lower confidence when unsure. For policy_number, loss_date and "
    "loss_location include the shortest verbatim source_quote that supports the "
    "value. The current date in your instructions is not evidence that the loss "
    "happened today. Do not infer the location from the policy, claimant or peril."
)
# NOTE: `overall_completeness` and `missing_required` returned by the LLM are kept
# for observability ONLY. Routing uses `assess_completeness` below — the orchestrator
# disposes (thesis 1/2), the LLM does not score its own gate.

# Canonical intake facts that gate completeness: who is covered (policy), when
# (loss_date) and where (loss_location). Completeness is computed DETERMINISTICALLY
# from the presence of these (thesis 1/2: the orchestrator disposes; routing is
# deterministic over typed inputs) — never from the LLM's self-reported
# `overall_completeness`, which proved unreliable (it scored a fully-specified
# claim at 0.80, sending it to the info-request loop). `peril` is the classifier's
# job and `description` is the narrative itself, so neither gates completeness.
REQUIRED_INTAKE_FIELDS: tuple[str, ...] = ("policy_number", "loss_date", "loss_location")


def assess_completeness(fields: Mapping[str, str | None]) -> tuple[float, list[str]]:
    """Deterministic intake completeness over `REQUIRED_INTAKE_FIELDS`.

    Returns ``(completeness 0..1, missing_field_names)``. A field counts as present
    when it has a non-blank value; the missing list drives the W4 document request,
    so it names exactly the facts we still need from the claimant.
    """
    present = [f for f in REQUIRED_INTAKE_FIELDS if (fields.get(f) or "").strip()]
    missing = [f for f in REQUIRED_INTAKE_FIELDS if f not in present]
    return len(present) / len(REQUIRED_INTAKE_FIELDS), missing


def intake_facts(
    result: FnolExtraction, narrative: str, supplied: Mapping[str, str], *, verify_source: bool
) -> tuple[dict[str, str], dict[str, float]]:
    """Keep evidenced intake facts, then apply explicit form fields.

    Relative dates can legitimately differ from the literal loss date. Their
    quoted phrase must still appear in the report. Deterministic fixtures already
    supply structured outputs and do not have a model prompt to substantiate.
    """
    fields: dict[str, str] = {}
    confidence: dict[str, float] = {}
    source = " ".join(narrative.casefold().split())
    for field in result.fields:
        if not field.value or field.value.strip().casefold() in {
            "", "unknown", "n/a", "unspecified", "not specified", "not provided", "not mentioned",
        }:
            continue
        value = field.value.strip()
        if verify_source and field.name in REQUIRED_INTAKE_FIELDS:
            support = " ".join((field.source_quote or value).casefold().split())
            if not support or support not in source:
                continue
            if field.name == "policy_number" and value.casefold() not in source:
                continue
            if field.name == "loss_location" and value.casefold() not in support:
                # Retain the claimant's exact place description when a model
                # expands an abbreviation or adds a city/state absent from it.
                named_parts = {word for word in re.findall(r"\w+", value.casefold()) if len(word) > 2}
                if not named_parts.intersection(re.findall(r"\w+", support)):
                    continue
                value = (field.source_quote or value).strip()
            if field.name == "loss_date":
                try:
                    value = dt.date.fromisoformat(value).isoformat()
                except ValueError:
                    continue
        if field.name == "policy_number":
            value = value.upper()
        fields[field.name] = value
        confidence[field.name] = field.confidence
    for key, value in supplied.items():
        if key in REQUIRED_INTAKE_FIELDS and value.strip():
            fields[key] = value.strip().upper() if key == "policy_number" else value.strip()
            confidence[key] = 1.0
    return fields, confidence


async def extract_fnol_fields(
    client: GeminiClient,
    fnol_text: str,
    *,
    today: str | None = None,
    event_sink: EventSink | None = None,
) -> tuple[FnolExtraction, LLMCallMeta]:
    # Ground the model in the real current date so relative dates ("yesterday",
    # "last Tuesday") resolve correctly. Without this the model falls back to its
    # own stale notion of "now", and a wrong loss_date wrongly trips the coverage
    # pre-screen (policy-inactive-at-loss).
    today = today or dt.datetime.now(dt.UTC).date().isoformat()
    prompt = (
        f"Today's date is {today}. Resolve any relative dates in the notice "
        "(e.g. 'yesterday', 'last week') against it and output loss_date as ISO "
        f"YYYY-MM-DD.\n\nFNOL text:\n\"\"\"\n{fnol_text}\n\"\"\"\n\nExtract the fields."
    )
    return await client.generate_structured(
        TaskKind.EXTRACT, prompt, FnolExtraction, system=_SYSTEM, event_sink=event_sink
    )
