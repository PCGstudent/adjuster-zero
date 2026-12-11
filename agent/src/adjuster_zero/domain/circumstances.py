"""Claimant involvement and physical mechanism are separate observations."""

from typing import Literal

from pydantic import BaseModel, Field

IntentStatus = Literal["not_indicated", "self_involvement_unclear", "accidental", "deliberate_self_damage",
                       "third_party", "protective_action"]


class IncidentEvidence(BaseModel):
    reported_event: bool | None = None
    intent_status: IntentStatus = "not_indicated"
    intent_quote: str = ""
    mechanism_quote: str = ""
    purpose_quote: str = Field(default="", description=(
        "For deliberate_self_damage only, quote the claimant's affirmative words showing that damage to "
        "their vehicle was their objective. Preserve negation, actor and context. Mere authorship, location, "
        "date, deliberate driving, hypothetical statements and another person's intentions do not qualify."
    ))
