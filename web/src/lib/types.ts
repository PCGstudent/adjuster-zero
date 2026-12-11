export interface Claim {
  id: string;
  rule_id?: string | null;
  reason_code?: string | null;
  state: string;
  workflow: string | null;
  line: string | null;
  peril: string | null;
  severity: number | null;
  fraud_score: number | null;
  confidence: number | null;
  completeness: number | null;
  amount_est: number | null;
  reserve: number | null;
  paid: number | null;
  claimant_id: string | null;
  policy_id: string | null;
  updated_at: string;
}

export interface ClaimEvent {
  id: number;
  ts: string;
  type: string;
  actor: { kind?: string; component?: string };
  data: Record<string, unknown>;
  trace_id: string | null;
}

export interface ToolCall {
  id: number;
  ts: string;
  tool: string;
  risk_tier: number;
  args: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
  status: string;
  error_code: string | null;
  latency_ms: number | null;
  cached: boolean;
}

export interface AgentDecision {
  id: number;
  ts: string;
  decision_type: string;
  model: string | null;
  prompt?: string | null;
  system_prompt?: string | null;
  guardrails?: {
    call_id?: string;
    retrieval_tool_call_id?: string | number;
    cited_ids?: string[];
    [key: string]: unknown;
  } | null;
  output: Record<string, unknown> | null;
  confidence: number | null;
  alternatives: unknown[] | null;
  citations: unknown[] | null;
  rule_id: string | null;
  tokens_in: number | null;
  tokens_out: number | null;
  latency_ms: number | null;
}

type Resolution = "approve" | "reject" | "modify";

interface PaymentControls {
  allowed_resolutions?: Resolution[];
  payment_hold?: {
    status: string; reason?: string; evidence_quote?: string; call_id?: string; answer_disposition?: string;
    intent_status?: string; intent_quote?: string; mechanism_quote?: string;
    policy_citations?: string[]; policy_retrieval_tool_call_id?: number | null;
  } | null;
}

export interface ClaimDetail extends PaymentControls {
  claim: Claim;
  events: ClaimEvent[];
  decisions: AgentDecision[];
  tool_calls: ToolCall[];
  /** The browser could not confirm the open approval with this service. */
  approval_check_failed?: boolean;
}

export interface Scenario {
  key: string;
  title: string;
  expected_route: string | null;
}

export interface GlobalEvent {
  id: number;
  claim_id: string;
  ts: string;
  type: string;
  actor: { kind?: string; component?: string };
  data: Record<string, unknown>;
}

export interface JourneyStep {
  index: number;
  phase: string;
  actor: string;
  title: string;
  subtitle: string;
  input: { label: string; value: unknown };
  output: { label: string; value: unknown };
  explanation: string;
  meta: Record<string, unknown>;
  prompt: { system: string | null; user: string | null } | null;
}

export interface Journey {
  claim_id: string;
  final: {
    state: string | null;
    workflow: string | null;
    rule_id: string | null;
    paid: number | null;
    amount_est: number | null;
    fraud_score: number | null;
  };
  phases: { key: string; label: string; active: boolean }[];
  steps: JourneyStep[];
}

export interface Approval extends PaymentControls {
  id: string;
  claim_id: string;
  requested_action: {
    type: string;
    amount?: number;
    reason?: string;
    payee_id?: string;
    letter_body?: string;
    payout_calculation?: { coverage_limit?: number | null } | null;
  };
  risk_tier: number;
  confidence: number | null;
  status: string;
  evidence_refs?: string[];
  created_at: string;
  sla_at: string | null;
}
