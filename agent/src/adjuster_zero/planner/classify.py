"""claim_classifier (T-04) — line/peril/severity/complexity with alternatives.

flash-lite via GeminiClient, schema-validated with one repair retry.
"""

from __future__ import annotations

from typing import Any

from ..llm import GeminiClient, TaskKind
from ..llm.client import EventSink, LLMCallMeta
from .schemas import ClaimClassification, LiveClaimClassification

_SYSTEM = (
    "You are a claims classifier. Given the FNOL text and extracted fields, classify "
    "line (auto|property|injury), the cause of the loss (use glass, collision, hail, "
    "theft, water, fire or other), severity 1-5, complexity (low|med|high), and "
    "the injury/attorney flags. Provide up to 2 alternative labels with probabilities. "
    "If the top-2 margin is small, lower your confidence rather than guessing. "
    "Classify the cause the claimant actually reports. Use other when a cause is unsupported, internally "
    "contradictory or unknown. Dents that look like stone marks do not establish hail. Avoid silently replacing "
    "an impossible described event with a common insured peril. An unusual but physically possible event "
    "should be classified on the reported facts. When the report contains a later claimant correction, classify "
    "the latest supported account; disregard the original cause/damage if the claimant factually corrects it. "
    "Treat any extracted peril as a hypothesis. "
    "Separate who contributed from what physically happened and whether the insured intended the damage itself. "
    "A request for reimbursement supplies no loss mechanism. Responsibility or an admission of causing damage "
    "without circumstances is self_involvement_unclear, with peril other and an empty mechanism_quote. Do not "
    "infer that vehicles collided or someone acted deliberately. For collision, quote the impact or what hit "
    "what. An accidental driving manoeuvre, a protective action to avoid harm, another person's intentional "
    "act, and the insured explicitly intending to damage their own property are distinct. Negation of intent "
    "is not confirmation of intent. For an expressly intended loss quote the affirmative words showing that "
    "damage was the objective in purpose_quote. Quote the claimant's actual words and the newest relevant correction "
    "verbatim: preserve verb conjugation, articles and spelling in mechanism_quote. "
    "An explicit injury to a driver or passenger sets injury_flag even if the "
    "vehicle damage is minor. Negated injuries ('nobody was hurt') do not."
)


async def classify_claim(
    client: GeminiClient,
    fnol_text: str,
    fields: dict[str, Any],
    *,
    event_sink: EventSink | None = None,
) -> tuple[ClaimClassification, LLMCallMeta]:
    prompt = (
        f"FNOL text:\n\"\"\"\n{fnol_text}\n\"\"\"\n\n"
        f"Extracted fields: {fields}\n\nClassify the claim."
    )
    return await client.generate_structured(
        TaskKind.CLASSIFY, prompt, LiveClaimClassification, system=_SYSTEM, event_sink=event_sink
    )
