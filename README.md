# Adjuster Zero

Adjuster Zero is a proof of concept for processing insurance claims. In the live
studio you can edit a loss report or submit a damage photo, watch the model
interpret it and compare the resulting decisions. The insurance records,
payments and customer communications in the demonstration are synthetic.

Gemini extracts the facts, classifies the loss, assesses the narrative and
grounds its coverage assessment in retrieved guidelines. LangGraph orchestrates
the tools and five workflows. Rule R-06 delegates an ambiguous fraud signal to
Gemini to choose between human adjudication and fraud investigation. Payment
requires a recorded policy gate or a human approval.

Live Flow uses a three-agent team by default when Gemini is available. Coverage
and Investigation run in parallel. Each selects a permitted tool and cites its
findings. The claims manager receives both reports and can ask where the vehicle
was during a hailstorm. Answering resumes the same claim. Select an agent in the
decision trace to inspect its calls, sources and handoff. Open Evaluation to see
the checks for that claim. Classic flow is also available for written reports
offline and for comparing the original orchestration.

## Run the live studio

With the dependencies installed (`uv sync --frozen` in `agent` and `npm ci` in
`web`) and `GEMINI_API_KEY` in the root `.env`, run this at the repository root.

```sh
python scripts/demo.py
```

Open [the live studio](http://127.0.0.1:3004/flow). The launcher builds the
production UI and starts a loopback-only agent. Keep it running to retain local
cases and their checkpoints. Select a step in the decision trace to inspect its
rules, tool calls and retrieved passages. Each recorded Gemini call exposes its
system instruction, message and response. The claim ID opens a reusable link to
that run. The guide includes an editable walkthrough and the repeatable Gemini
test suite. [Demo guide](docs/demo-script.md)

The [agent evaluation room](http://127.0.0.1:3004/evaluations) runs the
three-agent claims team on synthetic reference cases. Inspect each specialist's
tool selections and handoffs, verify financial gates, and compare the model
judge with a recorded human review. The suite also exercises repeatability,
counterfactuals and seeded failures. [Evaluation methods and demo cases](docs/avaliacao-agentes.md)

## Stack and deployment options

| Layer | Choice |
|---|---|
| Agent service | Python 3.12 · FastAPI · **LangGraph** (`PostgresSaver`) · Cloud Run (scale-to-zero) |
| LLM | Gemini `2.5-flash-lite` (default) / `2.5-flash` (plan, R-06 tiebreak, letters) via `google-genai` |
| Data | Supabase Postgres · pgvector · pg_cron · Auth (RLS) · Realtime · Storage |
| Web | Next.js 15 · Tailwind · shadcn/ui · Vercel Hobby |
| Observability | LangSmith (env-gated) + our own decision log |
| CI / cron | GitHub Actions (lint, tests, weekly evals, daily keep-alive) |

The AWS "production profile" (Part 5 of the blueprint) and the **AWS↔zero-cost
mapping table** are documented in `docs/` — the same patterns, two
implementations.

## Repository layout

```
/agent   FastAPI + LangGraph service (uv project)
/web     Next.js dashboard + showroom
/db      SQL migrations (numbered), seeds, RLS, guidelines
/evals   golden claim set + runner + reports
/docs    blueprint.md, zero-cost-plan.md, DECISIONS.md, deploy.md
```

## Quick start (local)

```bash
# 1. Apply the DB schema to your Supabase project — see db/README.md
# 2. Copy env template and fill in keys (never commit .env)
cp .env.example .env
cp .env.example web/.env.local

# 3. Agent (http://localhost:8080)
cd agent && uv sync --extra dev && uv run uvicorn adjuster_zero.main:app --reload --port 8080

# 4. Web (http://localhost:3000)
cd web && npm install && npm run dev
```

Tests / lint / typecheck: `make test`, `make lint`, `make typecheck`
(or run the underlying `uv run …` / `npm run …` commands on Windows).

## What the LLM is **NOT** allowed to do

- Trigger any side effect directly (its output is always validated data first).
- Override an obligatory route. A versioned rule function applies routing
  gates. R-06 permits a model choice between W2 and W3. On discretionary hail
  cases, the team can ask one targeted exposure question under R-TEAM-CLARIFY.
  An uncertain answer can require a human review before any settlement.
- Execute a payment or send a customer comm without a structural gate
  (`approval_ref` / `policy_gate_ref`) — the ungated call is unrepresentable.
- Loop unbounded: max 2 replans and a per-claim token budget, enforced by the
  executor; exhaustion escalates to a human.

## Five workflows

| ID | Workflow | Terminal | Human touch |
|---|---|---|---|
| W1 | Straight-through processing | CLOSED (auto-paid) | none — tier-0 policy gate |
| W2 | Standard adjudication | CLOSED, DENIED or ESCALATED | approve, modify a proposed payment or reject the proposal |
| W3 | Fraud investigation (SIU) | ESCALATED | human-led; **no payment edge** |
| W4 | Information request loop | INFO_PENDING, then re-triage on new facts | claimant supplies missing information |
| W5 | High-severity escalation | ESCALATED with packet | human-led, agent prepares |

## AWS ↔ zero-cost mapping (same patterns, two stacks)

| Production profile (AWS) | Zero-cost profile (live) | Pattern preserved |
|---|---|---|
| Step Functions + `waitForTaskToken` | LangGraph + PostgresSaver + `interrupt()` | durable state machine, HITL |
| DynamoDB single-table | Supabase Postgres (relational schema) | decisions/tools/approvals as first-class entities |
| SQS + DLQ | Postgres queue / safe-fail tool envelope | decoupling, poison isolation |
| EventBridge bus | `claim_events` + Supabase Realtime | event-sourcing, live cockpit |
| EventBridge Scheduler | `pg_cron` + GitHub Actions cron | 72h reminders, SLA timers |
| OpenSearch | pgvector (hybrid FTS + kNN) | RAG with citations |
| Bedrock | Gemini (`response_schema` = schema validation) | typed outputs, one repair |
| CloudWatch + X-Ray | LangSmith (env-gated) + our decision log | end-to-end `trace_id` |
| Cognito | Supabase Auth + RLS (viewer/operator) | auth, roles |
| S3 | Supabase Storage | FNOL documents |

## KPIs (synthetic book targets)

STP rate 35–45% · cycle time < 5 min (W1 < 2 min) · override rate < 10% ·
**unauthorized payments = 0, structurally** · schema-violation rate < 3% ·
cost/claim < $0.10 · eval pass rate > 92%.

## Cost report

Real infrastructure + LLM cost of the last month: **€0.00** (within free tiers).
A €1 GCP budget alert is configured; the bill is exported here each month.

## Apply / run / deploy

- DB schema: `db/migrations/00{1..4}_*.sql` via the Supabase SQL editor (`db/README.md`).
- Guideline RAG (prod): `make ingest` after `003_guidelines.sql`.
- Evals: `make evals` (offline-deterministic) or the Admin **Run evals** button (RPD-guarded).
- Deploy: `docs/deploy.md` (Cloud Run + Vercel); demo walkthrough: `docs/demo-script.md`.

## Learn how it works

- **[`docs/MANUAL.md`](docs/MANUAL.md)** — the complete manual: every phase and flow
  explained for both newcomers and engineers, with diagrams, a worked end-to-end
  example, the routing table, the tool catalogue, agentic-RAG, and the safety system.
- `docs/blueprint.md` — the full architecture spec. `docs/DECISIONS.md` — the ADR log.
- Live: the **How it works** and **Live flow** pages on the dashboard.
