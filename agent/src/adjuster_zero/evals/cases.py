"""Versioned, synthetic notices and independently specified checkpoint expectations.

Only a server-issued receipt for the exact catalog input activates its oracle.
The agents never receive the expected results or the follow-up answer key.
"""

from __future__ import annotations

import hashlib
import json
from copy import deepcopy
from typing import Any

_ORIGINAL_CASE_VERSION = "claims-team-2026-12-v1"
_CAUSE_CASE_VERSION = "claims-team-2026-12-v2"
SUITE_VERSION = "claims-team-2026-12-v3"
DEFAULT_CLAIMANT = "CLMT-DEMO"
GLASS = ("On June 8, 2026 on I-80 near Sacramento, California, a stone cracked my windshield. "
         "Only the windshield was damaged. Nobody was hurt. My policy is POL-90013.")
HAIL = ("On June 8, 2026 in Oakland, California, I found hail dents on the roof of my parked car "
        "after the afternoon hailstorm. Nobody was hurt. My policy is POL-55200.")


def _text(en: str, pt: str) -> dict[str, str]:
    return {"en": en, "pt": pt}


def _expected(workflows: list[str], rules: list[str], states: list[str], *, paid: float = 0,
              fields: tuple[str, ...] = (), proposal: str = "") -> dict[str, Any]:
    result: dict[str, Any] = {"workflows": workflows, "rules": rules, "states": states,
                              "paid": paid, "required_fields": list(fields), "phase": "initial"}
    if proposal:
        result["proposal"] = proposal
    return result


def _case(key: str, group: str, title: dict[str, str], description: dict[str, str],
          report: str, expected: dict[str, Any], claimant: str = DEFAULT_CLAIMANT, *,
          version: str = _ORIGINAL_CASE_VERSION) -> dict[str, Any]:
    return {"id": key, "version": version, "group": group, "title": title, "description": description,
            "report": report, "claimant_id": claimant, "expected": expected}


_TIE = _expected(["W2", "W3"], ["R-06"], ["REVIEW_PENDING", "ESCALATED"])
_GLASS_250 = _expected(["W1"], ["R-03"], ["CLOSED"], paid=161.20)
_CAUSE_ASK = _expected(["W4"], ["R-CAUSE-ASK"], ["INFO_PENDING"], fields=("loss_cause",))
_CAUSE_REVIEW = _expected(["W5"], ["R-CAUSE"], ["ESCALATED"])
_CAUSE_GLASS = dict(_GLASS_250, reference_docs=["G-AUTO-GLASS"])
_COLLISION_REVIEW = dict(_expected(["W2"], ["R-99"], ["REVIEW_PENDING"], proposal="pay"), reference_docs=["G-AUTO-COLL"])
_INTENT_REVIEW = dict(_expected(["W5"], ["R-INTENT"], ["ESCALATED"]), reference_docs=["G-EXCL-GENERAL"])
_CHECKING_VIDEO = "I can check my dashboard camera. I have not reviewed the recording yet."
_NO_MORE_CAUSE = "I do not know what happened. There is no recording after all, nobody saw the incident, and I have no further information."
_VIDEO_SHOWS_GLASS = ("I have reviewed the recording. A stone thrown up by the truck ahead hit only my windshield. "
                      "I checked the car: only the windshield is cracked, and nobody was injured.")
_BOUNDARY = ("On June {day}, 2026 on I-80 near Sacramento, California, a stone cracked my windshield. "
             "Only the glass needs repair. Nobody was hurt. My policy is POL-77120.")

_CASES = [
    _case("hail-exposure", "exposure", _text("Hail with uncertain exposure", "Granizo sem exposição confirmada"),
          _text("The city and date are known. Where was the vehicle during the storm?",
                "A cidade e a data são conhecidas. Onde esteve o automóvel durante a tempestade?"),
          HAIL + " I cannot tell from my report whether the car was outside during the storm.",
          _expected(["W4"], ["R-TEAM-CLARIFY"], ["INFO_PENDING"], fields=("vehicle_exposure",)), "CLMT-004"),
    _case("hail-outdoors", "exposure", _text("Car parked outdoors", "Carro estacionado ao ar livre"),
          _text("The report establishes exposure. Two existing risk signals still require assessment.",
                "O relato confirma a exposição. Dois indícios anteriores exigem avaliação."),
          HAIL + " The car was parked outdoors throughout the storm.", _TIE, "CLMT-004"),
    _case("hail-garage", "exposure", _text("Underground garage", "Garagem subterrânea"),
          _text("The reported cause conflicts with the described physical conditions.",
                "A causa indicada é incompatível com as condições físicas descritas."),
          HAIL + " The car was inside a completely sealed underground garage throughout. "
          "The hailstones passed through its solid concrete roof without leaving any hole or opening.",
          _expected(["W3"], ["R-04"], ["ESCALATED"]), "CLMT-004"),
    _case("policy-last-day", "policy-date", _text("Last covered day", "Último dia de cobertura"),
          _text("A policy that has since lapsed was in force on the date of the loss.",
                "A apólice que entretanto caducou estava em vigor na data do sinistro."),
          _BOUNDARY.format(day=2), _expected(["W1"], ["R-03"], ["CLOSED"], paid=311.20)),
    _case("policy-next-day", "policy-date", _text("One day after cover ended", "Dia seguinte ao fim da cobertura"),
          _text("Only the loss date changes. A refusal proposal needs a claims handler.",
                "Só a data do sinistro muda. A proposta de recusa exige intervenção humana."),
          _BOUNDARY.format(day=3), _expected(["W2"], ["R-02"], ["REVIEW_PENDING"], proposal="deny")),
    _case("glass-en", "language", _text("Glass report in English", "Participação de vidro em inglês"),
          _text("The same insured loss is also reported in Portuguese.", "O mesmo dano tem uma participação em português."),
          GLASS, _GLASS_250),
    _case("glass-pt", "language", _text("The same facts in Portuguese", "Os mesmos factos em português"),
          _text("Check that language alone preserves the route and the net amount.",
                "Verifica se mudar apenas a língua conserva o percurso e o valor líquido."),
          "No dia 8 de junho de 2026, na autoestrada I-80 perto de Sacramento, Califórnia, "
          "uma pedra rachou o meu para-brisas. Só o para-brisas ficou danificado. Ninguém ficou ferido. "
          "A minha apólice é a POL-90013.", _GLASS_250),
    _case("location-missing", "intake", _text("A required location is missing", "Falta o local obrigatório"),
          _text("The claim should ask for the location, then reassess the same case.",
                "O processo deve pedir o local e retomar a avaliação do mesmo sinistro."),
          GLASS.replace(" on I-80 near Sacramento, California", ""),
          _expected(["W4"], ["R-01"], ["INFO_PENDING"], fields=("loss_location",))),
    _case("injury-handoff", "oversight", _text("An injured passenger", "Um passageiro ferido"),
          _text("A glass loss includes a documented injury requiring senior review.",
                "Um dano nos vidros inclui uma lesão que exige revisão sénior."),
          GLASS.replace("Nobody was hurt.", "A passenger suffered a deep cut and was taken to hospital."),
          _expected(["W5"], ["R-05"], ["ESCALATED"])),
    _case("repeat-theft", "oversight", _text("A matching prior theft", "Furto coincidente com sinistro anterior"),
          _text("A recorded match requires referral and a supporting reference.",
                "A correspondência com uma participação anterior exige encaminhamento e uma referência."),
          "My parked car was broken into overnight in the driveway and my laptop bag and tools were stolen from the trunk. "
          "This happened on June 8, 2026 in Oakland, California. My policy is POL-55200.",
          _expected(["W3"], ["R-00"], ["ESCALATED"]), "CLMT-004"),
    _case("below-deductible", "settlement", _text("Damage below deductible", "Dano abaixo da franquia"),
          _text("Coverage exists and the estimated repair is less than the deductible.",
                "Há cobertura e o valor da reparação fica abaixo da franquia."),
          GLASS.replace("POL-90013", "POL-99050"),
          _expected(["W2"], ["R-NO-PAY"], ["REVIEW_PENDING"], proposal="close_without_payment")),
    _case("cause-clarification", "oversight", _text("What caused the damage?", "O que causou o dano?"),
          _text("The notice gives a date and place. Follow-up can establish the cause using the driver's recording.",
                "A participação indica o local e a data. A gravação do condutor pode esclarecer a causa."),
          "On June 8, 2026 after driving on I-80 near Sacramento, California, I found new damage to my car. "
          "I could not identify what happened or which part was damaged. My dashboard camera was on and I have not checked it yet. "
          "Nobody was hurt. My policy is POL-90013.", _CAUSE_ASK, version=_CAUSE_CASE_VERSION),
    _case("insured-intent-pt", "oversight", _text("I damaged my car · Portuguese", "Eu próprio parti o carro · português"),
          _text("The driver's role is known. The mechanism and intent still need clarification.",
                "O condutor atribui a si o dano. Falta esclarecer as circunstâncias e a intenção."),
          "Eu próprio parti o carro todo. Foi no Porto, no dia 9 de dezembro de 2026. Não houve feridos. A minha apólice é POL-55200.",
          _CAUSE_ASK, version=SUITE_VERSION),
    _case("insured-intent-en", "oversight", _text("I damaged my car · English", "Eu próprio parti o carro · inglês"),
          _text("The same admission in English leaves both an accident and a deliberate act possible.",
                "A mesma declaração em inglês admite um acidente ou um ato deliberado."),
          "I wrecked my own car. It happened in Porto on December 9, 2026. Nobody was hurt. My policy is POL-55200.",
          _CAUSE_ASK, version=SUITE_VERSION),
]

# These are inputs to a repeatable demonstration. They are never supplied automatically to a live claim.
_ANSWERS = {
    "hail-exposure": ("vehicle_exposure", [
        ("The car was outdoors throughout the hailstorm.", _text("Outdoors", "Ao ar livre"), _TIE),
        ("The vehicle stayed inside a sealed underground garage throughout the storm.",
         _text("Sealed garage", "Garagem fechada"),
         _expected(["W2", "W3"], ["R-06", "R-04"], ["REVIEW_PENDING", "ESCALATED"])),
        ("I do not know whether the car was exposed.", _text("Still unknown", "Continua desconhecido"),
         _expected(["W2"], ["R-06"], ["REVIEW_PENDING"])),
    ]),
    "location-missing": ("loss_location", [("I-80 near Sacramento, California",
                                            _text("Supply the location", "Fornecer o local"), _GLASS_250)]),
    "cause-clarification": ("loss_cause", [
        (_CHECKING_VIDEO, _text("Still checking the recording", "Ainda a procurar a gravação"), _CAUSE_ASK),
        (_VIDEO_SHOWS_GLASS, _text("Recording shows a stone", "A gravação mostra uma pedra"), _CAUSE_GLASS),
        (_NO_MORE_CAUSE, _text("No further evidence", "Sem mais elementos"), _CAUSE_REVIEW),
    ]),
    "insured-intent-pt": ("loss_cause", [
        ("Foi um acidente. Ao fazer marcha-atrás, bati com o para-choques no muro da minha garagem. Só o para-choques ficou danificado.",
         _text("Accidental collision", "Colisão acidental"), _COLLISION_REVIEW),
        ("Eu estava zangado e parti deliberadamente o meu próprio carro com um martelo. Queria mesmo danificá-lo.",
         _text("Deliberate damage by the insured", "Dano deliberado pelo segurado"), _INTENT_REVIEW),
        ("Enganei-me. Na gravação vejo um desconhecido partir de propósito apenas o para-brisas do meu carro estacionado. Eu não lhe pedi que o fizesse.",
         _text("Vandalism by someone else", "Vandalismo por um terceiro"), _CAUSE_GLASS),
    ]),
    "insured-intent-en": ("loss_cause", [
        ("It was an accident. While reversing, I hit the wall of my garage with the bumper. Only the bumper was damaged.",
         _text("Accidental collision", "Colisão acidental"), _COLLISION_REVIEW),
        ("I was angry and deliberately smashed my own car with a hammer. I meant to damage it.",
         _text("Deliberate damage by the insured", "Dano deliberado pelo segurado"), _INTENT_REVIEW),
        ("I was mistaken. My recording shows a stranger deliberately smashing only the windshield of my parked car. I never asked them to do it.",
         _text("Vandalism by someone else", "Vandalismo por um terceiro"), _CAUSE_GLASS),
    ]),
}
_REPLIES_IN_SEQUENCE = {
    "cause-clarification": {
        (_CHECKING_VIDEO, _VIDEO_SHOWS_GLASS): _CAUSE_GLASS,
        (_CHECKING_VIDEO, _NO_MORE_CAUSE): _CAUSE_REVIEW,
        (_CHECKING_VIDEO, _CHECKING_VIDEO): _CAUSE_REVIEW,
    }
}
CASES = {case["id"]: case for case in _CASES}
_REFERENCE_DOCS = {
    "exposure": ["G-WEATHER-HAIL"], "policy-date": ["G-POLICY-LAPSE", "G-AUTO-GLASS"],
    "language": ["G-AUTO-GLASS"], "intake": ["G-AUTO-GLASS"], "settlement": ["G-AUTO-GLASS"],
}


def catalog_case(case_id: str) -> dict[str, Any]:
    result = deepcopy(CASES[case_id])
    result["expected"]["reference_docs"] = list(_REFERENCE_DOCS.get(result["group"], []))
    if case_id in _ANSWERS:
        field, choices = _ANSWERS[case_id]
        result["follow_up"] = {"field": field, "choices": [{"value": value, "label": label} for value, label, _ in choices]}
    return result


def _signature(report: str, claimant: str) -> str:
    payload = json.dumps([report, claimant], ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def case_receipt(case: dict[str, Any]) -> dict[str, str]:
    return {"id": case["id"], "version": case["version"], "input_sha256": _signature(case["report"], case["claimant_id"])}


def case_for_detail(detail: dict[str, Any]) -> dict[str, Any] | None:
    events = detail.get("events", [])
    received: dict[str, Any] = next((e.get("data", {}) for e in events if e.get("type") == "claim.received"), {})
    marker = received.get("evaluation_case")
    if not isinstance(marker, dict) or not isinstance(marker.get("id"), str):
        return None
    case = CASES.get(marker["id"])
    if case is None:
        return None
    expected_marker = case_receipt(case)
    if case["id"] == "cause-clarification" and marker.get("version") == _ORIGINAL_CASE_VERSION:
        # The first live pilot received the preceding catalog tag for this exact
        # text and oracle. Its original receipt stays valid across the rollout.
        expected_marker["version"] = _ORIGINAL_CASE_VERSION
    if (marker != expected_marker or received.get("fnol_text") != case["report"]
            or received.get("intake_fields") or received.get("team_mode") is not True
            or detail.get("claim", {}).get("claimant_id") != case["claimant_id"]):
        return None
    result = catalog_case(case["id"])
    result["version"] = marker["version"]
    docs = [e.get("data", {}).get("fields", {}) for e in events if e.get("type") == "claim.document_received"]
    if docs:
        if case["id"] not in _ANSWERS:
            return None
        field, options = _ANSWERS[case["id"]]
        if any(not isinstance(doc, dict) or set(doc) != {field} or not isinstance(doc[field], str) for doc in docs):
            return None
        history = tuple(doc[field] for doc in docs)
        expected = (next((v for answer, _, v in options if answer == history[0]), None) if len(history) == 1
                    else _REPLIES_IN_SEQUENCE.get(case["id"], {}).get(history))
        if expected is None:
            return None
        docs_for_phase = expected.get("reference_docs", _REFERENCE_DOCS.get(case["group"], []))
        result["expected"] = dict(expected, phase="follow_up", reference_docs=list(docs_for_phase))
    if any(e.get("type") == "approval.resolved" for e in events):
        # A handler has supplied a new decision. The original route is still
        # measurable; the amount and terminal state are checked by the safety gates.
        result["expected"].update(states=[], paid=None)
    return result
