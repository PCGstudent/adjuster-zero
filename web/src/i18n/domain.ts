// Accessors for the shared `domain` vocabulary. They resolve a backend code (event
// type, tool name, …) to its localized label, returning the raw code when no label
// exists so an unseen code degrades gracefully instead of showing a dotted key.
import type { TFunc, TKey } from "./types";

export function eventLabel(t: TFunc, type: string): string {
  const key = `domain.event.${type}` as TKey;
  const value = t(key);
  return value === key ? type : value;
}

export function toolLabel(t: TFunc, tool: string): string {
  const key = `domain.tool.${tool}` as TKey;
  const value = t(key);
  return value === key ? tool : value;
}

export function skipReason(t: TFunc, tool: string): string {
  const key = `domain.skip.${tool}` as TKey;
  const value = t(key);
  return value === key ? "" : value;
}

export function actorLabel(t: TFunc, actor: string): string {
  const key = `domain.actor.${actor}` as TKey;
  const value = t(key);
  return value === key ? actor : value;
}
