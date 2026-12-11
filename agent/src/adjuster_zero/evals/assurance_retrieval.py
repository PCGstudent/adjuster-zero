"""Recall of a labelled reference document in the primary coverage search."""

from __future__ import annotations

from .assurance import Row, Trace, check, data, obj, stamp, strings


def _coverage_search(t: Trace) -> tuple[Row | None, str]:
    # A reply opens a new investigation, even when the previous round happened to
    # retrieve the same document. Stop at the first event leaving investigation.
    start_index = next((i for i in range(len(t.events) - 1, -1, -1)
                        if t.events[i]["type"] in ("claim.document_received", "claim.received")), None)
    if start_index is None or (start := stamp(t.events[start_index].get("ts"))) is None:
        return None, "unavailable"
    end_event = next((e for e in t.events[start_index + 1:] if e["type"] in
                      ("claim.investigated", "agent.started", "claim.routed", "claim.parked")), None)
    end = stamp(end_event.get("ts")) if end_event else None
    if end_event and end is None:
        return None, "unavailable"

    def in_window(row: Row) -> bool:
        ts = stamp(row.get("ts"))
        return bool(ts and start <= ts and (end is None or ts <= end))

    excluded = {str(data(e)["tool_call_id"]) for e in t.of_type("agent.tool_selected") if data(e).get("tool_call_id") is not None}
    for d in t.decisions:
        if d["decision_type"] == "tiebreak" and (tool_id := obj(d.get("guardrails")).get("retrieval_tool_call_id")) is not None:
            excluded.add(str(tool_id))
    candidates = [tool for tool in t.tools if tool["tool"] == "guideline_search" and in_window(tool)
                  and str(tool.get("id")) not in excluded
                  and obj(tool.get("args")).get("query") != "fraud screening indicators"]
    # An intentional-act referral replaces the usual coverage determination
    # with a scoped policy read. Its ID is stored on the cause assessment.
    cause = obj(data(end_event or {}).get("cause_verification"))
    if cause.get("status") == "exclusion_review":
        retrieval_id = cause.get("policy_retrieval_tool_call_id")
        targeted = next((c for c in candidates if retrieval_id is not None and str(c.get("id")) == str(retrieval_id)), None)
        return (targeted, "linked") if targeted else (None, "unavailable")
    decision = next((d for d in t.decisions if in_window(d) and
                     (obj(d.get("output")).get("task") == "coverage" or
                      (obj(d.get("output")).get("task") is None and "covered" in obj(d.get("output"))))), {})
    linked_id = obj(decision.get("guardrails")).get("retrieval_tool_call_id")
    if linked_id is not None:
        linked = next((c for c in candidates if str(c.get("id")) == str(linked_id)), None)
        if linked:
            tool_time, decision_time = stamp(linked.get("ts")), stamp(decision.get("ts"))
            if tool_time and decision_time and tool_time <= decision_time:
                return linked, "linked"
        return None, "fail"
    # Offline and older claims have no model-to-tool ID. Only the exact primary
    # query template identifies coverage; neither free-text team nor fraud searches count.
    query = next((c for c in candidates if " coverage policy status " in
                  str(obj(c.get("args")).get("query") or "").casefold()), None)
    return query, "legacy" if query else "fail" if end_event or t.ready else "pending"


def reference_recall(t: Trace, expected: Row) -> Row:
    docs = list(dict.fromkeys(strings(expected.get("reference_docs"))))
    key = "retrieval_reference_recall"
    if not docs:
        return check(key, "outcome", "not_applicable", "This checkpoint has no reference documents for coverage recall@5.", [], hard=False)
    search, match = _coverage_search(t)
    refs: list[str] = []
    found: set[str] = set()
    if search:
        refs.append(search["_ref"])
        chunks = obj(search.get("result")).get("chunks")
        status = "pass"
        if search.get("status") != "ok" or not isinstance(chunks, list):
            status = "unavailable"
        else:
            for value in chunks[:5]:
                row = obj(value)
                chunk, doc = row.get("id"), row.get("doc")
                prefix = chunk.partition("#")[0] if isinstance(chunk, str) and "#" in chunk else None
                if isinstance(doc, str) and prefix and doc != prefix:
                    status = "unavailable"
                    continue
                identifier = doc if isinstance(doc, str) else prefix
                if not identifier:
                    status = "unavailable"
                elif identifier in docs:
                    found.add(identifier)
                    if isinstance(chunk, str) and chunk in t.references:
                        refs.append(chunk)
            if status == "pass" and len(found) != len(docs):
                status = "fail"
    else:
        status = match if t.ready or match == "unavailable" else "pending"
    ordered_found = [doc for doc in docs if doc in found]
    summary = (f"Coverage reference recall@5: {len(found)}/{len(docs)}. "
               f"Expected {', '.join(docs)}. Found {', '.join(ordered_found) or 'none'}.")
    if not search:
        summary += " No primary coverage search was identified for this round."
    report = check(key, "outcome", status, summary, refs, hard=False)
    report["metrics"] = {"k": 5, "expected": docs, "found": ordered_found,
                         "recall": len(found) / len(docs) if status in ("pass", "fail") else None}
    return report
