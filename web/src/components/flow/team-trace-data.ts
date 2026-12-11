import type { ClaimDetail, ClaimEvent } from "@/lib/types";
import { isTeamRole, teamRoles, type TeamRole } from "@/components/claims-team/team-data";

export { isTeamRole as isTraceRole };
export type TraceRole = TeamRole;
const turnEvents = new Set(["agent.started", "agent.tool_selected", "agent.finding", "agent.handoff", "llm.started", "llm.failed"]);
export function hasRoleRecord(events: ClaimEvent[], role: TraceRole) {
  return events.some((e) => e.data.agent === role && turnEvents.has(e.type));
}
export function hasClaimsTeam(detail: ClaimDetail) {
  return detail.events.some((e) => (e.type === "claim.received" && e.data.team_mode === true)
    || (isTeamRole(e.data.agent) && turnEvents.has(e.type)));
}

export function teamProjection(detail: ClaimDetail | null) {
  const all = detail?.events ?? [];
  const boundary = all.findLastIndex((e) => e.type === "claim.document_received");
  const current = boundary < 0 ? all : all.slice(boundary);
  const stopped = current.some((e) => ["claim.routed", "claim.failed", "claim.escalated", "claim.closed", "claim.withdrawn"].includes(e.type));
  const round = current.findLast((e) => isTeamRole(e.data.agent) && typeof e.data.round === "number")?.data.round;
  const roles = teamRoles.map((role) => {
    const records = current.filter((e) => e.data.agent === role && turnEvents.has(e.type));
    const handoff = records.findLast((e) => e.type === "agent.handoff");
    const finding = records.findLast((e) => e.type === "agent.finding");
    const tool = records.findLast((e) => e.type === "agent.tool_selected");
    const last = records.at(-1);
    const status = !detail ? "planned" : handoff ? "handed" : last?.type === "llm.failed" ? "failed" :
      finding ? "finding" : stopped ? (records.length ? "interrupted" : "unrecorded") : records.length ? "active" : "waiting";
    return { role, status, handoff, finding, tool };
  });
  return { roles, round: typeof round === "number" ? round : null, resumed: boundary >= 0, current };
}
