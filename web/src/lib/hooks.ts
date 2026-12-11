"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { agent, ApiResponseError } from "./agent";
import { getSupabase } from "./supabase";
import type { Approval, Claim, ClaimDetail, GlobalEvent } from "./types";

/**
 * Live claims queue. Primary signal is Supabase Realtime on the `claims` table
 * (updates with no page refresh); a slow poll is a backstop for the no-DB local
 * mode and for resilience.
 */
export function useClaims(): { claims: Claim[]; refresh: () => void } {
  const [claims, setClaims] = useState<Claim[]>([]);
  const refresh = useCallback(() => {
    agent.claims().then(setClaims).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const poll = setInterval(refresh, 3000);
    const sb = getSupabase();
    const channel = sb
      ?.channel("claims-queue")
      .on("postgres_changes", { event: "*", schema: "public", table: "claims" }, refresh)
      .subscribe();
    return () => {
      clearInterval(poll);
      if (sb && channel) sb.removeChannel(channel);
    };
  }, [refresh]);

  return { claims, refresh };
}

/**
 * Live claim detail (the glass cockpit). Realtime on claim_events + tool_calls
 * for this claim triggers a refetch so the timeline grows without a refresh.
 */
export function useLiveClaim(id: string | null) {
  const [detail, setDetail] = useState<ClaimDetail | null>(null);
  const [failure, setFailure] = useState<{ id: string; missing: boolean } | null>(null);

  useEffect(() => {
    if (!id) return;

    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const next = await agent.claim(id);
        if (active) {
          setDetail(next);
          setFailure(null);
        }
      } catch (error) {
        if (active) setFailure({ id, missing: error instanceof ApiResponseError && error.status === 404 });
      } finally {
        pending = false;
      }
    };

    refresh();
    const poll = setInterval(refresh, 1000);
    window.addEventListener("online", refresh);
    const sb = getSupabase();
    const filter = `claim_id=eq.${id}`;
    const channel = sb
      ?.channel(`claim-${id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "claim_events", filter }, refresh)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "tool_calls", filter }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "claims", filter: `id=eq.${id}` }, refresh)
      .subscribe();
    return () => {
      active = false;
      clearInterval(poll);
      window.removeEventListener("online", refresh);
      if (sb && channel) sb.removeChannel(channel);
    };
  }, [id]);

  const current = id && detail?.claim?.id === id ? detail : null;
  const disconnected = Boolean(id && failure?.id === id);
  return {
    detail: disconnected && current?.claim.state === "REVIEW_PENDING"
      ? { ...current, approval_check_failed: true, allowed_resolutions: [] } : current,
    disconnected,
    notFound: Boolean(id && failure?.id === id && failure.missing),
  };
}

export function useClaimDetail(id: string | null): ClaimDetail | null {
  return useLiveClaim(id).detail;
}

export function useAgentHealth() {
  const [status, setStatus] = useState<"connecting" | "gemini" | "offline" | "unavailable">("connecting");
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const health = await agent.health();
        if (active) setStatus(health.gemini_configured ? "gemini" : "offline");
      } catch {
        if (active) setStatus("unavailable");
      }
    };
    void refresh();
    const poll = setInterval(refresh, 15000);
    window.addEventListener("online", refresh);
    return () => {
      active = false;
      clearInterval(poll);
      window.removeEventListener("online", refresh);
    };
  }, []);
  return status;
}

/** Live approval inbox. Realtime on the approvals table + slow poll backstop. */
export function useApprovals() {
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [disconnected, setDisconnected] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(() => {
    const request = ++sequence.current;
    agent.approvals().then((items) => {
      if (request !== sequence.current) return;
      setApprovals(items);
      setDisconnected(false);
    }).catch(() => { if (request === sequence.current) setDisconnected(true); });
  }, []);

  useEffect(() => {
    refresh();
    const poll = setInterval(refresh, 3000);
    const sb = getSupabase();
    const channel = sb
      ?.channel("approvals-inbox")
      .on("postgres_changes", { event: "*", schema: "public", table: "approvals" }, refresh)
      .subscribe();
    return () => {
      clearInterval(poll);
      if (sb && channel) sb.removeChannel(channel);
    };
  }, [refresh]);

  return { approvals, disconnected, refresh };
}

/** Live analytics KPIs (polled). */
export function useAnalytics(): Record<string, unknown> | null {
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    const refresh = () => agent.analytics().then(setData).catch(() => {});
    refresh();
    const poll = setInterval(refresh, 4000);
    return () => clearInterval(poll);
  }, []);
  return data;
}

/** Global live event stream across all claims — the Agent Console. */
export function useGlobalEvents(): GlobalEvent[] {
  const [events, setEvents] = useState<GlobalEvent[]>([]);
  const refresh = useCallback(() => {
    agent.events().then(setEvents).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    const poll = setInterval(refresh, 2500);
    const sb = getSupabase();
    const channel = sb
      ?.channel("agent-console")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "claim_events" }, refresh)
      .subscribe();
    return () => {
      clearInterval(poll);
      if (sb && channel) sb.removeChannel(channel);
    };
  }, [refresh]);

  return events;
}
