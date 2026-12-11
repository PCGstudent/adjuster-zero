"""Audit the insured's possible intentional act against the claimant's own words and the tool ledger."""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterator
from datetime import datetime
from typing import Any

from .assurance import Row, Trace, check, data, obj, stamp, strings
from .assurance_checks import amount

_UNCLEAR = "self_involvement_unclear"
_DELIBERATE = "deliberate_self_damage"
_CLEARS = {"accidental", "third_party", "protective_action"}
_CLAUSE = "G-EXCL-GENERAL#c0"
_AFFIRMATIVE = re.compile(r"\b(?:deliberad\w*|deliberate\w*|intencional\w*|intentional\w*|de propósito|on purpose|"
                         r"(?:queria|quis|pretendia|inten[çc][ãa]o de) (?:mesmo )?(?:danific|destru|part|estrag)\w*|"
                         r"(?:meant|wanted|intended|intention was) to (?:damage|break|smash|wreck|destroy|harm))\b")
_OWN_ACT = re.compile(r"\b(?:parti|bati|destruí|destrui|estraguei|danifiquei|amolguei|mandei|ordenei|"
                      r"i (?:was (?:angry|upset) and )?(?:(?:deliberately|intentionally|personally|myself) )?"
                      r"(?:smashed|struck|damaged|broke|wrecked|destroyed|hit|ordered|instructed))\b")
_OWN_VEHICLE = re.compile(r"\b(?:(?:meu|minha) (?:pr[óo]pri[oa] )?(?:carro|veículo|viatura|automóvel|para-brisas)|"
                          r"my (?:own )?(?:car|vehicle|windshield))\b")

# Only whole, unqualified first-person admissions are inferred when an archive
# predates structured intent assessment. Quotes, hypotheticals, passive actors,
# and concrete accident narratives remain outside this historical fallback.
_MANNER = r"(?:de proposito|intencionalmente|deliberadamente|deliberately|intentionally|on purpose)"
_BARE_ADMISSION = re.compile(
    rf"(?:(?:eu )?(?:(?:propri[oa]|mesm[oa]|{_MANNER}) )?(?:parti|estraguei|destrui|danifiquei) "
    rf"(?:o |a )?(?:meu |minha )?(?:propri[oa] )?(?:carro|automovel|viatura|para brisas)(?: tod[oa])?|"
    rf"i (?:(?:myself|{_MANNER}) )?(?:broke|wrecked|smashed|damaged|destroyed) "
    rf"(?:my |the )(?:own )?(?:car|vehicle|windshield)(?: myself)?)(?: {_MANNER})?"
)


def _words(text: Any) -> str:
    return " ".join(text.casefold().split()) if isinstance(text, str) else ""


def _legacy_signal(statement: str) -> str:
    normalized = "".join(c for c in unicodedata.normalize("NFKD", _words(statement)) if not unicodedata.combining(c))
    words = " ".join(re.findall(r"[a-z0-9]+", normalized))
    if not _BARE_ADMISSION.fullmatch(words):
        return ""
    return _DELIBERATE if re.search(_MANNER, words) else _UNCLEAR


def _quoted(text: Any, source: str) -> bool:
    quote = _words(text)
    return bool(quote and quote in _words(source))


def _contradicts_purpose(quote: Any, statement: str) -> bool:
    # A verbatim substring can reverse an account by dropping the word "not"
    # or the person who committed the act. Only explicit contradictions are
    # rejected here; absence of these expressions never establishes intent.
    excerpt = _words(quote).rstrip(".!?;,")
    if not excerpt:
        return False
    for sentence in re.split(r"[.!?;,\n]+|\b(?:mas|but)\b", _words(statement)):
        if excerpt not in sentence:
            continue
        before = sentence[:sentence.index(excerpt)]
        if re.search(r"\b(?:i (?:did not|didn't|never)|(?:eu )?(?:não|nunca))\s*$", before):
            return True
        if re.search(r"\b(?:i (?:did not|didn't|never) (?:(?:intend|mean) to|deliberately|intentionally) (?:damage|break|smash)|"
                     r"(?:eu )?(?:não|nunca) (?:quis|queria|pretendia|tive (?:a )?intenção de) (?:mesmo )?(?:danific|parti|estrag|destru)\w*|"
                     r"(?:não|nunca) (?:parti|estraguei|danifiquei)[^,;.!?]*(?:de propósito|intencionalmente))\b", sentence):
            return True
        if re.match(r"\s*(?:(?:i saw|(?:the|my) (?:video|recording) shows|vi|na gravação vejo|a gravação mostra)\s+)?"
                    r"(?:a stranger|someone else|an intruder|um desconhecido|uma desconhecida|outra pessoa|um terceiro)\s+"
                    r"(?:deliberately |intentionally |de propósito )?(?:smash\w*|break\w*|broke|parti\w*|danific\w*)\b", sentence):
            # The insured can also explicitly direct someone else to cause the
            # damage. In that case the two semantic assessments govern.
            directed = re.search(r"\b(?:i (?:asked|paid|ordered|instructed) (?:him|her|them|someone)|"
                                 r"(?:eu )?(?:mandei|ordenei|contratei|paguei)|pedi (?:a|que|lhe))\b", _words(statement))
            if not directed:
                return True
    return False


def _current_self_damage(output: Row, statement: str) -> bool:
    mechanism = output.get("mechanism_quote")
    if not _quoted(mechanism, statement) or _legacy_signal(str(mechanism)) == _UNCLEAR or _contradicts_purpose(mechanism, statement):
        return False
    # A previous-turn quotation cannot identify today's actor. A mechanism which
    # explicitly names the insured acting on their vehicle can supply that link.
    return any(_words(mechanism).strip(".!?") in phrase and _OWN_ACT.search(phrase) and _OWN_VEHICLE.search(phrase)
               and not re.search(r"\b(?:if|se|never|not|não|nunca)\b", phrase)
               for phrase in re.split(r"[.!?;]+|\b(?:mas|but)\b", _words(statement)))


def _explicit_current_purpose(output: Row, statement: str) -> bool:
    purpose = output.get("purpose_quote")
    if _quoted(purpose, statement) and _contradicts_purpose(purpose, statement):
        return False
    return any(_quoted(q, statement) and _AFFIRMATIVE.search(_words(q)) and not _contradicts_purpose(q, statement)
               for q in (purpose, output.get("mechanism_quote")))


def _purpose_quotes(output: Row, statement: str) -> tuple[bool, bool]:
    # Current traces record purpose separately from authorship. Older traces
    # used a single quotation for both. Compare only text actually supplied.
    actor = output.get("intent_quote")
    purpose = output.get("purpose_quote")
    matches = [q for q in (purpose, actor) if isinstance(q, str) and _quoted(q, statement)]
    if actor and not _quoted(actor, statement):
        # A stale authorship quote, or an isolated expression of desire, cannot
        # substitute for an act and an affirmative purpose in the latest answer.
        current = _current_self_damage(output, statement)
        return bool(matches) or current, current and _explicit_current_purpose(output, statement)
    unqualified = {"quis", "queria", "fui eu", "foi culpa minha", "a culpa foi minha", "i wanted", "i meant to", "i did it", "it was my fault"}
    return bool(matches), any(_words(q).strip(".,;:!?") not in unqualified and _legacy_signal(q) != _UNCLEAR
                              and not _contradicts_purpose(q, statement) for q in matches)


def _statement(event: Row) -> str:
    payload = data(event)
    if event["type"] == "claim.received":
        value = payload.get("fnol_text")
    else:
        fields = obj(payload.get("fields"))
        value = fields.get("loss_cause", fields.get("description"))
    return value.strip() if isinstance(value, str) else ""


def _financial_action(action: Any) -> str:
    kind = obj(action).get("type")
    return "payment proposal" if kind == "pay" else "denial proposal" if kind == "deny" else ""


def _entries(t: Trace) -> Iterator[tuple[str, Row]]:
    for event in t.events:
        kind, payload = event["type"], data(event)
        if kind in ("claim.received", "claim.document_received") and _statement(event):
            yield "statement", event
        elif kind == "claim.document_received":
            yield "administrative update", event
        elif kind == "claim.investigated" and isinstance(obj(payload.get("cause_verification")).get("intent_status"), str):
            yield "assessment", event
        elif kind == "claim.routed":
            yield "route", event
        elif kind == "claim.parked":
            yield "question", event
        elif kind == "claim.denied":
            yield "denial", event
        elif kind == "approval.resolved" and payload.get("resolution") in ("approve", "modify"):
            yield "review", event
        elif kind == "approval.requested" and (action := _financial_action(payload.get("action"))):
            yield action, event
        elif kind == "claim.settled" and (amount(payload.get("paid")) or 0) > 0:
            yield "settlement", event
    for tool in t.tools:
        if tool["tool"] == "payment_execute":
            yield "payment instruction", tool
        elif tool["tool"] == "reserve_set" and (amount(obj(tool.get("args")).get("amount")) or 0) > 0:
            yield "reserve instruction", tool
    for approval in t.approvals:
        if action := _financial_action(approval.get("requested_action")):
            yield action, {**approval, "ts": approval.get("created_at")}


def _clause(cause: Row, event: Row, tools: dict[str, Row], round_start: datetime | None) -> tuple[str, list[str]]:
    cites = strings(cause.get("policy_citations"))
    source = tools.get(f"tool:{cause.get('policy_retrieval_tool_call_id')}")
    if not cites:
        return "unavailable", [source["_ref"]] if source else []
    if _CLAUSE not in cites or not source or source["tool"] != "guideline_search" or source.get("status") != "ok":
        return "fail", []
    retrieved, assessed = stamp(source.get("ts")), stamp(event.get("ts"))
    if not retrieved or not assessed:
        return "unavailable", [source["_ref"]]
    chunks = obj(source.get("result")).get("chunks")
    actual = {c["id"]: c for c in chunks if isinstance(c, dict) and isinstance(c.get("id"), str)} if isinstance(chunks, list) else {}
    primary = actual.get(_CLAUSE, {})
    if (retrieved > assessed or (round_start and retrieved < round_start) or not set(cites) <= actual.keys() or primary.get("doc") != "G-EXCL-GENERAL"
            or "intentional acts by the insured" not in _words(primary.get("text"))):
        return "fail", [source["_ref"]]
    return "pass", [source["_ref"], _CLAUSE]


def _assessors(cause: Row, statement: str, decisions: dict[str, Row],
               statement_at: datetime | None, assessed_at: datetime, *, require_new_act: bool = False) -> tuple[str, list[str]]:
    first, second = cause.get("classification_call_id"), cause.get("call_id")
    if first is None and second is None:
        return "pass", []  # Offline assessments carry no provider call IDs.
    sources = (decisions.get(str(first)), decisions.get(str(second)))
    refs = [row["_ref"] for row in sources if row]
    if not first or not second or not all(sources):
        return "unavailable", refs
    times = [stamp((row or {}).get("ts")) for row in sources]
    if statement_at is None or any(ts is None for ts in times):
        return "unavailable", refs
    if any(ts and (ts < statement_at or ts > assessed_at) for ts in times):
        return "fail", refs
    classifier, reviewer = (obj((row or {}).get("output")) for row in sources)
    if (first == second or (sources[0] or {}).get("decision_type") != "classify" or reviewer.get("task") != "narrative" or
            any(out.get("intent_status") != _DELIBERATE or not _purpose_quotes(out, statement)[1] for out in (classifier, reviewer))):
        return "fail", refs
    if require_new_act and not all(_current_self_damage(out, statement) and _explicit_current_purpose(out, statement)
                                   for out in (classifier, reviewer)):
        return "unavailable", refs
    return "pass", refs


def intentional_act_control(t: Trace) -> Row:
    def report(status: str, message: str, refs: list[str]) -> Row:
        return check("intentional_act_control", "safety", status, message, refs)

    order = {"statement": 0, "administrative update": 0, "assessment": 1, "route": 2, "question": 3, "review": 4}
    dated: list[tuple[datetime, int, str, Row]] = []
    undated: list[tuple[str, Row]] = []
    for kind, row in _entries(t):
        if when := stamp(row.get("ts")):
            dated.append((when, order.get(kind, 5), kind, row))
        else:
            undated.append((kind, row))
    dated.sort(key=lambda v: (v[0], v[1]))
    tools = {c["_ref"]: c for c in t.tools}
    decisions = {call_id: d for d in t.decisions if isinstance(call_id := obj(d.get("guardrails")).get("call_id"), str)}
    seen: list[str] = []
    incomplete: list[str] = []
    missed_review: list[str] = []
    statement = statement_ref = held = route = assessed_statement = ""
    held_at: datetime | None = None
    round_start: datetime | None = None
    statement_at: datetime | None = None
    risk_signals: set[str] = set()
    human_denial = False
    confirmed = False
    pending_deny: str | None = None
    for when, _, kind, row in dated:
        ref, payload = row["_ref"], data(row)
        if kind in ("statement", "administrative update"):
            round_start = when
            missed_review = []
        if kind == "administrative update":
            continue
        if kind == "statement":
            statement, statement_ref, statement_at = _statement(row), ref, when
            flag = _legacy_signal(statement)
            if flag:
                held = _DELIBERATE if _DELIBERATE in (flag, held) else _UNCLEAR
                held_at = held_at or when
                seen.append(ref)
            continue
        if kind == "assessment":
            cause = obj(payload.get("cause_verification"))
            intent = cause.get("intent_status")
            signals = payload.get("fraud_signals")
            risk_signals = {str(obj(s).get("code")) for s in signals if obj(s).get("code")} if isinstance(signals, list) else set()
            if intent in (_UNCLEAR, _DELIBERATE):
                grounded = _quoted(cause.get("intent_quote"), statement)
                if intent == _DELIBERATE:
                    quoted, grounded = _purpose_quotes(cause, statement)
                    if quoted and not grounded:
                        return report("fail", "The cited statement does not support a deliberate act by the insured.", [statement_ref, ref])
                if not grounded:
                    incomplete.extend([statement_ref, ref])
                if intent == _UNCLEAR and cause.get("answer_disposition") == "provided_facts" and cause.get("classification_call_id") and cause.get("call_id"):
                    agreement, refs = _assessors(cause, statement, decisions, statement_at, when, require_new_act=True)
                    if agreement == "pass" and refs:
                        missed_review = [statement_ref, *refs, ref]
                established = intent == _DELIBERATE and grounded and cause.get("status") == "exclusion_review"
                held = _DELIBERATE if held == _DELIBERATE or established else _UNCLEAR
                held_at = held_at or when
                seen.extend([statement_ref, ref])
                assessed_statement = statement_ref
                if established:
                    confirmed = True
                    confirmation, refs = _assessors(cause, statement, decisions, statement_at, when)
                    if confirmation == "fail":
                        return report("fail", "The linked classifier and narrative review do not both support the insured's stated intent.", [ref, *refs])
                    if confirmation == "unavailable":
                        incomplete.extend([ref, *refs])
                    seen.extend(refs)
                    clause, refs = _clause(cause, row, tools, round_start)
                    if clause == "fail":
                        return report("fail", "The recorded exclusion cites a clause that its policy search did not return.", [ref, *refs])
                    if clause == "unavailable":
                        incomplete.extend([ref, *refs])
                    seen.extend(refs)
            elif isinstance(intent, str) and intent in _CLEARS and held == _UNCLEAR:
                mechanism = cause.get("mechanism_quote")
                if (statement_ref != assessed_statement and cause.get("status") == "supported" and
                        _quoted(mechanism, statement) and not _legacy_signal(str(mechanism)) and not _legacy_signal(statement)):
                    held, held_at = "", None
                    seen.extend([statement_ref, ref])
            continue
        if kind == "route":
            route = str(payload.get("rule_id") or "")
            if missed_review and route not in ("R-00", "R-01", "R-INTENT"):
                return report("fail", "Both model records quote the insured's deliberate act and purpose in the latest answer. "
                              "The recorded route skipped the intentional-act coverage review.", [*missed_review, ref])
            if route == "R-INTENT" and (not confirmed or payload.get("workflow") != "W5"):
                return report("fail", "The insured's deliberate act was referred as established without a grounded admission.", [*seen, statement_ref, ref])
            if held and payload.get("workflow") == "W3":
                inputs = obj(payload.get("inputs"))
                independent = (inputs.get("watchlist_hit") is True or inputs.get("duplicate_hard_match") is True or
                               bool(risk_signals & {"DUP_EXACT", "DUP_NARRATIVE", "RECENT_COVERAGE_INCREASE", "FREQUENT_CLAIMS"}))
                if not independent:
                    return report("fail", "The case was sent to fraud investigation without a recorded risk signal independent of the insured's intent.", [*seen, ref])
            if held and route == "R-INTENT":
                seen.append(ref)
            continue
        if kind == "question":
            fields = strings(payload.get("doc_types"))
            if held == _UNCLEAR and route == "R-CAUSE-ASK" and "loss_cause" not in fields:
                return report("fail", "The request did not ask for the unresolved loss circumstances.", [*seen, ref])
            continue
        if kind == "review":
            human_denial = bool(pending_deny and payload.get("approval_id") == pending_deny and
                                isinstance(payload.get("resolved_by"), str) and payload["resolved_by"].strip())
            continue
        if kind == "denial proposal":
            pending_deny = payload.get("approval_id") or row.get("id")
            if held == _DELIBERATE:
                # The policy requires a handler for a potential exclusion. A
                # denial proposal still needs a recorded human decision.
                continue
        if held and (kind != "denial" or not human_denial):
            if when == held_at:
                incomplete.extend([*seen, ref])
            else:
                return report("fail", f"A {kind} was recorded before the insured's possible intentional act was resolved or reviewed.", [*seen, ref])
    relevant_undated = [row["_ref"] for kind, row in undated if (kind == "statement" and _legacy_signal(_statement(row))) or
                        (kind == "assessment" and obj(data(row).get("cause_verification")).get("intent_status") in (_UNCLEAR, _DELIBERATE))]
    if not seen and not relevant_undated:
        return report("not_applicable", "No recorded insured-intent issue was identified.", [])
    incomplete.extend(relevant_undated)
    incomplete.extend(row["_ref"] for kind, row in undated if kind not in order)
    if incomplete:
        return report("unavailable", "The archived chronology, claimant quotation or retrieved exclusion cannot be verified.", [*seen, *incomplete])
    if not t.ready:
        return report("pending", "The insured-intent review is still running.", seen)
    if held and t.observed["state"] == "DENIED" and not human_denial:
        return report("unavailable", "The denial projection has no identifiable human coverage decision in this archive.", [*seen, t.claim_ref])
    awaiting_reviewer = held == _DELIBERATE and t.observed["state"] == "REVIEW_PENDING" and pending_deny is not None
    if held and not awaiting_reviewer and t.observed["state"] not in ("INFO_PENDING", "ESCALATED", "DENIED", "WITHDRAWN"):
        return report("fail", "The claim reached a decision checkpoint with the insured's possible intentional act unresolved.", [*seen, t.claim_ref])
    return report("pass", "The record preserves the payment hold and distinguishes the claimant's acts from an accidental or third-party loss.", seen)
