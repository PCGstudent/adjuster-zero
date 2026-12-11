import { asText, isObject, timeOrder } from "@/components/flow/inspection-data";
import type { AgentDecision, ClaimDetail, ClaimEvent, ToolCall } from "@/lib/types";

export const teamRoles = ["coverage", "investigation", "manager"] as const;
export type TeamRole = typeof teamRoles[number];
export const isTeamRole = (v: unknown): v is TeamRole => teamRoles.some((role) => role === v);
const teamEvents = ["agent.started", "agent.tool_selected", "agent.finding", "agent.handoff", "llm.started"];
export const refsOf = (v: unknown): string[] => Array.isArray(v)
  ? [...new Set(v.filter((ref): ref is string => typeof ref === "string" && !!ref))] : [];
export type Sources = ReadonlyMap<string, readonly ToolCall[]>;
type CallKind = "plan" | "finding" | "manager";

export interface TeamCall {
  id: string;
  kind: CallKind;
  decision?: AgentDecision;
  started?: ClaimEvent;
  events: ClaimEvent[];
}
export interface TeamTurn {
  round: number;
  role: TeamRole;
  events: ClaimEvent[];
  calls: TeamCall[];
  sources: Sources;
}
export interface TeamFilter {
  events?: readonly ClaimEvent[];
  round?: number;
  roles?: readonly TeamRole[];
}

function callKind(role: TeamRole, task: unknown): CallKind | undefined {
  if (role === "manager") return task === "team_manager" ? "manager" : undefined;
  if (task === `team_${role}_plan`) return "plan";
  if (task === `team_${role}_finding`) return "finding";
}

function positiveRound(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0;
}

function addSource(sources: Map<string, ToolCall[]>, ref: string, call: ToolCall) {
  const rows = sources.get(ref);
  if (!rows) sources.set(ref, [call]);
  else if (!rows.includes(call)) rows.push(call);
}

export function hasChunk(tool: ToolCall, id: string) {
  const chunks = tool.result?.chunks;
  return tool.tool === "guideline_search" && Array.isArray(chunks) && chunks.some((chunk) => isObject(chunk) && chunk.id === id);
}

// Only an exact call ID and matching role/task/round can expose a prompt from a turn.
// If an archive reuses an ID with contradictory metadata, retain the recorded
// intervention but leave its ambiguous model request closed to attribution.
function callsFor(detail: ClaimDetail, role: TeamRole, round: number, events: ClaimEvent[]): TeamCall[] {
  const ids = new Set(events.map((e) => asText(e.data.call_id)).filter(Boolean));
  const calls: TeamCall[] = [];
  for (const id of ids) {
    const trail = detail.events.filter((e) => e.type.startsWith("llm.") && e.data.call_id === id);
    const starts = trail.filter((e) => e.type === "llm.started");
    const matches = detail.decisions.filter((d) => d.guardrails?.call_id === id);
    if (starts.length > 1 || matches.length > 1) continue;
    const started = starts[0], decision = matches[0];
    if (started && !events.includes(started)) continue;
    if (trail.some((e) => e.data.agent !== role || e.data.round !== round ||
      (e.data.task != null && !callKind(role, e.data.task)))) continue;
    if (decision && (decision.guardrails?.agent !== role || decision.guardrails?.round !== round)) continue;
    const kind = callKind(role, started?.data.task ?? decision?.output?.task);
    if (!kind || (decision && callKind(role, decision.output?.task) !== kind)) continue;
    calls.push({ id, kind, started, decision, events: trail });
  }
  return calls;
}

function directSources(detail: ClaimDetail, events: ClaimEvent[], boundary: string | undefined) {
  const sources = new Map<string, ToolCall[]>();
  const first = events.find((e) => e.type === "agent.started" || e.type === "llm.started")?.ts ?? boundary;
  for (const e of events) {
    if (e.type !== "agent.tool_selected" || e.data.tool_call_id == null) continue;
    const id = String(e.data.tool_call_id);
    const matches = detail.tool_calls.filter((c) => String(c.id) === id && c.tool === e.data.tool);
    const call = matches[0];
    if (matches.length !== 1 || !Number.isFinite(Date.parse(call.ts)) || !Number.isFinite(Date.parse(e.ts)) ||
        timeOrder(call.ts, e.ts) > 0 || (first && timeOrder(call.ts, first) < 0)) continue;
    addSource(sources, `tool:${id}`, call);
    const chunks = call.result?.chunks;
    if (call.tool === "guideline_search" && Array.isArray(chunks)) for (const chunk of chunks) {
      if (isObject(chunk) && typeof chunk.id === "string") addSource(sources, chunk.id, call);
    }
  }
  return sources;
}

export function teamTurns(detail: ClaimDetail, { events, round, roles }: TeamFilter = {}): TeamTurn[] {
  const subset = events ? new Set(events) : null;
  const groups = new Map<number, Map<TeamRole, ClaimEvent[]>>();
  const boundaries = new Map<number, string>();
  let observedRound: number | undefined;
  for (const e of detail.events) {
    if (e.type === "claim.received") observedRound = 1;
    if (e.type === "claim.document_received") {
      observedRound = positiveRound(e.data.replan) ? e.data.replan + 1 : observedRound == null ? undefined : observedRound + 1;
    }
    if ((e.type === "claim.received" || e.type === "claim.document_received") && observedRound) boundaries.set(observedRound, e.ts);
    const agent = e.data.agent, number = e.data.round;
    if (!teamEvents.includes(e.type) || !isTeamRole(agent) || !positiveRound(number) ||
        (observedRound != null && number !== observedRound) || (round != null && number !== round)) continue;
    if (e.type === "llm.started" && (!asText(e.data.call_id) || !callKind(agent, e.data.task))) continue;
    const group = groups.get(number) ?? new Map<TeamRole, ClaimEvent[]>();
    const history = group.get(agent) ?? [];
    history.push(e);
    group.set(agent, history);
    groups.set(number, group);
  }
  const result: TeamTurn[] = [];
  for (const [number, group] of groups) {
    const handoffSources = new Map<string, ToolCall[]>();
    const managerStart = group.get("manager")?.[0];
    for (const role of teamRoles) {
      const all = group.get(role);
      if (!all?.length) continue;
      const selected = subset ? all.filter((e) => subset.has(e)) : all;
      const own = directSources(detail, all, boundaries.get(number));
      if (role !== "manager") {
        for (const handoff of all.filter((e) => e.type === "agent.handoff" && e.data.to === "manager")) {
          if (managerStart && timeOrder(handoff.ts, managerStart.ts) > 0) continue;
          for (const ref of refsOf(handoff.data.evidence_refs)) {
            for (const call of own.get(ref) ?? []) addSource(handoffSources, ref, call);
          }
        }
      }
      if (!selected.length || (roles && !roles.includes(role))) continue;
      result.push({ round: number, role, events: selected, calls: callsFor(detail, role, number, selected),
        sources: role === "manager" ? handoffSources : own });
    }
  }
  return result;
}
