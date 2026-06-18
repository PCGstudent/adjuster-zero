import type { en } from "./en";

export type Lang = "en" | "pt";

// The dictionary shape is derived from the English source. Because `en` is declared
// without `as const`, leaves are `string` and any locale typed `: Dictionary` must
// provide every key (missing/typo'd keys become a `tsc` error — see pt.ts).
export type Dictionary = typeof en;

// Flatten the nested dictionary into the union of dotted key paths, e.g.
// "landing.scenarios.settle.title". Leaves are strings; everything else recurses.
export type FlattenKeys<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string
    ? `${Prefix}${K}`
    : FlattenKeys<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

export type TKey = FlattenKeys<Dictionary>;

export type TVars = Record<string, string | number>;
export type TFunc = (key: TKey, vars?: TVars) => string;
