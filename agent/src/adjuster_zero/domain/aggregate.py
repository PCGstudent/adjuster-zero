"""The Claim Aggregate — the agent's working memory.

Deliberately curated and capped (no chat-history sludge): this object, not a
transcript, is what gets serialized into planner prompts and into LangGraph
state. It is a projection of claim_events.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, Field

from .circumstances import IncidentEvidence
from .states import ClaimState, Workflow


class PolicyStatus(StrEnum):
    ACTIVE = "active"
    LAPSED = "lapsed"
    CANCELLED = "cancelled"
    UNKNOWN = "unknown"


class Extraction(BaseModel):
    fields: dict[str, Any] = Field(default_factory=dict)
    field_confidence: dict[str, float] = Field(default_factory=dict)
    missing_required: list[str] = Field(default_factory=list)
    completeness: float = 0.0


class ClassAlternative(BaseModel):
    label: str
    p: float


class Classification(IncidentEvidence):
    line: str | None = None
    peril: str | None = None
    severity: int | None = None  # 1..5
    complexity: str | None = None  # low | med | high
    injury_flag: bool = False
    attorney_flag: bool = False
    confidence: float = 0.0
    alternatives: list[ClassAlternative] = Field(default_factory=list)
    call_id: str | None = None
    model: str | None = None


class Coverage(BaseModel):
    covered: bool | None = None
    confidence: float = 0.0
    applicable_coverage: str | None = None
    exclusions_triggered: list[str] = Field(default_factory=list)
    citations: list[str] = Field(default_factory=list)
    rationale: str | None = None


class CauseVerification(IncidentEvidence):
    status: Literal["not_assessed", "supported", "unsupported", "incoherent", "unavailable", "exclusion_review"] = "not_assessed"
    reason: str = ""
    evidence_quote: str = ""
    call_id: str | None = None
    question: str = ""
    question_source: str = ""
    answer_disposition: Literal["provided_facts", "more_detail_possible", "unknown_to_claimant"] = "more_detail_possible"
    classification_call_id: str | None = None
    classification_model: str | None = None
    reviewer_model: str | None = None
    policy_citations: list[str] = Field(default_factory=list)
    policy_retrieval_tool_call_id: int | None = None

    @property
    def payment_held(self) -> bool:
        return (self.status in {"unsupported", "incoherent", "unavailable", "exclusion_review"}
                or self.intent_status in {"self_involvement_unclear", "deliberate_self_damage"})


class PayoutCalculation(BaseModel):
    """G-DEDUCTIBLE: apply the deductible to the repair, then cap at the policy limit."""

    gross_estimate: float
    coverage_code: str
    policy_deductible: float
    applied_deductible: float
    coverage_limit: float
    endorsement: str | None
    net_payable: float

    @classmethod
    def calculate(cls, gross: float, peril: str, code: str, deductible: float,
                  limit: float, endorsements: list[str]) -> PayoutCalculation:
        def money(value: float) -> Decimal:
            return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

        waiver = peril == "glass" and code == "AUTO-COMP" and "GLASS-ZERO-DED" in endorsements
        estimate, policy_deductible, ceiling = money(gross), money(deductible), money(limit)
        applied = Decimal(0) if waiver else policy_deductible
        net = min(ceiling, max(Decimal(0), estimate - applied))
        return cls(gross_estimate=float(estimate), coverage_code=code,
                   policy_deductible=float(policy_deductible), applied_deductible=float(applied),
                   coverage_limit=float(ceiling), endorsement="GLASS-ZERO-DED" if waiver else None,
                   net_payable=float(net))


class Financials(BaseModel):
    amount_est: float | None = None
    payout_calculation: PayoutCalculation | None = None
    reserve: float = 0.0
    paid: float = 0.0


class ClaimAggregate(BaseModel):
    """Canonical claim working object. Serializable into graph state."""

    id: str
    state: ClaimState = ClaimState.RECEIVED
    workflow: Workflow | None = None
    rule_id: str | None = None
    config_version: int | None = None

    # raw FNOL
    fnol_text: str = ""
    # A damage photo describes the observed scene. Its claimant's statement,
    # including a deliberately empty one, is kept separately from that description.
    photo_note: str | None = None
    # Explicit form/document facts are authoritative even if the free text is ambiguous.
    intake_fields: dict[str, str] = Field(default_factory=dict)
    document_ids: list[str] = Field(default_factory=list)
    claimant_id: str | None = None
    policy_number: str | None = None
    policy_id: str | None = None
    policy_status: PolicyStatus = PolicyStatus.UNKNOWN
    policy_active_at_loss: bool | None = None

    # These channels survive a human interrupt. Parallel specialists write to
    # different channels, then the manager reads their two completed reports.
    team_mode: bool = False
    team_coverage: dict[str, Any] = Field(default_factory=dict)
    team_investigation: dict[str, Any] = Field(default_factory=dict)
    team_manager: dict[str, Any] = Field(default_factory=dict)
    team_exposure_reply: str | None = None

    # planner outputs
    extraction: Extraction = Field(default_factory=Extraction)
    classification: Classification = Field(default_factory=Classification)

    # investigation outputs
    coverage: Coverage = Field(default_factory=Coverage)
    cause_verification: CauseVerification = Field(default_factory=CauseVerification)
    cause_replies: list[str] = Field(default_factory=list)
    fraud_score: float = 0.0
    fraud_signals: list[dict[str, Any]] = Field(default_factory=list)
    duplicate_hard_match: bool = False  # exact duplicate → R-00 (semantic does NOT)
    degraded: bool = False  # a fraud control is down → cap routing at W2

    financials: Financials = Field(default_factory=Financials)
    open_questions: list[str] = Field(default_factory=list)

    # bounded-autonomy counters (thesis 6)
    token_budget_used: int = 0
    replan_count: int = 0

    # terminal/escalation bookkeeping
    reason_code: str | None = None

    # run context (propagated into events for end-to-end tracing)
    trace_id: str | None = None

    @property
    def claimant_statement(self) -> str:
        return self.fnol_text if self.photo_note is None else self.photo_note

    @property
    def current_account(self) -> str:
        if not self.cause_replies:
            return self.fnol_text
        clarifications = "\n".join(f"Claimant clarification {n}: {reply}"
                                  for n, reply in enumerate(self.cause_replies, 1))
        return f"Original report:\n{self.fnol_text}\n{clarifications}"

    @property
    def confidence(self) -> float:
        """Composite confidence surfaced on the queue: min of the determinative
        signals we have (extraction completeness proxy, classification, coverage)."""
        sigs = [self.classification.confidence]
        if self.coverage.covered is not None:
            sigs.append(self.coverage.confidence)
        return round(min(sigs), 2) if sigs else 0.0
