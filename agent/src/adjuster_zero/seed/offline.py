"""Deterministic offline planner — lets `make demo` and the eval harness run the
real graph without a GEMINI_API_KEY (CI, local smoke). It derives plausible
extraction/classification from a scenario's text + ground-truth labels, mimicking
what the LLM would return. Production uses the real GeminiClient."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from ..domain.circumstances import IncidentEvidence, IntentStatus
from ..llm import GeminiClient, TaskKind
from ..llm.client import EventSink, LLMCallMeta
from ..planner.extract import assess_completeness
from ..planner.intent import legacy_authorship_only
from ..planner.narrative import NarrativeAssessment
from ..planner.schemas import (
    ClaimClassification,
    ClassAlt,
    ExtractedField,
    FnolExtraction,
    LetterDraft,
)
from .data import SCENARIOS, Scenario


def build_offline_outputs(s: Scenario) -> tuple[FnolExtraction, ClaimClassification]:
    gt = s.ground_truth
    peril = gt.get("peril", "other")
    severity = int(gt.get("severity", 2))

    if s.policy_number and s.loss_date:
        extraction = FnolExtraction(
            fields=[
                ExtractedField(name="policy_number", value=s.policy_number, confidence=0.99),
                ExtractedField(name="loss_date", value=s.loss_date, confidence=0.95),
                ExtractedField(name="loss_location", value="reported in FNOL", confidence=0.9),
                ExtractedField(name="peril", value=peril, confidence=0.96),
                ExtractedField(name="description", value=s.fnol_text[:60], confidence=0.92),
            ],
            missing_required=[],
            overall_completeness=1.0,
        )
        classification = ClaimClassification(
            line="auto", peril=peril, severity=severity, complexity="low",
            confidence=0.95, alternatives=[ClassAlt(label="collision", p=0.05)],
            injury_flag=gt.get("injury_flag", False),
        )
    else:
        extraction = FnolExtraction(
            fields=[ExtractedField(name="description", value=s.fnol_text[:60], confidence=0.6)],
            missing_required=["policy_number", "loss_date", "loss_location"],
            overall_completeness=0.45,
        )
        classification = ClaimClassification(
            line="auto", peril=peril, severity=severity, complexity="med", confidence=0.6,
        )
    return extraction, classification


# Closed-form rehearsal statements keep qualifiers and negation in scope. Free
# text outside these forms stays unresolved until the live model can assess it.
_INCIDENTS: tuple[tuple[IntentStatus, str, str], ...] = (
    ("accidental", "collision",
     r"(?:Foi um acidente[.!]\s*)?(?P<mechanism>Ao fazer marcha[- ]atrás,? bati (?:sem querer |com o para-choques )?"
     r"(?:num pilar(?: de betão)?|no muro da minha garagem))(?: e amolguei a porta)?[.!]?"
     r"(?:\s*Só o para-choques ficou danificado[.!]?)?(?:\s*Ninguém ficou ferido[.!]?)?"),
    ("accidental", "collision",
     r"(?:It was an accident[.!]\s*)?(?P<mechanism>(?:While reversing,? I hit the wall of my garage with the bumper"
     r"|I accidentally backed into a (?:concrete )?pillar))(?: and dented the door)?[.!]?"
     r"(?:\s*Only the bumper was damaged[.!]?)?"),
    ("deliberate_self_damage", "other",
     r"(?:Eu estava zangad[oa] e |Eu )?(?P<mechanism>parti (?:deliberadamente|de propósito) "
     r"o meu (?:próprio )?carro com um martelo)[.!]?(?:\s*Queria mesmo danificá-lo[.!]?)?"),
    ("deliberate_self_damage", "other",
     r"I (?:was angry and )?(?P<mechanism>deliberately smashed my (?:own )?car with a hammer)[.!]?"
     r"(?:\s*I meant to damage it[.!]?)?"),
    ("third_party", "glass",
     r"(?:Enganei-me[.!]\s*)?Na gravação vejo (?P<mechanism>um desconhecido partir de propósito "
     r"apenas o para-brisas do meu carro estacionado)[.!]?(?:\s*Eu não lhe pedi que o fizesse[.!]?)?"),
    ("third_party", "glass",
     r"(?:I was mistaken[.!]\s*)?My recording shows (?P<mechanism>a stranger deliberately smashing "
     r"only the windshield of my parked car)[.!]?(?:\s*I never asked them to do it[.!]?)?"),
)


def _rehearsed_incident(statement: str) -> tuple[str, IncidentEvidence]:
    statement = statement.strip()
    if legacy_authorship_only(statement):
        return "other", IncidentEvidence(intent_status="self_involvement_unclear", intent_quote=statement)
    for status, peril, pattern in _INCIDENTS:
        if match := re.fullmatch(pattern, statement, re.I):
            mechanism = match["mechanism"]
            return peril, IncidentEvidence(reported_event=True, intent_status=status, intent_quote=statement,
                                          purpose_quote=mechanism if status == "deliberate_self_damage" else "",
                                          mechanism_quote=mechanism)
    return "other", IncidentEvidence()


def _text_outputs(text: str) -> tuple[FnolExtraction, ClaimClassification]:
    """Local rehearsal parser. Extract only recognizable phrases present in the report."""
    facts: dict[str, str] = {"description": text[:240]}
    policy = re.search(r"\bPOL-\d+\b", text, re.I)
    if policy:
        facts["policy_number"] = policy[0].upper()
    date = re.search(r"\b(?:\d{4}-\d{2}-\d{2}|[A-Za-z]+ \d{1,2},? \d{4})\b", text)
    if date:
        for fmt in ("%Y-%m-%d", "%B %d %Y", "%b %d %Y"):
            try:
                facts["loss_date"] = datetime.strptime(date[0].replace(",", ""), fmt).date().isoformat()
                break
            except ValueError:
                continue
    locations = re.finditer(
        r"\b(?:[Ll]oss location:\s*|(?:on|at|near|in) )"
        r"((?:[A-Z]-\d+ near )?[A-Z][a-z]+(?:[ ,]+[A-Z][a-z]+)*)\b", text)
    for location in locations:
        if location[1].split()[0] not in {"January", "February", "March", "April", "May", "June", "July",
                                          "August", "September", "October", "November", "December"}:
            facts["loss_location"] = location[1].strip()
            break
    lower = text.lower()
    peril = next((name for name, pattern in (
        ("theft", r"\b(stolen|theft|burglary)\b"),
        ("hail", r"\bhail\b"),
        ("collision", r"\b(collision|rear-ended|reversed into|collided)\b"),
        ("glass", r"\b(windshield|windscreen|glass|p[aá]ra[- ]?brisas)\b"),
    ) if re.search(pattern, lower)), "other")
    rehearsed_peril, incident = _rehearsed_incident(text)
    if incident.intent_status != "not_indicated":
        peril = rehearsed_peril
    positives = re.sub(r"\b(no(?:body)?|no one|none)\s+(?:was\s+)?(?:injur(?:ed|ies|y)|hurt)\b", "", lower)
    injury = bool(re.search(r"\b(?:injured|injuries|hurt|deep cut|hospital|ambulance)\b", positives))
    attorney = bool(re.search(r"\b(?:my|our|an?) (?:attorney|lawyer|solicitor)\b", lower))
    completeness, missing = assess_completeness(facts)
    extraction = FnolExtraction(
        fields=[ExtractedField(name=name, value=value, confidence=0.95) for name, value in facts.items()],
        missing_required=missing, overall_completeness=completeness,
    )
    classification = ClaimClassification(
        line="auto", peril=peril, severity=4 if injury else 1 if peril == "glass" else 2,
        complexity="high" if injury else "low", confidence=0.95 if peril != "other" else 0.6,
        injury_flag=injury, attorney_flag=attorney,
        **incident.model_dump(),
    )
    return extraction, classification


_POLICY_REF = re.compile(r"\bPOL-\d+\b", re.I)
_WRITTEN_DATE = re.compile(
    r"\b(?:\d{4}-\d{2}-\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
    r"Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) \d{1,2},? \d{4})\b", re.I)


def _report_shape(notice: str) -> str:
    """Dates and policy references are checked separately against the policy register."""
    shape = _POLICY_REF.sub("POL", _WRITTEN_DATE.sub("DATE", notice))
    shape = re.sub(r"\b(?:my )?policy(?: number)?(?: is)?\s+POL\b", "Policy POL", shape, flags=re.I)
    return " ".join(shape.casefold().split())


_SEEDED_NOTICES = {_report_shape(s.fnol_text): _text_outputs(s.fnol_text)[1].peril for s in SCENARIOS}
_GLASS_DESCRIPTION = re.compile(
    r"(?:on DATE,? )?(?P<evidence>(?:a (?:stone|rock) (?:cracked|chipped|hit) (?:my|the) (?:windshield|windscreen)"
    r"|a crack crosses the windshield))"
    r"[.!]?\s*(?:only the (?:windshield|windscreen|glass) (?:was damaged|is damaged|needs repair)[.!]?\s*)?"
    r"(?:nobody was hurt[.!]?\s*)?(?:(?:my policy is |policy )?POL[.!]?)?", re.I)
_GLASS_REPLY = re.compile(
    r"(?:i (?:saw|watched) (?:a (?:stone|rock) (?:hit|strike|crack) (?:my|the) (?:windscreen|windshield))"
    r"|(?:vi )?uma pedra (?:rachou|rachar|atingiu|atingir|bateu|bater) (?:n?o |no meu |o meu )(?:p[aá]ra[- ]?brisas))"
    r"[.!]?", re.I)


class OfflineGeminiClient(GeminiClient):
    supports_offline_narrative = True

    def __init__(self, scenario: Scenario | None = None, *, fnol_text: str = "") -> None:
        super().__init__(api_key="offline")
        self._notice = scenario.fnol_text if scenario else fnol_text
        self._fixture = scenario
        self._extraction, self._classification = (
            build_offline_outputs(scenario) if scenario else _text_outputs(fnol_text)
        )

    def classify_offline_reply(self, reply: str) -> ClaimClassification:
        return _text_outputs(reply)[1]

    def assess_offline_narrative(self, fnol_text: str, peril: str, *, latest_reply: str = "") -> NarrativeAssessment:
        """Only attest to a rehearsed report or a complete recognised incident statement."""
        statement = (latest_reply or fnol_text).strip()
        rehearsed_peril, incident = _rehearsed_incident(statement)
        if incident.intent_status == "self_involvement_unclear":
            pt = bool(re.search(r"\b(eu|carro|culpa|parti|danifiquei)\b", statement, re.I))
            return NarrativeAssessment(**incident.model_dump(exclude_none=True), plausible=True, coherence=1.0, peril_supported=False,
                evidence_quote=incident.intent_quote, reason="The claimant's role is stated, but the mechanism is missing.",
                question=("Podes descrever como ocorreram os danos e o que estavas a fazer nesse momento?" if pt else
                          "How did the damage occur, and what were you doing at the time?"))
        if incident.mechanism_quote and peril == rehearsed_peril:
            return NarrativeAssessment(**incident.model_dump(exclude_none=True), plausible=True, coherence=1.0, peril_supported=True,
                evidence_quote=incident.mechanism_quote, answer_disposition="provided_facts",
                reason="The rehearsal statement explicitly describes the actor and physical circumstances.")
        shape = _report_shape(statement)
        seeded = _SEEDED_NOTICES.get(shape) == peril or bool(
            self._fixture and self._fixture.fnol_text == statement and self._classification.peril == peril)
        quote = ""
        if seeded and peril != "other":
            quote = statement.partition(".")[0].strip()
        elif peril == "glass" and _GLASS_REPLY.fullmatch(statement):
            quote = statement.rstrip(".!")
        elif peril == "glass":
            intake, _ = _text_outputs(statement)
            location = next((f.value for f in intake.fields if f.name == "loss_location"), None)
            if location:
                # Only remove a parsed place at the end of a sentence. Preserve every causal clause.
                shape = re.sub(r" (?:on|at|in|near) " + re.escape(str(location).casefold()) + r"(?=[.!]|$)", "", shape)
            if match := _GLASS_DESCRIPTION.fullmatch(shape):
                original = re.search(r"\s+".join(map(re.escape, match["evidence"].split())), statement, re.I)
                quote = original[0] if original else ""
        if quote:
            return NarrativeAssessment(plausible=True, coherence=1.0, peril_supported=True,
                evidence_quote=quote, answer_disposition="provided_facts",
                reason="The offline rehearsal recognises this reported incident.")
        pt = bool(re.search(r"\b(?:meu|minha|carro|estava|não|danos|choveram|pedra)\b", fnol_text, re.I))
        question = ("O que observaste que possa explicar os danos no veículo?" if pt else
                    "What did you observe that could explain the damage to the vehicle?")
        if latest_reply:
            question = ("Há uma testemunha, fotografia ou gravação que mostre como ocorreu o dano?" if pt else
                        "Is there a witness, photograph or recording that shows how the damage happened?")
        unknown = re.search(r"\b(?:não sei|desconheço|não tenho como|não consigo confirmar|i (?:don't|do not) know|"
                            r"i (?:can't|cannot) confirm)\b", latest_reply, re.I)
        checking = re.search(r"\b(?:vou|posso procurar|ainda estou|will check|can check|still checking)\b",
                             latest_reply, re.I)
        return NarrativeAssessment(plausible=True, coherence=0.5, peril_supported=False, evidence_quote="",
            reported_event=not bool(re.fullmatch(r"(?:quero dinheiro para um carro novo|i want money for a new car)"
                                                  r"(?:\s+POL-\d+)?[.!]?", statement, re.I)),
            answer_disposition="unknown_to_claimant" if unknown and not checking else "more_detail_possible",
            question=question, reason="The offline rehearsal cannot substantiate the selected cause from this report.")

    async def generate_structured(
        self,
        task: TaskKind,
        prompt: str,
        schema: type[Any],
        *,
        system: str | None = None,
        temperature: float = 0.0,
        images: list[tuple[bytes, str]] | None = None,
        event_sink: EventSink | None = None,
    ) -> tuple[Any, LLMCallMeta]:
        meta = LLMCallMeta(model="offline")
        if task == TaskKind.EXTRACT:
            return self._extraction, meta
        if task == TaskKind.NARRATIVE:
            return self.assess_offline_narrative(self._notice, self._classification.peril), meta
        if task == TaskKind.LETTER:
            letter = LetterDraft(
                subject="Regarding your claim",
                body=(
                    "Dear claimant, we have reviewed your claim. Based on the policy "
                    "facts on file, we are writing to inform you of our determination. "
                    "Please see the claim record for details and your options."
                ),
            )
            return letter, meta
        return self._classification, meta
