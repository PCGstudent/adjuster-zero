// Structural data for the Academy learning hub. Pure module: ids, ordering, and
// non-prose metadata ONLY. All human-facing prose lives in the i18n dictionary
// fragment (src/i18n/ns/academy.ts) and is resolved via t(`academy.<…>`).
//
// The id unions below are exported so callers can build template-literal i18n keys
// like t(`academy.steps.${id}.title`) and have tsc check them against TKey.
//
// Short codes are kept verbatim across both languages (W1..W5, R-00..R-99, state
// codes, tool names, tier codes T0/T1/T2) — they are identifiers, not prose.

/* ------------------------------------------------------------------ actors */

// Actor tags color-code "who acts" at each step. The legend prose is in the
// dictionary (academy.actors.<id>); the color class is presentation metadata.
export type ActorId = "det" | "lite" | "flash" | "rag" | "human";

export const ACTOR_ORDER: readonly ActorId[] = ["det", "lite", "flash", "rag", "human"] as const;

export const ACTOR_CLASS: Record<ActorId, string> = {
  det: "bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/25",
  lite: "bg-indigo-500/15 text-indigo-300 ring-1 ring-inset ring-indigo-500/25",
  flash: "bg-violet-500/15 text-violet-300 ring-1 ring-inset ring-violet-500/25",
  rag: "bg-emerald-500/15 text-emerald-300 ring-1 ring-inset ring-emerald-500/25",
  human: "bg-rose-500/15 text-rose-300 ring-1 ring-inset ring-rose-500/25",
};

/* ---------------------------------------------------------------- chapters */

// The eight chapters, in render + scroll-spy order. `id` doubles as the section
// anchor (#orientation, #pipeline, …) and as the i18n key suffix.
export type ChapterId =
  | "orientation"
  | "pipeline"
  | "workflows"
  | "routing"
  | "tools"
  | "safety"
  | "stacks"
  | "glossary";

export const CHAPTERS: readonly ChapterId[] = [
  "orientation",
  "pipeline",
  "workflows",
  "routing",
  "tools",
  "safety",
  "stacks",
  "glossary",
] as const;

/* ------------------------------------------------------------------- steps */

// The 8 pipeline steps (#pipeline). `n` is the displayed number (Intake is "0"
// on purpose — it is the no-LLM normalization layer before step 1). `actors`
// drives the colored pills. Prose (title/what/guardrail) is in the dictionary.
export type StepId =
  | "intake"
  | "extract"
  | "classify"
  | "investigate"
  | "route"
  | "execute"
  | "hitl"
  | "record";

export interface StepMeta {
  id: StepId;
  n: string;
  actors: readonly ActorId[];
}

export const STEPS: readonly StepMeta[] = [
  { id: "intake", n: "0", actors: ["det"] },
  { id: "extract", n: "1", actors: ["lite"] },
  { id: "classify", n: "2", actors: ["lite"] },
  { id: "investigate", n: "3", actors: ["det", "rag", "flash", "lite"] },
  { id: "route", n: "4", actors: ["det", "flash"] },
  { id: "execute", n: "5", actors: ["det", "flash", "human"] },
  { id: "hitl", n: "6", actors: ["human", "det"] },
  { id: "record", n: "7", actors: ["det"] },
] as const;

/* ---------------------------------------------------------------- concepts */

// Concepts are reused in two chapters: #orientation (agentic, proposes) and
// #safety (repair, citations, tiers, failclosed, bounded, evals). The order
// arrays below decide which concept renders where.
export type ConceptId =
  | "agentic"
  | "proposes"
  | "repair"
  | "citations"
  | "tiers"
  | "failclosed"
  | "bounded"
  | "evals";

export const ORIENTATION_CONCEPTS: readonly ConceptId[] = ["agentic", "proposes"] as const;

export const SAFETY_CONCEPTS: readonly ConceptId[] = [
  "repair",
  "citations",
  "tiers",
  "failclosed",
  "bounded",
  "evals",
] as const;

/* --------------------------------------------------------------- workflows */

// The five workflows (#workflows). `scenarioKey` is wired here for a later phase
// that adds a live "run this scenario" launcher to each card — for now the card
// only renders t("academy.workflows.runHint") in the placeholder slot.
export type WorkflowId = "W1" | "W2" | "W3" | "W4" | "W5";

export type ScenarioKey =
  | "clean_glass"
  | "lapsed_policy"
  | "fraud_suspect"
  | "missing_docs"
  | "high_severity";

export interface WorkflowMeta {
  id: WorkflowId;
  scenarioKey: ScenarioKey;
  // The terminal state code shown as a badge — kept verbatim in both languages.
  terminal: string;
}

export const WORKFLOWS: readonly WorkflowMeta[] = [
  { id: "W1", scenarioKey: "clean_glass", terminal: "CLOSED" },
  { id: "W2", scenarioKey: "lapsed_policy", terminal: "SETTLEMENT" },
  { id: "W3", scenarioKey: "fraud_suspect", terminal: "ESCALATED" },
  { id: "W4", scenarioKey: "missing_docs", terminal: "INFO_PENDING" },
  { id: "W5", scenarioKey: "high_severity", terminal: "ESCALATED" },
] as const;

/* ----------------------------------------------------------------- routing */

// The routing rule table (#routing), first-match-wins top-down. `route` is the
// workflow(s) the rule sends to; R-06 is the only rule that calls the LLM, so it
// can resolve to W2 or W3. `llm` flags that tiebreak for a visual callout.
export type RuleId = "R-00" | "R-01" | "R-02" | "R-03" | "R-04" | "R-05" | "R-06" | "R-99";

export interface RuleMeta {
  id: RuleId;
  route: string;
  llm?: boolean;
}

export const RULES: readonly RuleMeta[] = [
  { id: "R-00", route: "W3" },
  { id: "R-01", route: "W4" },
  { id: "R-02", route: "W2" },
  { id: "R-03", route: "W1" },
  { id: "R-04", route: "W3" },
  { id: "R-05", route: "W5" },
  { id: "R-06", route: "W2/W3", llm: true },
  { id: "R-99", route: "W2" },
] as const;

/* ------------------------------------------------------------------- tools */

// The 14 tools grouped by risk tier (#tools). Tier is structural: T0 read-only,
// T1 reversible writes, T2 money / external comms. Tool names stay verbatim.
export type TierId = "T0" | "T1" | "T2";

export type ToolId =
  // T0 — read-only
  | "policy_lookup"
  | "coverage_check"
  | "guideline_search"
  | "repair_cost_estimator"
  | "claim_history"
  | "duplicate_claim_check"
  | "fraud_signal_scan"
  | "weather_event_verify"
  | "sanctions_watchlist_check"
  // T1 — reversible writes
  | "reserve_set"
  | "document_request_create"
  | "escalate_to_human"
  // T2 — payment & external comms
  | "payment_execute"
  | "customer_comm_send";

export interface TierGroup {
  tier: TierId;
  tools: readonly ToolId[];
}

export const TIER_ORDER: readonly TierId[] = ["T0", "T1", "T2"] as const;

export const TIER_CLASS: Record<TierId, string> = {
  T0: "bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/25",
  T1: "bg-amber-500/15 text-amber-300 ring-1 ring-inset ring-amber-500/25",
  T2: "bg-rose-500/15 text-rose-300 ring-1 ring-inset ring-rose-500/25",
};

export const TOOL_GROUPS: readonly TierGroup[] = [
  {
    tier: "T0",
    tools: [
      "policy_lookup",
      "coverage_check",
      "guideline_search",
      "repair_cost_estimator",
      "claim_history",
      "duplicate_claim_check",
      "fraud_signal_scan",
      "weather_event_verify",
      "sanctions_watchlist_check",
    ],
  },
  {
    tier: "T1",
    tools: ["reserve_set", "document_request_create", "escalate_to_human"],
  },
  {
    tier: "T2",
    tools: ["payment_execute", "customer_comm_send"],
  },
] as const;

/* ------------------------------------------------------------- not-allowed */

// Ordered ids for the "what the LLM may NOT do" list (#safety). Prose per id is
// in the dictionary (academy.notAllowed.<id>).
export type NotAllowedId = "sideEffect" | "routing" | "payment" | "loop" | "coverage";

export const NOT_ALLOWED: readonly NotAllowedId[] = [
  "sideEffect",
  "routing",
  "payment",
  "loop",
  "coverage",
] as const;

/* ----------------------------------------------------------------- mapping */

// The two-stacks mapping table (#stacks): production AWS ↔ live zero-cost, with
// the architecture pattern preserved across both. All three columns are prose
// (dictionary), keyed by `id`; only the row order lives here.
export type MappingId =
  | "statemachine"
  | "data"
  | "events"
  | "search"
  | "llm"
  | "observability"
  | "auth";

export const MAPPING: readonly MappingId[] = [
  "statemachine",
  "data",
  "events",
  "search",
  "llm",
  "observability",
  "auth",
] as const;

/* ---------------------------------------------------------------- glossary */

// Glossary terms (#glossary). Code-like terms (fraud_score, T0/T1/T2,
// approval_ref) stay verbatim; their `term` and `def` prose live in the
// dictionary keyed by `id`.
export type GlossaryId =
  | "fnol"
  | "peril"
  | "stp"
  | "siu"
  | "reserve"
  | "fraud_score"
  | "completeness"
  | "tiers"
  | "authrefs"
  | "claimAggregate"
  | "citationCoverage"
  | "replan";

export const GLOSSARY: readonly GlossaryId[] = [
  "fnol",
  "peril",
  "stp",
  "siu",
  "reserve",
  "fraud_score",
  "completeness",
  "tiers",
  "authrefs",
  "claimAggregate",
  "citationCoverage",
  "replan",
] as const;
