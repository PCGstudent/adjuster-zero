import type { AgentDecision, ClaimDetail, ClaimEvent, ToolCall } from "@/lib/types";

type Data = Record<string, unknown>;
export const isObject = (v: unknown): v is Data => v !== null && typeof v === "object" && !Array.isArray(v);
export const asText = (v: unknown): string => typeof v === "string" ? v : "";
const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];

// Keep sub-millisecond ordering for events committed within the same JS millisecond.
export function timeOrder(a: string, b: string) {
  const ms = Date.parse(a) - Date.parse(b);
  const subMs = (s: string) => Number((s.match(/\.(\d+)/)?.[1] ?? "").padEnd(9, "0").slice(3, 9));
  return ms || subMs(a) - subMs(b);
}

export function taskOf(d: AgentDecision) {
  const out = d.output ?? {};
  if (typeof out.task === "string") return out.task;
  if ("covered" in out) return "coverage";
  if ("plausible" in out) return "narrative";
  if ("body" in out) return "letter";
  return d.decision_type;
}

export function callEvents(d: AgentDecision | null, events: ClaimEvent[], start?: ClaimEvent) {
  const callId = d?.guardrails?.call_id || asText(start?.data.call_id);
  if (callId) return events.filter((e) => e.type.startsWith("llm.") && e.data.call_id === callId);
  if (d?.model === "offline") return [];
  // Legacy runs have one synchronous call at a time. Use only its matching
  // start/finish bracket; a later checkpoint can execute the same task again.
  const task = d ? taskOf(d) : asText(start?.data.task);
  if (!task) return [];
  const sameTask = events.filter((e) => e.type.startsWith("llm.") && e.data.task === task &&
    (!d || timeOrder(e.ts, d.ts) <= 0));
  const first = start ? sameTask.indexOf(start) : sameTask.findLastIndex((e) => e.type === "llm.started");
  if (first < 0) return [];
  const bracket = sameTask.slice(first);
  const finish = bracket.findIndex((e) => e.type === "llm.completed" || e.type === "llm.failed");
  if (d && (finish < 0 || bracket[finish].type !== "llm.completed" ||
      (bracket[finish].data.model && bracket[finish].data.model !== d.model))) return [];
  return finish < 0 ? bracket : bracket.slice(0, finish + 1);
}

export interface RetrievedChunk {
  id: string;
  doc: string;
  section: string;
  text: string;
  score: number | null;
  sent: boolean | null;
  cited: boolean;
  citedBy: "model" | "investigation" | null;
}
export interface RetrievalRecord {
  call: ToolCall;
  purpose: "coverage" | "tiebreak" | null;
  decision: AgentDecision | null;
  started?: ClaimEvent;
  chunks: RetrievedChunk[];
}

function chunksOf(call: ToolCall): RetrievedChunk[] {
  const chunks = call.result?.chunks;
  if (!Array.isArray(chunks)) return [];
  return chunks.filter(isObject).filter((chunk) => typeof chunk.id === "string").map((chunk) => ({
    id: asText(chunk.id), doc: asText(chunk.doc), section: asText(chunk.section), text: asText(chunk.text),
    score: typeof chunk.score === "number" ? chunk.score : null, sent: null, cited: false, citedBy: null,
  }));
}

function queryPurpose(call: ToolCall): RetrievalRecord["purpose"] {
  const query = asText(call.args?.query).toLowerCase();
  if (query === "fraud screening indicators") return "tiebreak";
  return query.includes("coverage policy status") ? "coverage" : null;
}

function decisionCitations(d: AgentDecision): string[] {
  // The tiebreak schema has no citations array. An identifier in its
  // rationale is an explicit reference; similarity of wording is not.
  const mentioned = ["coverage", "tiebreak"].includes(taskOf(d)) ?
    asText(d.output?.rationale).match(/[\w.-]+#c\d+\b/g) ?? [] : [];
  return [...new Set([...strings(d.output?.citations), ...strings(d.citations), ...strings(d.guardrails?.cited_ids), ...mentioned])];
}

function containsPassage(prompt: string, chunk: RetrievedChunk) {
  // A mention of an ID in a policy fact is not the retrieved passage. Both
  // grounding tasks pass the corpus as newline-prefixed, bracketed documents.
  const marker = `\n[${chunk.id}] `;
  return prompt.includes(marker + chunk.text);
}

function groupFor(groups: RetrievalRecord[], documents: ClaimEvent[], ts: string, rawId: unknown, task: string, prompt: string) {
  if (rawId != null) return groups.find((g) => g.call.id != null && String(g.call.id) === String(rawId));
  const nearest = groups.findLast((g) => timeOrder(g.call.ts, ts) <= 0);
  if (!nearest) return;
  const resume = documents.findLast((e) => timeOrder(e.ts, ts) <= 0);
  if (resume && timeOrder(nearest.call.ts, resume.ts) < 0) return;
  if (nearest.purpose) return nearest.purpose === task ? nearest : undefined;
  return nearest.chunks.some((c) => containsPassage(prompt, c)) ? nearest : undefined;
}

function investigationLinks(groups: RetrievalRecord[], events: ClaimEvent[]) {
  const links: { event: ClaimEvent; group?: RetrievalRecord }[] = [];
  let boundary = "";
  for (const event of events) {
    if (event.type === "claim.document_received") boundary = event.ts;
    if (event.type !== "claim.investigated") continue;
    const group = groups.findLast((g) => g.purpose === "coverage" && timeOrder(g.call.ts, event.ts) <= 0 &&
      (!boundary || timeOrder(g.call.ts, boundary) >= 0));
    links.push({ event, group });
    boundary = event.ts;
  }
  return links;
}

export function retrievalsFor(detail: ClaimDetail): RetrievalRecord[] {
  const groups: RetrievalRecord[] = detail.tool_calls.filter((c) => c.tool === "guideline_search")
    .map((call) => ({ call, purpose: queryPurpose(call), chunks: chunksOf(call), decision: null }))
    .sort((a, b) => timeOrder(a.call.ts, b.call.ts));
  const documents = detail.events.filter((e) => e.type === "claim.document_received");
  for (const e of detail.events) {
    if (e.type !== "llm.started" || (e.data.task !== "coverage" && e.data.task !== "tiebreak")) continue;
    const group = groupFor(groups, documents, e.ts, e.data.retrieval_tool_call_id, e.data.task, asText(e.data.prompt));
    if (group) group.started = e;
  }
  for (const d of detail.decisions) {
    const task = taskOf(d);
    if (task !== "coverage" && task !== "tiebreak") continue;
    const byCall = d.guardrails?.retrieval_tool_call_id == null && d.guardrails?.call_id &&
      groups.find((g) => g.started?.data.call_id === d.guardrails?.call_id);
    const group = byCall || groupFor(groups, documents, d.ts, d.guardrails?.retrieval_tool_call_id, task, asText(d.prompt));
    if (group) {
      group.decision = d;
      group.purpose = task;
    }
  }
  for (const group of groups) {
    const d = group.decision;
    const prompt = asText(group.started?.data.prompt) || asText(d?.prompt);
    const modelCitations = new Set(d?.model && d.model !== "offline" ? decisionCitations(d) : []);
    for (const c of group.chunks) {
      if (prompt && d?.model !== "offline") c.sent = containsPassage(prompt, c);
      if (modelCitations.has(c.id)) {
        c.cited = true;
        c.citedBy = "model";
      }
    }
  }
  // The committed investigation can cite a policy passage even in offline
  // mode. Keep that provenance distinct from a citation in a model output.
  for (const { event, group } of investigationLinks(groups, detail.events)) {
    const refs = new Set(strings(event.data.citations));
    if (group) for (const c of group.chunks) {
      if (refs.has(c.id) && !c.cited) { c.cited = true; c.citedBy = "investigation"; }
    }
  }
  return groups;
}

export function unmatchedCitations(detail: ClaimDetail, groups: RetrievalRecord[]) {
  const missing = new Set<string>();
  for (const d of detail.decisions) {
    const group = groups.find((g) => g.decision === d);
    const ids = new Set(group?.chunks.map((c) => c.id));
    for (const id of decisionCitations(d)) if (!ids.has(id)) missing.add(id);
  }
  for (const { event, group } of investigationLinks(groups, detail.events)) {
    const ids = new Set(group?.chunks.map((c) => c.id));
    for (const id of strings(event.data.citations)) if (!ids.has(id)) missing.add(id);
  }
  return [...missing];
}
