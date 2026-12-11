"""Independent causation and plausibility review of the claimant's account.

This is the LLM half of fraud_signal_scan v2. A physically impossible,
fantastical, or self-contradictory loss cause is NOT plausible and must not be
straight-through processed — it becomes a high-weight fraud signal that pushes
the claim out of the STP band and into human review. Mundane losses pass
untouched, so clean claims still auto-settle.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any, Literal

from pydantic import Field, field_validator

from ..domain.aggregate import CauseVerification
from ..domain.circumstances import IncidentEvidence, IntentStatus
from ..llm import GeminiClient, TaskKind
from ..llm.client import EventSink, LLMCallMeta
from .intent import AUTHORSHIP, EXCLUSION_REVIEW, legacy_intent_hold

_SYSTEM = (
    "You screen an insurance loss narrative for PLAUSIBILITY and internal "
    "COHERENCE. A cause that is physically impossible, fantastical/fictional "
    "(e.g. aliens, monsters, magic), or self-contradictory is NOT plausible. A "
    "normal, mundane loss (rock, hail, collision, theft, water) IS plausible. Be "
    "strict about materially impossible or internally conflicting causes; do NOT penalize merely unusual but "
    "physically-possible events. Distinguish an exceptional real accident, metaphor or expression of uncertainty "
    "from a literal claim about how the damage occurred. Also check the provisional peril independently against "
    "the original account. A pattern of dents, a simile or an inference from the classifier cannot establish hail. "
    "An explicit report of a hailstorm is enough to evaluate the hail hypothesis even if exposure still needs "
    "clarification. Observed damage to the windshield itself can support glass. A reported collision, theft or "
    "other physical event does not require independent witnesses for this check. For other, require a coherent "
    "account of an event. Set peril_supported=false when the proposed cause is unknown, guessed or contradicted. "
    "Quote the exact words supporting your assessment in their original language. Keep the public reason neutral. "
    "When the cause is unresolved, write one short, neutral follow-up question in the claimant's language, "
    "specific to the discrepancy or missing observation. Name the damage they reported and ask whether they "
    "saw what struck that part or what marks, images or another observation indicate. Avoid generic questions "
    "like 'what really happened?' or any implication of dishonesty. Do not demand witnesses for an ordinary loss. "
    "On the initial report, use more_detail_possible even when the cause is uncertain: the claimant has not "
    "had a chance to answer. Read the latest clarification "
    "as a correction that can supersede earlier speculation, including a mistaken or figurative account. "
    "Mark provided_facts only if the new facts materially resolve the cause. Then quote the specific new words "
    "from that latest reply. Distinguish an intention to check later (more_detail_possible) from an explicit "
    "statement that no further information is available (unknown_to_claimant). Write a concrete contingency "
    "question even if more evidence will turn out to be unnecessary; it is displayed only while a clarification "
    "is required. When someone already says they found the damage and did not witness the event, accept that "
    "answer. Never ask them again what they personally saw strike the car or to justify an earlier conjecture. "
    "If the latest reply identifies a recording, witness, photograph or other source, explicitly name that "
    "particular source and ask about its result if available. A source requested but not obtained is pending, "
    "not proof. Do not assume it has already been received or suggest that the claimant is being untruthful. "
    "Keep the claimant's original language for questions even if the form, timestamps or labels use English. "
    "Independently identify actor, physical mechanism and intent to cause the damage itself. Mere authorship, "
    "accepting fault or a request for money establishes no impact, no accident and no intent to damage. "
    "For an identified actor with unknown mechanism, choose self_involvement_unclear and ask neutrally how "
    "the damage happened, what came into contact and in what circumstances, without presupposing a collision "
    "or intentional act. Acknowledge the claimant's reported involvement, then ask what they were doing and "
    "whether the damage was accidental or the result they intended. Do not repeat the prior general question. "
    "For an expressly intended loss quote the affirmative words denoting purpose separately in purpose_quote. "
    "Neither authorship, location nor a date supplies purpose. For a payment request without an incident set reported_event=false, plausible=true, "
    "peril_supported=false. Missing information is not a physically implausible event. Distinguish an ordinary "
    "first-person accident, a manoeuvre intended to avoid harm, damage by a third party, a denial of intent, "
    "and an insured expressly intending damage to their vehicle. A deliberate driving action alone is not "
    "intent to cause the resulting damage. Quote only claimant evidence for actor/intent and an independent "
    "phrase identifying the actual mechanism for collision; use empty strings when absent."
)


class NarrativeAssessment(IncidentEvidence):
    plausible: bool
    coherence: float = Field(ge=0, le=1, description="0 = incoherent/impossible, 1 = fully coherent.")
    anomalies: list[str] = Field(default_factory=list)
    reason: str = ""
    peril_supported: bool = Field(description="Whether the reported or observed facts materially support the provisional peril.")
    evidence_quote: str = Field(description="Verbatim supporting or conflicting words from the account; empty if absent.")
    question: str = Field(default="", description="One case-specific factual question in the claimant's language while clarification is possible.")
    answer_disposition: Literal["provided_facts", "more_detail_possible", "unknown_to_claimant"] = "more_detail_possible"
    reported_event: bool = True


def is_specific_question(question: str) -> bool:
    words = question.strip().casefold().rstrip("?.! ")
    generic = {"o que aconteceu", "o que realmente aconteceu", "o que aconteceu com o seu carro",
               "o que realmente aconteceu com o seu carro", "what happened", "what really happened",
               "what happened to your car", "what really happened to your car"}
    return bool(words) and words not in generic and not re.search(r"[^\W\d_]{2,}\d+[^\W\d_]{2,}", words)


class LiveNarrativeAssessment(NarrativeAssessment):
    reported_event: bool = Field(description="Whether the claimant or photograph actually describes a damaging occurrence, rather than only asking for money.")
    intent_status: IntentStatus = Field(description="Independently determine the insured's role and purpose from what was actually reported.")
    intent_quote: str = Field(description="Exact original words establishing the actor or purpose. Empty if not established.")
    mechanism_quote: str = Field(description="Verbatim physical mechanism or direct damage observation. An admission of responsibility is not a mechanism.")
    question: str = Field(min_length=8, description=(
        "A report-specific, neutral question in the claimant's language. If their latest reply names a new "
        "source of evidence, explicitly ask what that source showed, if available."
    ))

    @field_validator("question")
    @classmethod
    def require_concrete_question(cls, value: str) -> str:
        if not is_specific_question(value):
            raise ValueError("Ask a concrete question tied to the latest observation or source of evidence.")
        return value


async def assess_narrative(
    client: GeminiClient, fnol_text: str, *, peril: str = "other", latest_reply: str = "", event_sink: EventSink | None = None
) -> tuple[NarrativeAssessment, LLMCallMeta]:
    if getattr(client, "supports_offline_narrative", False):
        offline = getattr(client, "assess_offline_narrative", None)
        if callable(offline):
            return offline(fnol_text, peril, latest_reply=latest_reply), LLMCallMeta(model="offline")
    prompt = f"Provisional peril: {peril}\nLoss narrative:\n\"\"\"\n{fnol_text}\n\"\"\"\n\nIs the account plausible and is the proposed peril supported?"
    if latest_reply:
        prompt += (f"\nMost recent reply to the cause question:\n\"\"\"\n{latest_reply}\n\"\"\"\n"
                   "Advance ONLY the unresolved part of this latest reply. If a source has been identified, "
                   "address that source and ask for its result when available. Accept what the claimant has "
                   "already said they did or did not observe. Do not challenge the original story.")
    return await client.generate_structured(
        TaskKind.NARRATIVE, prompt, LiveNarrativeAssessment, system=_SYSTEM, event_sink=event_sink
    )


INCOHERENT = "The reported circumstances conflict. An adjuster must establish what happened before a payment can be proposed."
UNSUPPORTED = "The available account does not establish the proposed cause. An adjuster must verify the circumstances of the loss."
UNAVAILABLE = "The cause-of-loss assessment was unavailable. An adjuster must verify the cause before authorizing a payment."


def verify_cause(check: NarrativeAssessment, account: str, call_id: str | None, *, latest_reply: str = "") -> CauseVerification:
    quote = check.evidence_quote.strip()
    quote_source = latest_reply or account
    if " ".join(quote.casefold().split()) not in " ".join(quote_source.casefold().split()):
        quote = ""
    cause = CauseVerification(evidence_quote=quote, call_id=call_id,
                              answer_disposition=check.answer_disposition if latest_reply else "more_detail_possible")
    if not check.plausible:
        return cause.model_copy(update={"status": "incoherent", "reason": INCOHERENT, "question": check.question.strip()})
    if not check.peril_supported or not quote or (latest_reply and check.answer_disposition != "provided_facts"):
        return cause.model_copy(update={"status": "unsupported", "reason": UNSUPPORTED, "question": check.question.strip()})
    return cause.model_copy(update={"status": "supported", "reason": check.reason})


def payment_hold_from_trace(
    events: Iterable[dict[str, Any]], decisions: Iterable[dict[str, Any]] = (), *, evidence_refs: Iterable[str] = (),
) -> dict[str, Any] | None:
    """Replay cause-specific evidence, including records from before the cause gate existed.

    A fresh, completed assessment can replace a finding from a previous round.
    A degraded weather/history control cannot establish that the narrative check failed.
    """
    held = {"status": "incoherent", "reason": INCOHERENT} if "NARRATIVE_IMPLAUSIBLE" in evidence_refs else None
    timeline = [(str(d.get("ts") or ""), "decision", d) for d in decisions
                if (d.get("output") or {}).get("task") == "narrative"]
    timeline.extend((str(e.get("ts") or ""), e["type"], e.get("data") or {}) for e in events
                    if e.get("type") in {"claim.investigated", "claim.received", "claim.document_received"} or
                    (e.get("type") == "llm.failed" and (e.get("data") or {}).get("task") == "narrative"))
    statement = ""
    for _, kind, data in sorted(timeline, key=lambda row: row[0]):
        if kind == "claim.received":
            statement = str(data.get("fnol_text") or "")
            continue
        if kind == "claim.document_received":
            if reply := (data.get("fields") or {}).get("loss_cause"):
                statement = str(reply)
            continue
        if kind == "llm.failed":
            held = {"status": "unavailable", "reason": UNAVAILABLE}
            continue
        if kind == "decision":
            output, guard = data.get("output") or {}, data.get("guardrails") or {}
            verified = guard.get("cause_verification") or {}
            peril = output.get("accepted_peril") or output.get("provisional_peril")
            if output.get("plausible") is False or guard.get("narrative_implausible") is True:
                held = {"status": "incoherent", "reason": INCOHERENT}
            elif output.get("peril_supported") is False:
                held = {"status": "unsupported", "reason": UNSUPPORTED}
        else:
            verified = data.get("cause_verification") or {}
            peril = data.get("accepted_peril")
            if any(isinstance(s, dict) and s.get("code") == "NARRATIVE_IMPLAUSIBLE" for s in data.get("fraud_signals") or []):
                held = {"status": "incoherent", "reason": INCOHERENT}
        status = verified.get("status")
        if status in {"unsupported", "incoherent", "unavailable", "exclusion_review"}:
            held = verified
        elif status == "supported":
            if verified.get("intent_status") == "deliberate_self_damage":
                held = {**verified, "status": "exclusion_review", "reason": EXCLUSION_REVIEW}
            elif verified.get("intent_status") == "self_involvement_unclear":
                held = {**verified, "status": "unsupported", "reason": AUTHORSHIP}
            else:
                held = legacy_intent_hold(verified, peril, statement)
    return held
