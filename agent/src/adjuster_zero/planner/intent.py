"""Ground the independent assessments of involvement, mechanism and intention."""

from __future__ import annotations

import re
import unicodedata
from typing import Any

from ..domain.aggregate import CauseVerification, Classification
from ..domain.circumstances import IncidentEvidence

AUTHORSHIP = "The claimant described their involvement. The physical circumstances of the damage still need clarification."
MECHANISM = "The account does not yet establish a physical impact or how the reported damage occurred."
EXCLUSION_REVIEW = "A coverage specialist must review the insured's stated purpose and the applicable policy wording before deciding coverage."
_QUESTIONS = {
    "pt": ("Referiu que foi quem danificou o carro. O que estava a fazer nesse momento "
           "e o dano foi acidental ou era o resultado que pretendia?"),
    "en": ("You mentioned that you caused the damage. What were you doing at the time, "
           "and was the damage accidental or the result you intended?"),
}


def _fold(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if not unicodedata.combining(c))


def _words(text: str) -> str:
    return " ".join(text.casefold().split())


def supported_quote(value: str, source: str) -> str:
    value = value.strip()
    return value if value and _words(value) in _words(source) else ""


def _language(text: str) -> str | None:
    words = _fold(text)
    if re.search(r"\b(?:carro|veiculo|disse|danifiquei|proprio|propria|danos|parti|fui|apolice|estava)\b", words):
        return "pt"
    if re.search(r"\b(?:i|my|car|vehicle|damage|you|yourself)\b", words):
        return "en"
    return None


def authorship_question(question: str, statement: str, origin: str) -> tuple[str, str]:
    """Keep the original language and acknowledge the answer before asking about mechanism and intent."""
    lang = _language(statement)
    if not lang:
        return question, origin
    words = _fold(question)
    if lang == "pt":
        acknowledges = r"\b(?:referiu|indicou|disse|mencionou|disseste|mencionaste|contou|sua participacao)\b"
        purpose = r"\b(?:intencao|pretendia|pretendias|acidental|intencional|proposito|involuntari\w*)\b"
    else:
        acknowledges = r"\b(?:mentioned|said|explained|described|your involvement|told us)\b"
        purpose = r"\b(?:accidental\w*|inten\w*|purpose|meant|unintended)\b"
    if re.search(acknowledges, words) and re.search(purpose, words) and not re.search(r"[^\W\d_]\d[^\W\d_]", words):
        return question, origin
    return _QUESTIONS[lang], "authorship_rule"


def legacy_authorship_only(text: str) -> bool:
    """Recognize a *whole* bare admission in an older, unqualified supporting quote.

    The anchored forms intentionally exclude actions, circumstances, negations,
    objects hit, third parties and statements of purpose. New runs independently
    evaluate the semantics of the full account in two model tasks.
    """
    clauses = [c.strip() for c in re.split(r"[.;!?\n]+", _fold(text)) if c.strip()]
    # A date, address or policy reference supplied after a bare admission is
    # not a physical mechanism. Avoid stripping clauses describing an incident.
    administrative = re.compile(r"(?:foi |aconteceu |it (?:was|happened) )?(?:(?:em|no|na|in|at|on) \w+"
                                r"(?:[ ,/-]+(?:\d+|de|em|dia|december|dezembro))*|(?:apolice|policy) [\w-]+)$")
    substantive = [c for c in clauses if not administrative.fullmatch(c)]
    words = " ".join(re.sub(r"[^a-z0-9 ]", " ", " ".join(substantive)).split())
    vehicle = r"(?:(?:o|a|meu|minha|propri[oa])\s+)*(?:carro|veiculo|viatura|automovel)(?:\s+(?:todo|toda|inteiro|inteira))?"
    pt = (r"(?:(?:fui eu (?:que|quem)|eu)\s+)?(?:(?:propri[oa]|mesm[oa])\s+)?"
          r"(?:parti|estraguei|danifiquei|destrui|amolguei|avariei)\s+" + vehicle + r"(?:\s+(?:eu )?(?:mesm[oa]|propri[oa]))?")
    en = (r"i (?:myself )?(?:(?:damaged|broke|wrecked|destroyed|dented) (?:the |my |own |entire |whole )*"
          r"(?:car|vehicle)|caused (?:all )?the damage)(?: myself)?")
    return bool(re.fullmatch(pt, words) or re.fullmatch(en, words) or
                words in {"fui eu", "foi culpa minha", "a culpa foi minha", "it was my fault", "i was responsible for the damage"})


# Two independent model assessments establish the semantics. On the financial
# boundary, do not accept quotations that demonstrate only who, when or where.
# For Portuguese/English, also check the scope of the cited affirmative purpose
# in the original statement so that removing a negation cannot create evidence.
_PURPOSE = re.compile(
    r"\b(?:de proposito|deliberadamente|propositadamente|intencionalmente|on purpose|deliberately|intentionally|"
    r"purpose(?:fully|ly)|(?:tive a intencao de|(?:queria|quis|pretendia|decidi|para)(?: mesmo)?) "
    r"(?:lhe )?(?:danific|destru|parti|estrag|amolg)\w*|(?:meant|intended|wanted|set out|decided) to "
    r"(?:damage|break|wreck|destroy|smash|dent|vandalize)\w*|(?:goal|purpose|aim) was to (?:damage|destroy|smash))\b"
)
_NONASSERTION = re.compile(
    r"\b(?:nao|nunca|jamais|sem querer|sem intencao|se (?:eu|tivesse|fosse|quisesse)|teria|"
    r"not|never|without|if|whether|would|might|didn.t|wasn.t|wouldn.t|avoid\w*|protect\w*|prevent\w*|"
    r"evitar|impedir|salvar|desconhecid[oa]|um terceiro|outra pessoa|stranger|someone else|another driver)\b"
)
_SELF_DESTRUCTION = re.compile(
    r"\b(?:(?:parti|danifiquei|destrui|estraguei|amolguei)\b.{0,65}?\b(?:meu|minha) (?:propri[oa] )?(?:carro|veiculo|viatura|automovel)|"
    r"tive a intencao de (?:danificar|destruir|partir) o meu (?:proprio )?carro e (?:bati|parti|esmaguei)\w*|"
    r"i (?:was (?:angry|upset) and )?(?:(?:myself|personally|deliberately|intentionally|purposely|purposefully|then|also|actually) )*"
    r"(?:smashed|damaged|wrecked|destroyed|broke|dented)\b.{0,35}?\bmy (?:own )?(?:car|vehicle))\b"
)
_OWN_VEHICLE = re.compile(r"\b(?:(?:meu|minha) (?:propri[oa] )?(?:carro|veiculo|viatura|automovel)|my (?:own )?(?:car|vehicle))\b")
_DAMAGE_VERB = re.compile(r"\b(?:parti|danifi\w*|destru\w*|estrag\w*|amolg\w*|bati|smash\w*|damag\w*|wreck\w*|destroy\w*|broke|dent\w*)\b")
_PERSONAL_PURPOSE = re.compile(r"\b(?:i (?:meant|intended|wanted|decided|set out) to|quis|queria|pretendia|tive a intencao|decidi)\b")


def _clauses(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"[.!?;:\n]+", _fold(text)) if s.strip()]


def _purpose_in_context(quote: str, statement: str) -> bool:
    for cited in _clauses(quote):
        if not _PURPOSE.search(cited):
            continue
        contexts = [s for s in _clauses(statement) if cited in s]
        if contexts and all(not _NONASSERTION.search(s) for s in contexts):
            return True
    return False


def _affirmative(evidence: IncidentEvidence, source: str) -> str:
    for quote in (evidence.purpose_quote, evidence.intent_quote, evidence.mechanism_quote):
        if supported_quote(quote, source) and _purpose_in_context(quote, source):
            return quote
    # For languages without a local grammar, require the models' separately
    # elicited, verbatim purpose evidence. An undifferentiated actor quote
    # can never substitute for it.
    if not _language(source):
        return supported_quote(evidence.purpose_quote, source)
    return ""


def _current_actor_quote(evidence: IncidentEvidence, source: str) -> str:
    """Look in this model's own current evidence, even when its actor quote cites an earlier turn."""
    for field in ("intent_quote", "mechanism_quote", "purpose_quote"):
        quote = supported_quote(getattr(evidence, field), source)
        if not quote or len(quote.split()) < 2:
            continue
        for cited in _clauses(quote):
            contexts = [s for s in _clauses(source) if cited in s]
            if not contexts or any(_NONASSERTION.search(s) for s in contexts):
                continue
            if field == "intent_quote":
                return quote
            # A mechanism or purpose can also literally identify the insured's
            # act on their own vehicle. Do not recover authorship from a date,
            # an adverb, an intention without an object, or the other model.
            if (_OWN_VEHICLE.search(cited) and _DAMAGE_VERB.search(cited) and
                    all(_SELF_DESTRUCTION.search(s) or (_PURPOSE.search(s) and
                        _PERSONAL_PURPOSE.search(s)) for s in contexts)):
                return quote
    return ""


def reconcile_intent(
    cause: CauseVerification, classifier: Classification, reviewer: IncidentEvidence, *,
    source: str, reported_event: bool, question: str, live: bool, reviewer_model: str,
) -> CauseVerification:
    """A positive financial path cannot depend on a single model's inferred collision or intention."""
    first, second = classifier.intent_status, reviewer.intent_status
    first_intent = supported_quote(classifier.intent_quote, source)
    intent = supported_quote(reviewer.intent_quote, source)
    first_mechanism = supported_quote(classifier.mechanism_quote, source)
    mechanism = supported_quote(reviewer.mechanism_quote, source)
    if not first_mechanism and supported_quote(mechanism, first_intent):
        first_mechanism = mechanism
    if not mechanism and supported_quote(first_mechanism, intent):
        mechanism = first_mechanism
    origin = "narrative_model" if live else "offline"
    accepted = cause.model_copy(update={"classification_call_id": classifier.call_id, "classification_model": classifier.model,
        "reviewer_model": reviewer_model, "reported_event": reported_event and classifier.reported_event is not False,
        "question_source": origin if cause.question else "", "intent_quote": intent, "mechanism_quote": mechanism,
        "intent_status": second if intent else "not_indicated"})
    bare = legacy_authorship_only(source)
    if bare or {first, second} & {"deliberate_self_damage", "self_involvement_unclear"}:
        if not bare and first == second == "deliberate_self_damage":
            actor = _current_actor_quote(reviewer, source)
            purpose = _affirmative(reviewer, source)
            if actor and purpose and _current_actor_quote(classifier, source) and _affirmative(classifier, source):
                if live and (not classifier.model or classifier.model == reviewer_model):
                    return accepted.model_copy(update={"status": "unavailable", "reason": (
                        "A second independent assessment was unavailable. An adjuster must review the circumstances."),
                        "intent_status": "self_involvement_unclear", "question": "", "question_source": ""})
                return accepted.model_copy(update={"status": "exclusion_review", "reason": EXCLUSION_REVIEW,
                    "intent_status": "deliberate_self_damage", "intent_quote": actor,
                    "purpose_quote": purpose, "question": "", "question_source": ""})
        next_question, question_source = authorship_question(question, source, origin)
        return accepted.model_copy(update={"status": "unsupported", "intent_status": "self_involvement_unclear",
            "intent_quote": intent or first_intent or (source.strip() if bare else ""), "mechanism_quote": "",
            "reason": AUTHORSHIP, "question": next_question, "question_source": question_source,
            "answer_disposition": "more_detail_possible" if bare else cause.answer_disposition})
    if not accepted.reported_event:
        return accepted.model_copy(update={"status": "unsupported", "reason": MECHANISM, "question": question})
    if cause.status != "supported":
        return accepted
    if classifier.peril == "collision" and (live or first != "not_indicated" or second != "not_indicated"):
        if not (first_mechanism and mechanism) or legacy_authorship_only(first_mechanism) or legacy_authorship_only(mechanism):
            return accepted.model_copy(update={"status": "unsupported", "reason": MECHANISM,
                                               "mechanism_quote": "", "question": question})
    return accepted


def legacy_intent_hold(verification: dict[str, Any], peril: str | None, statement: str) -> dict[str, Any] | None:
    if "intent_status" in verification or verification.get("status") != "supported":
        return None
    # Older models had no intent field. Only a clear first-person statement
    # naming the insured's vehicle and their purpose can impose this hold.
    for words in _clauses(statement):
        if _SELF_DESTRUCTION.search(words) and _PURPOSE.search(words) and not _NONASSERTION.search(words):
            return {"status": "exclusion_review", "intent_status": "deliberate_self_damage", "reason": EXCLUSION_REVIEW,
                    "evidence_quote": statement, "intent_quote": statement, "purpose_quote": statement, "mechanism_quote": ""}
    quote = str(verification.get("evidence_quote") or "")
    if (peril in {None, "other", "collision"} and legacy_authorship_only(quote)
            and (not statement or legacy_authorship_only(statement))):
        return {"status": "unsupported", "intent_status": "self_involvement_unclear", "reason": AUTHORSHIP,
                "evidence_quote": quote, "intent_quote": quote, "mechanism_quote": ""}
    return None
