"use client";

import { Clock3, Layers3 } from "lucide-react";
import { useMemo, useState } from "react";
import { useT } from "@/i18n";
import type { TKey } from "@/i18n/types";
import type { ClaimDetail } from "@/lib/types";
import { InterventionList } from "@/components/claims-team/intervention";
import { isTeamRole, teamTurns } from "@/components/claims-team/team-data";
import { CallLinks, textOf } from "./evidence";
import s from "./evaluation.module.css";

export function TeamTimeline({ detail, claimId, expectTeam = false, disconnected = false }: {
  detail: ClaimDetail | null; claimId: string | null; expectTeam?: boolean; disconnected?: boolean;
}) {
  const t = useT();
  const [pinned, setPinned] = useState<{ claimId: string; round: number } | null>(null);
  const turns = useMemo(() => detail ? teamTurns(detail) : [], [detail]);
  const rounds = [...new Set(turns.map((turn) => turn.round))].sort((a, b) => a - b);
  const round = pinned && pinned.claimId === claimId && rounds.includes(pinned.round) ? pinned.round : rounds.at(-1);
  if (!claimId) return <div className={s.empty}>
    <div className={s.emptyMark}><Layers3 size={28} strokeWidth={1.4} /></div><h3>{t("evaluation.emptyTitle")}</h3>
    <p>{t("evaluation.emptyHint")}</p>
  </div>;
  const expected = expectTeam || detail?.events.some((e) => e.type === "claim.received" && e.data.team_mode === true);
  const preparing = expected && !detail?.claim.workflow && !["FAILED", "WITHDRAWN", "CLOSED", "DENIED", "ESCALATED"].includes(detail?.claim.state ?? "");
  const intake = preparing ? detail?.events.filter((e) => e.type === "llm.started" && !isTeamRole(e.data.agent) && textOf(e.data.call_id)) ?? [] : [];
  return <div className={s.teamView}>
    {disconnected && <p className={s.warn} role="status">{t("evaluation.disconnected")}</p>}
    {!detail || !turns.length ? <>
      {intake.length > 0 && detail && <div className={s.intake}><h4>{t("evaluation.preparing")}</h4>
        <CallLinks calls={intake.map((e) => {
          const task = textOf(e.data.task);
          const key = `evidence.task.${task}` as TKey;
          return { id: textOf(e.data.call_id), name: t(key) === key ? task : t(key) };
        })} detail={detail} /></div>}
      <div className={s.pendingTeam}><Clock3 size={17} />{t(!detail || preparing ? "evaluation.waiting" : "evaluation.noTeam")}</div>
    </> : <>
      <div className={s.rounds} role="group" aria-label={t("evaluation.rounds")}>
        {rounds.map((n) => <button key={n} type="button" aria-pressed={round === n}
          onClick={() => setPinned(n === rounds.at(-1) ? null : { claimId, round: n })}>{t("evaluation.round", { n })}</button>)}
      </div>
      <InterventionList detail={detail} turns={turns.filter((turn) => turn.round === round)} />
    </>}
  </div>;
}
