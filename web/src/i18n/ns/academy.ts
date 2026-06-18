// Namespace: academy — the guided learning hub (src/app/academy/page.tsx).
// Authored WITHOUT `as const` so every leaf is typed `string` (not a string
// literal), letting academyPt hold different text while the compiler enforces
// identical keys via `academyPt: typeof academyEn`.
//
// VALUES ARE STRINGS ONLY (no arrays) — lists are modelled as keyed objects so
// the dotted-key lookup stays simple and fully typed. All structure/ordering/ids
// live in src/lib/academy-content.ts; only prose lives here.
//
// Short codes stay VERBATIM in both languages: workflow codes W1..W5, rule ids
// R-00..R-99, state codes (RECEIVED…WITHDRAWN), tool names (policy_lookup, …),
// tier codes T0/T1/T2, and proper nouns (Gemini, LangGraph, Supabase, pgvector).
export const academyEn = {
  // ----------------------------------------------------------------- header
  title: "Academy",
  subtitle:
    "A guided tour of how Adjuster Zero actually works — read top to bottom, or jump to any chapter. The LLM proposes; a deterministic state machine disposes, and every decision leaves a replayable paper trail.",
  tocLabel: "On this page",

  // ----------------------------------------------------------- chapter meta
  chapters: {
    orientation: {
      label: "Orientation",
      title: "Orientation",
      lede:
        "Two ideas explain every design choice below. Read these first and the rest of the system follows.",
    },
    pipeline: {
      label: "The pipeline",
      title: "The pipeline, phase by phase",
      lede:
        "Eight phases turn a raw claim report into a settled, denied, or escalated claim. The diagram is the map; the cards below are the legend — each lists who acts and the guardrail that keeps it honest.",
    },
    workflows: {
      label: "The workflows",
      title: "The five workflows & their outcomes",
      lede:
        "The router sends every claim down exactly one of five typed workflows. Each has a clear trigger, path, terminal state, and amount of human involvement.",
    },
    routing: {
      label: "The routing engine",
      title: "The routing engine (R-00..R-99)",
      lede:
        "Routing is a pure, unit-tested function — not a prompt. It reads typed inputs, evaluates the rule table top-down, and returns the workflow plus the rule that fired.",
    },
    tools: {
      label: "Tools & risk tiers",
      title: "14 tools across 3 risk tiers",
      lede:
        "The agent acts only through a typed tool registry. Each tool sits in a risk tier that decides what it is allowed to touch — and the dangerous tiers are gated by construction, not by prompt.",
    },
    safety: {
      label: "The safety system",
      title: "The safety system",
      lede:
        "What keeps a probabilistic component from doing something irreversible. These are the guarantees that make autonomy safe enough to ship.",
    },
    stacks: {
      label: "Two stacks",
      title: "Two stacks (AWS ↔ zero-cost)",
      lede:
        "The same architecture patterns run on a production AWS stack and on this live zero-cost stack. The pieces differ; the pattern is preserved.",
    },
    glossary: {
      label: "Glossary",
      title: "Glossary",
      lede: "The domain and architecture terms used throughout this page.",
    },
  },

  // ------------------------------------------------------------ actor legend
  actorLegendTitle: "Who acts at each step",
  actors: {
    det: "Deterministic",
    lite: "LLM · flash-lite",
    flash: "LLM · flash",
    rag: "RAG",
    human: "Human",
  },

  // ------------------------------------------------------------------ steps
  // `whatLabel` / `guardLabel` are the inline labels before each paragraph.
  whatLabel: "What happens",
  guardLabel: "Guardrail",
  steps: {
    intake: {
      title: "Intake — the FNOL arrives",
      what:
        "A First Notice of Loss comes in (email, web form, or API). The intake layer normalizes it into a Claim Aggregate (the agent's working memory), assigns a claim_id + trace_id, stores documents, and emits the first event. There is deliberately no LLM here.",
      guardrail:
        "Dumb on purpose: garbage input fails loudly before it reaches the expensive layers. Every later step carries the trace_id so one query reconstructs the whole claim.",
    },
    extract: {
      title: "Extract — text → typed fields",
      what:
        "flash-lite reads the FNOL and returns structured fields (policy number, loss date, peril, …) with a per-field confidence and a completeness score, plus a list of missing required fields.",
      guardrail:
        "The output is validated against a Pydantic schema. On a schema violation the validator errors are fed back for exactly ONE repair attempt, then the claim escalates. No silent retries, no unbounded loops.",
    },
    classify: {
      title: "Classify — line / peril / severity",
      what:
        "flash-lite classifies the claim (auto/property/injury, peril, severity 1–5, complexity, injury/attorney flags) and returns alternative labels with probabilities.",
      guardrail:
        "If the top-2 margin is small it lowers its own confidence rather than guessing. Confidence becomes a routing input — it never silently picks a label.",
    },
    investigate: {
      title: "Investigate — gather the facts (agentic RAG + fraud)",
      what:
        "The orchestrator runs read-only tools to assemble the routing inputs: policy lookup, a rules coverage pre-screen, a hybrid RAG retrieval over the guideline corpus, an LLM coverage determination grounded in the retrieved chunks (with required citations), a repair-cost estimate, claim history, exact + semantic duplicate detection, an LLM narrative-plausibility screen, a mandatory sanctions screen, and a fraud score with itemized signals.",
      guardrail:
        "This is where RAG is used the hard way — as grounding for a consequential decision, not a search box. Coverage with < 100% citation coverage is confidence-floored to 0.5 and forced to human review. If a fraud control is down, routing is capped at W2 (no straight-through).",
    },
    route: {
      title: "Route — the decision engine",
      what:
        "A pure, unit-tested function evaluates the rule table R-00..R-99 top-down over the typed inputs and business facts, with thresholds read from a versioned config row. It returns the workflow + the rule that fired. Only the ambiguous fraud band (R-06) calls the LLM to break the tie, grounded in guidelines and logged with alternatives.",
      guardrail:
        "Routing is policy, not vibes: no I/O, no clock, no randomness in the function. rule_id + config_version are recorded on every decision, so any historical routing is replayable against a new rule table before it ships.",
    },
    execute: {
      title: "Execute — the workflow runs (the state machine)",
      what:
        "The executor walks the routed workflow. W1 reserves, screens sanctions, pays via a tier-0 policy gate, drafts the settlement letter, and closes. W2 proposes a payout or a drafted denial, then pauses for a human (approve / modify / reject). W3 hands off to SIU. W4 requests documents and parks. W5 prepares a packet for a senior adjuster.",
      guardrail:
        "payment_execute cannot be constructed without an authorization carrying a policy-gate or approval reference — an ungated payment is unrepresentable. W3/W4/W5 have no payment edge at all. Max 2 replans and a per-claim token budget bound the work.",
    },
    hitl: {
      title: "Pause & resume — human-in-the-loop",
      what:
        "When a workflow needs a human, it calls interrupt(); the graph state is checkpointed to Postgres and the run stops. The approval inbox shows the request with evidence, confidence and alternatives. Resolving it resumes the graph from exactly where it paused.",
      guardrail:
        "A paused claim costs nothing and survives an agent-service restart (state lives in the checkpointer, not memory). This is the durable analogue of Step Functions waitForTaskToken. A Modify captures a structured delta + reason code — the override data behind the calibration chart.",
    },
    record: {
      title: "Record — every step is an event",
      what:
        "Each transition writes a claim_events row in the same transaction as the projection update, and each decision/tool call is a first-class persisted entity with confidence, alternatives, citations, tokens and latency. The dashboard consumes these via Supabase Realtime.",
      guardrail:
        "The event IS the transition (event-sourced). The audit trail, the live dashboard feed, and the replay/eval substrate are one mechanism, not three features.",
    },
  },

  // --------------------------------------------------------------- concepts
  concepts: {
    agentic: {
      title: "Agentic — not a RAG chatbot",
      body:
        "A RAG bot answers; it never acts, so it never needs idempotency, compensation, approval gates, or an audit trail, and its worst failure is a wrong sentence. This is an agent: it routes across five workflows, calls risk-tiered tools with real consequences, maintains durable state, pauses for humans, and conditionally moves money under audit. RAG is one subsystem among many — used as grounding for decisions, with enforced citations.",
    },
    proposes: {
      title: "The LLM proposes, the orchestrator disposes",
      body:
        "Every LLM output is Pydantic-validated data — a classification, a draft, a proposed plan. It never triggers a side effect directly. A deterministic state machine routes, gates, executes and compensates. Knowing exactly what to delegate to a probabilistic component and what to keep deterministic is the whole point.",
    },
    repair: {
      title: "Structured output, one repair, then escalate",
      body:
        "Schema-violation rate is the cheapest honest model-quality signal. Every call uses a response schema and is validated; one repair retry feeds the validator errors back; a second failure escalates. Never a third attempt.",
    },
    citations: {
      title: "Agentic RAG with enforced citations",
      body:
        "Coverage and denial determinations must cite retrieved guideline chunk IDs. A validator computes citation coverage; an uncited determinative claim is confidence-floored to 0.5, which the router turns into mandatory human review. A 'citation' to a low-relevance chunk is treated as uncited.",
    },
    tiers: {
      title: "Risk tiers, enforced by construction",
      body:
        "T0 read-only, T1 reversible writes, T2 money / external comms. A T2 payment requires an authorization object that itself requires a policy-gate or human-approval reference — so the invalid call cannot be built, not merely rejected at runtime. Safety by construction beats safety by prompt.",
    },
    failclosed: {
      title: "Fail-closed compliance & compensation",
      body:
        "If the sanctions service is unavailable, all payments are blocked globally — a stuck claim beats an unscreened payout. A failed or blocked payment triggers a compensation saga: the reserve is restored and the claim returns to human review. Payments are idempotent and reconcile before any retry.",
    },
    bounded: {
      title: "Bounded autonomy",
      body:
        "Max two replans per claim and a per-claim token budget, enforced by the executor. Budget exhaustion escalates to a human — that is correct behavior, not a failure. A runaway re-plan loop is a cost incident, so it cannot happen.",
    },
    evals: {
      title: "Evals as a gate",
      body:
        "Fifty labeled golden claims replay through the real graph and produce a route confusion matrix + pass rate. Prompt and rule changes ship behind this gate or not at all.",
    },
  },

  // --------------------------------------------------------------- workflows
  workflows: {
    triggerLabel: "Trigger",
    pathLabel: "Path",
    terminalLabel: "Terminal state",
    humanLabel: "Human touch",
    runHint: "Run this scenario — coming soon",
    launchTitle: "Run a workflow end-to-end, then step through it",
    launchHint: "Each button injects a synthetic claim and replays its real journey to the outcome.",
    W1: {
      name: "Straight-through processing (auto-pay)",
      trigger:
        "Fires (R-03) when fraud is low, severity ≤ 2, amount ≤ the auto-pay ceiling, coverage is confirmed with high confidence, and there is no injury/attorney flag.",
      path: "Reserve → sanctions screen → payment via a tier-0 policy gate → settlement letter → close.",
      human: "Zero — a hard-coded tier-0 policy gate, no human signature.",
    },
    W2: {
      name: "Standard adjudication / fast-deny",
      trigger: "Default path (R-99), a clear exclusion/inactive policy (R-02), or an R-06 tiebreak.",
      path:
        "Propose a payout or a drafted denial → PAUSE for a human (approve / modify / reject) → pay with an approval ref, or deny.",
      human: "High — a human approves, modifies, or rejects every proposal.",
    },
    W3: {
      name: "Fraud investigation (SIU)",
      trigger:
        "Watchlist hit or hard duplicate (R-00), fraud above the high threshold (R-04), or an R-06 tiebreak to fraud.",
      path:
        "Assemble a fraud-signal packet → escalate to SIU. There is NO payment edge in this workflow at all.",
      human: "Human-led investigation; the agent cannot move money here.",
    },
    W4: {
      name: "Information request loop",
      trigger: "Incomplete extraction (R-01): completeness below threshold or a required field's confidence too low.",
      path:
        "Issue a document request → park in INFO_PENDING → re-triage when documents arrive (bounded by max 2 replans) or time out.",
      human: "Zero — claimant-facing; reprioritizes automatically.",
    },
    W5: {
      name: "High-severity escalation",
      trigger: "Severity high, injury or attorney flag, a large amount, or weak coverage confidence (R-05).",
      path:
        "Prepare a senior-adjuster packet (facts, tool evidence, citations, fraud signals) → escalate.",
      human: "Human-led; the agent prepares, the senior adjuster decides.",
    },
  },

  // ----------------------------------------------------------------- routing
  routing: {
    note:
      "Evaluated top-down, first-match-wins. R-06 is the only rule that calls the LLM — and only to break a tie inside the ambiguous fraud band, grounded in guidelines and logged with alternatives.",
    colRule: "Rule",
    colRoute: "Route",
    colDecision: "Decision",
    llmBadge: "LLM tiebreak",
    rules: {
      "R-00": { decision: "Watchlist hit or hard duplicate match → straight to SIU." },
      "R-01": { decision: "Extraction incomplete (low completeness or low field confidence) → request documents." },
      "R-02": { decision: "Policy inactive or a clear exclusion → fast-deny via adjudication." },
      "R-03": { decision: "All green — low fraud, low severity, small amount, confident coverage, no flags → auto-pay." },
      "R-04": { decision: "Fraud score above the high threshold → SIU." },
      "R-05": { decision: "High severity, injury/attorney flag, large amount, or weak coverage → senior escalation." },
      "R-06": {
        decision:
          "Ambiguous fraud band — the ONLY rule that calls the LLM to break the tie, grounded in guidelines and logged with alternatives (defaults to W2).",
      },
      "R-99": { decision: "Nothing else matched → standard adjudication (the safe default)." },
    },
  },

  // ------------------------------------------------------------------- tools
  tools: {
    gateNote:
      "A T2 payment is unrepresentable without an authorization ref: payment_execute requires a PaymentAuthorization carrying a policy-gate or approval reference, so the invalid call cannot even be built.",
    tiers: {
      T0: { label: "T0 — read-only" },
      T1: { label: "T1 — reversible writes" },
      T2: { label: "T2 — payment & external comms" },
    },
    items: {
      policy_lookup: "Fetch the policy: status, coverages, deductibles.",
      coverage_check: "Rules pre-screen + RAG-grounded coverage determination with citations.",
      guideline_search: "Hybrid retrieval (BM25 + kNN) over the guideline corpus → chunk ids for citation.",
      repair_cost_estimator: "Line-item repair estimate from a parts/labor table.",
      claim_history: "Claimant's prior claims and 24-month count.",
      duplicate_claim_check: "Exact + semantic (embedding) duplicate detection.",
      fraud_signal_scan: "Combine signals into a 0–1 score with itemized evidence.",
      weather_event_verify: "Corroborate weather perils against a weather dataset.",
      sanctions_watchlist_check: "Mandatory pre-payment OFAC-style screen — fails closed if unavailable.",
      reserve_set: "Set or adjust the financial reserve.",
      document_request_create: "Open the W4 information-request loop.",
      escalate_to_human: "Create a human task with full context (the universal exit).",
      payment_execute: "Disburse the settlement — requires a PaymentAuthorization (policy-gate or approval ref); idempotent.",
      customer_comm_send: "Draft or send a customer letter; send mode requires an authorization.",
    },
  },

  // ------------------------------------------------------------- not-allowed
  notAllowedTitle: "What the LLM may NOT do",
  notAllowed: {
    sideEffect: "Trigger any side effect directly — its output is always validated data first.",
    routing: "Own routing — a pure, versioned, unit-tested rule function does (the LLM only breaks the R-06 tie, logged).",
    payment: "Execute a payment or send a customer comm without a structural gate (policy-gate or approval ref).",
    loop: "Loop unbounded — max 2 replans and a per-claim token budget, enforced by the executor.",
    coverage: "Make a coverage call without citing the guidelines that support it.",
  },

  // ----------------------------------------------------------------- mapping
  mapping: {
    colProd: "Production (AWS)",
    colLive: "Live (zero-cost)",
    colPattern: "Pattern preserved",
    rows: {
      statemachine: {
        prod: "Step Functions + waitForTaskToken",
        live: "LangGraph + PostgresSaver + interrupt()",
        pattern: "durable state machine, HITL",
      },
      data: {
        prod: "DynamoDB single-table",
        live: "Supabase Postgres (relational)",
        pattern: "decisions/tools/approvals as entities",
      },
      events: {
        prod: "EventBridge bus",
        live: "claim_events + Supabase Realtime",
        pattern: "event-sourcing, live cockpit",
      },
      search: {
        prod: "OpenSearch",
        live: "pgvector (hybrid FTS + kNN)",
        pattern: "RAG with citations",
      },
      llm: {
        prod: "Bedrock",
        live: "Gemini (response_schema = validation)",
        pattern: "typed outputs, one repair",
      },
      observability: {
        prod: "CloudWatch + X-Ray",
        live: "LangSmith + our decision log",
        pattern: "end-to-end trace_id",
      },
      auth: {
        prod: "Cognito",
        live: "Supabase Auth + RLS",
        pattern: "auth, viewer/operator roles",
      },
    },
  },

  // ---------------------------------------------------------------- glossary
  glossary: {
    fnol: { term: "FNOL", def: "First Notice of Loss — the initial claim report." },
    peril: { term: "peril", def: "The cause of loss (glass, collision, hail, theft, fire, water…)." },
    stp: { term: "STP", def: "Straight-through processing — a claim settled with zero human touch (W1)." },
    siu: { term: "SIU", def: "Special Investigations Unit — the human fraud team (W3 hands off here)." },
    reserve: { term: "reserve", def: "Money set aside to cover the expected payout." },
    fraud_score: { term: "fraud_score", def: "A 0–1 score from itemized fraud signals." },
    completeness: { term: "completeness", def: "How fully the required intake fields are present (gates W4)." },
    tiers: { term: "T0/T1/T2", def: "Risk tiers: read-only / reversible write / payment & external comms." },
    authrefs: {
      term: "approval_ref / policy_gate_ref",
      def: "The authorization references that make a payment representable — without one, payment_execute cannot be built.",
    },
    claimAggregate: {
      term: "Claim Aggregate",
      def: "The agent's working memory for a claim — a projection rebuilt from its claim_events.",
    },
    citationCoverage: {
      term: "citation coverage",
      def: "The share of a determination backed by retrieved guideline chunks; below 100% floors confidence to 0.5.",
    },
    replan: {
      term: "replan",
      def: "A bounded re-attempt of the workflow; capped at 2 per claim before the agent escalates.",
    },
  },
};

export const academyPt: typeof academyEn = {
  // ----------------------------------------------------------------- header
  title: "Academia",
  subtitle:
    "Uma visita guiada ao funcionamento real do Adjuster Zero — leia de cima a baixo ou salte para qualquer capítulo. O LLM propõe; uma máquina de estados determinística decide, e cada decisão deixa um rasto auditável e reproduzível.",
  tocLabel: "Nesta página",

  // ----------------------------------------------------------- chapter meta
  chapters: {
    orientation: {
      label: "Orientação",
      title: "Orientação",
      lede:
        "Duas ideias explicam todas as escolhas de desenho abaixo. Leia-as primeiro e o resto do sistema decorre daí.",
    },
    pipeline: {
      label: "O pipeline",
      title: "O pipeline, fase a fase",
      lede:
        "Oito fases transformam uma participação de sinistro em bruto num sinistro liquidado, recusado ou escalado. O diagrama é o mapa; os cartões abaixo são a legenda — cada um indica quem age e a salvaguarda que o mantém honesto.",
    },
    workflows: {
      label: "Os fluxos",
      title: "Os cinco fluxos e os seus desfechos",
      lede:
        "O router encaminha cada sinistro por exatamente um de cinco fluxos tipados. Cada um tem um gatilho, um percurso, um estado terminal e um grau de intervenção humana bem definidos.",
    },
    routing: {
      label: "O motor de encaminhamento",
      title: "O motor de encaminhamento (R-00..R-99)",
      lede:
        "O encaminhamento é uma função pura e testada unitariamente — não um prompt. Lê entradas tipadas, avalia a tabela de regras de cima para baixo e devolve o fluxo mais a regra que disparou.",
    },
    tools: {
      label: "Ferramentas e níveis de risco",
      title: "14 ferramentas em 3 níveis de risco",
      lede:
        "O agente age apenas através de um registo tipado de ferramentas. Cada ferramenta está num nível de risco que determina o que pode tocar — e os níveis perigosos são protegidos por construção, não por prompt.",
    },
    safety: {
      label: "O sistema de segurança",
      title: "O sistema de segurança",
      lede:
        "O que impede um componente probabilístico de fazer algo irreversível. São estas as garantias que tornam a autonomia segura o suficiente para entrar em produção.",
    },
    stacks: {
      label: "Duas stacks",
      title: "Duas stacks (AWS ↔ custo zero)",
      lede:
        "Os mesmos padrões de arquitetura correm numa stack AWS de produção e nesta stack ao vivo de custo zero. As peças mudam; o padrão mantém-se.",
    },
    glossary: {
      label: "Glossário",
      title: "Glossário",
      lede: "Os termos de domínio e de arquitetura usados ao longo desta página.",
    },
  },

  // ------------------------------------------------------------ actor legend
  actorLegendTitle: "Quem age em cada passo",
  actors: {
    det: "Determinístico",
    lite: "LLM · flash-lite",
    flash: "LLM · flash",
    rag: "RAG",
    human: "Humano",
  },

  // ------------------------------------------------------------------ steps
  whatLabel: "O que acontece",
  guardLabel: "Salvaguarda",
  steps: {
    intake: {
      title: "Receção — chega a FNOL",
      what:
        "Chega uma Participação Inicial de Sinistro (por e-mail, formulário web ou API). A camada de receção normaliza-a num Agregado de Sinistro (a memória de trabalho do agente), atribui um claim_id + trace_id, guarda os documentos e emite o primeiro evento. Aqui não há, deliberadamente, qualquer LLM.",
      guardrail:
        "Burro de propósito: entradas defeituosas falham de forma ruidosa antes de chegarem às camadas dispendiosas. Cada passo seguinte transporta o trace_id, para que uma única consulta reconstrua todo o sinistro.",
    },
    extract: {
      title: "Extração — texto → campos tipados",
      what:
        "O flash-lite lê a FNOL e devolve campos estruturados (número de apólice, data do sinistro, perigo, …) com uma confiança por campo e uma pontuação de completude, mais uma lista dos campos obrigatórios em falta.",
      guardrail:
        "A saída é validada contra um schema Pydantic. Numa violação de schema, os erros do validador são reenviados para exatamente UMA tentativa de reparação e, depois, o sinistro é escalado. Sem reenvios silenciosos, sem ciclos sem fim.",
    },
    classify: {
      title: "Classificação — ramo / perigo / severidade",
      what:
        "O flash-lite classifica o sinistro (automóvel/património/danos corporais, perigo, severidade 1–5, complexidade, sinalizadores de lesão/advogado) e devolve rótulos alternativos com probabilidades.",
      guardrail:
        "Se a margem entre os dois rótulos mais prováveis for pequena, baixa a sua própria confiança em vez de adivinhar. A confiança torna-se uma entrada de encaminhamento — nunca escolhe um rótulo em silêncio.",
    },
    investigate: {
      title: "Investigação — reunir os factos (RAG agêntico + fraude)",
      what:
        "O orquestrador executa ferramentas só de leitura para reunir as entradas de encaminhamento: consulta da apólice, uma pré-triagem de cobertura por regras, uma recuperação híbrida RAG sobre o corpus de diretrizes, uma determinação de cobertura por LLM ancorada nos excertos recuperados (com citações obrigatórias), uma estimativa de custo de reparação, o histórico de sinistros, deteção de duplicados exatos + semânticos, uma triagem de plausibilidade da narrativa por LLM, uma triagem de sanções obrigatória e uma pontuação de fraude com sinais discriminados.",
      guardrail:
        "É aqui que o RAG é usado a sério — como ancoragem de uma decisão consequente, não como uma caixa de pesquisa. Uma cobertura com cobertura de citações < 100% tem a confiança reduzida a 0,5 e é forçada a revisão humana. Se um controlo de fraude estiver em baixo, o encaminhamento é limitado a W2 (sem processamento direto).",
    },
    route: {
      title: "Encaminhamento — o motor de decisão",
      what:
        "Uma função pura e testada unitariamente avalia a tabela de regras R-00..R-99 de cima para baixo sobre as entradas tipadas e os factos de negócio, com limiares lidos de uma linha de config versionada. Devolve o fluxo + a regra que disparou. Só a banda de fraude ambígua (R-06) chama o LLM para desempatar, ancorada em diretrizes e registada com alternativas.",
      guardrail:
        "O encaminhamento é política, não intuição: sem I/O, sem relógio, sem aleatoriedade na função. O rule_id + config_version ficam registados em cada decisão, para que qualquer encaminhamento histórico seja reproduzível contra uma nova tabela de regras antes de esta entrar em produção.",
    },
    execute: {
      title: "Execução — o fluxo corre (a máquina de estados)",
      what:
        "O executor percorre o fluxo encaminhado. O W1 reserva, faz a triagem de sanções, paga através de uma comporta de política de nível 0, redige a carta de liquidação e fecha. O W2 propõe um pagamento ou uma recusa redigida e, depois, pausa para um humano (aprovar / modificar / rejeitar). O W3 entrega à SIU. O W4 pede documentos e estaciona. O W5 prepara um dossiê para um perito sénior.",
      guardrail:
        "O payment_execute não pode ser construído sem uma autorização que transporte uma referência de comporta de política ou de aprovação — um pagamento sem comporta é irrepresentável. O W3/W4/W5 não têm sequer aresta de pagamento. No máximo 2 replaneamentos e um orçamento de tokens por sinistro limitam o trabalho.",
    },
    hitl: {
      title: "Pausar e retomar — humano no circuito",
      what:
        "Quando um fluxo precisa de um humano, chama interrupt(); o estado do grafo é gravado em checkpoint no Postgres e a execução para. A caixa de aprovações mostra o pedido com as evidências, a confiança e as alternativas. Resolvê-lo retoma o grafo exatamente onde pausou.",
      guardrail:
        "Um sinistro em pausa não custa nada e sobrevive a um reinício do serviço do agente (o estado vive no checkpointer, não na memória). É o equivalente durável do waitForTaskToken das Step Functions. Um Modificar capta um delta estruturado + um código de motivo — os dados de override por detrás do gráfico de calibração.",
    },
    record: {
      title: "Registo — cada passo é um evento",
      what:
        "Cada transição escreve uma linha em claim_events na mesma transação que a atualização da projeção, e cada decisão/chamada de ferramenta é uma entidade persistida de primeira classe, com confiança, alternativas, citações, tokens e latência. O painel consome-as através do Supabase Realtime.",
      guardrail:
        "O evento É a transição (event-sourced). O rasto de auditoria, o fluxo ao vivo do painel e o substrato de reprodução/avaliação são um único mecanismo, não três funcionalidades.",
    },
  },

  // --------------------------------------------------------------- concepts
  concepts: {
    agentic: {
      title: "Agêntico — não um chatbot RAG",
      body:
        "Um bot RAG responde; nunca age, por isso nunca precisa de idempotência, compensação, comportas de aprovação ou rasto de auditoria, e a sua pior falha é uma frase errada. Isto é um agente: encaminha por cinco fluxos, chama ferramentas com níveis de risco e consequências reais, mantém estado durável, pausa para humanos e, sob condições, move dinheiro sob auditoria. O RAG é um subsistema entre vários — usado como ancoragem de decisões, com citações obrigatórias.",
    },
    proposes: {
      title: "O LLM propõe, o orquestrador decide",
      body:
        "Cada saída do LLM é dado validado por Pydantic — uma classificação, um rascunho, um plano proposto. Nunca desencadeia diretamente um efeito secundário. Uma máquina de estados determinística encaminha, protege, executa e compensa. Saber exatamente o que delegar a um componente probabilístico e o que manter determinístico é o cerne de tudo.",
    },
    repair: {
      title: "Saída estruturada, uma reparação, depois escalar",
      body:
        "A taxa de violação de schema é o sinal honesto mais barato da qualidade do modelo. Cada chamada usa um schema de resposta e é validada; uma tentativa de reparação reenvia os erros do validador; uma segunda falha escala. Nunca uma terceira tentativa.",
    },
    citations: {
      title: "RAG agêntico com citações obrigatórias",
      body:
        "As determinações de cobertura e de recusa têm de citar os IDs dos excertos de diretrizes recuperados. Um validador calcula a cobertura de citações; uma afirmação determinante sem citação tem a confiança reduzida a 0,5, o que o router converte em revisão humana obrigatória. Uma 'citação' de um excerto de baixa relevância é tratada como não citada.",
    },
    tiers: {
      title: "Níveis de risco, garantidos por construção",
      body:
        "T0 só de leitura, T1 escritas reversíveis, T2 dinheiro / comunicações externas. Um pagamento T2 exige um objeto de autorização que, por sua vez, exige uma referência de comporta de política ou de aprovação humana — pelo que a chamada inválida não pode ser construída, não é apenas rejeitada em tempo de execução. Segurança por construção vence segurança por prompt.",
    },
    failclosed: {
      title: "Conformidade fail-closed e compensação",
      body:
        "Se o serviço de sanções estiver indisponível, todos os pagamentos são bloqueados globalmente — um sinistro preso é melhor do que um pagamento sem triagem. Um pagamento falhado ou bloqueado desencadeia uma saga de compensação: a reserva é reposta e o sinistro regressa a revisão humana. Os pagamentos são idempotentes e reconciliam antes de qualquer reenvio.",
    },
    bounded: {
      title: "Autonomia limitada",
      body:
        "No máximo dois replaneamentos por sinistro e um orçamento de tokens por sinistro, impostos pelo executor. O esgotamento do orçamento escala para um humano — isso é comportamento correto, não uma falha. Um ciclo de replaneamento desenfreado é um incidente de custo, por isso não pode acontecer.",
    },
    evals: {
      title: "Avaliações como porta de controlo",
      body:
        "Cinquenta sinistros-padrão rotulados são reproduzidos pelo grafo real e produzem uma matriz de confusão de encaminhamento + uma taxa de aprovação. As alterações de prompt e de regras entram em produção atrás desta porta, ou não entram de todo.",
    },
  },

  // --------------------------------------------------------------- workflows
  workflows: {
    triggerLabel: "Gatilho",
    pathLabel: "Percurso",
    terminalLabel: "Estado terminal",
    humanLabel: "Intervenção humana",
    runHint: "Executar este cenário — em breve",
    launchTitle: "Corre um workflow de ponta a ponta e depois percorre-o",
    launchHint: "Cada botão injeta um sinistro sintético e reproduz a sua jornada real até ao desfecho.",
    W1: {
      name: "Processamento direto (pagamento automático)",
      trigger:
        "Dispara (R-03) quando a fraude é baixa, a severidade ≤ 2, o montante ≤ o teto de pagamento automático, a cobertura está confirmada com confiança elevada e não há sinalizador de lesão/advogado.",
      path: "Reservar → triagem de sanções → pagamento via comporta de política de nível 0 → carta de liquidação → fechar.",
      human: "Zero — uma comporta de política de nível 0 codificada, sem assinatura humana.",
    },
    W2: {
      name: "Adjudicação padrão / recusa rápida",
      trigger: "Percurso por defeito (R-99), uma exclusão clara/apólice inativa (R-02) ou um desempate R-06.",
      path:
        "Propor um pagamento ou uma recusa redigida → PAUSAR para um humano (aprovar / modificar / rejeitar) → pagar com uma referência de aprovação, ou recusar.",
      human: "Elevada — um humano aprova, modifica ou rejeita cada proposta.",
    },
    W3: {
      name: "Investigação de fraude (SIU)",
      trigger:
        "Correspondência em lista de vigilância ou duplicado exato (R-00), fraude acima do limiar elevado (R-04) ou um desempate R-06 para fraude.",
      path:
        "Reunir um dossiê de sinais de fraude → escalar para a SIU. Neste fluxo não existe qualquer aresta de pagamento.",
      human: "Investigação conduzida por humanos; aqui o agente não pode mover dinheiro.",
    },
    W4: {
      name: "Ciclo de pedido de informação",
      trigger: "Extração incompleta (R-01): completude abaixo do limiar ou confiança de um campo obrigatório demasiado baixa.",
      path:
        "Emitir um pedido de documentos → estacionar em INFO_PENDING → re-triar quando os documentos chegarem (limitado a no máximo 2 replaneamentos) ou expirar.",
      human: "Zero — virado para o participante; reprioriza automaticamente.",
    },
    W5: {
      name: "Escalada de alta severidade",
      trigger: "Severidade elevada, sinalizador de lesão ou advogado, montante avultado ou confiança de cobertura fraca (R-05).",
      path:
        "Preparar um dossiê para perito sénior (factos, evidência das ferramentas, citações, sinais de fraude) → escalar.",
      human: "Conduzido por humanos; o agente prepara, o perito sénior decide.",
    },
  },

  // ----------------------------------------------------------------- routing
  routing: {
    note:
      "Avaliada de cima para baixo, ganha a primeira correspondência. A R-06 é a única regra que chama o LLM — e apenas para desempatar dentro da banda de fraude ambígua, ancorada em diretrizes e registada com alternativas.",
    colRule: "Regra",
    colRoute: "Destino",
    colDecision: "Decisão",
    llmBadge: "Desempate LLM",
    rules: {
      "R-00": { decision: "Correspondência em lista de vigilância ou duplicado exato → diretamente para a SIU." },
      "R-01": { decision: "Extração incompleta (completude baixa ou confiança de campo baixa) → pedir documentos." },
      "R-02": { decision: "Apólice inativa ou exclusão clara → recusa rápida por adjudicação." },
      "R-03": { decision: "Tudo verde — fraude baixa, severidade baixa, montante pequeno, cobertura confiante, sem sinalizadores → pagamento automático." },
      "R-04": { decision: "Pontuação de fraude acima do limiar elevado → SIU." },
      "R-05": { decision: "Severidade elevada, sinalizador de lesão/advogado, montante avultado ou cobertura fraca → escalada para sénior." },
      "R-06": {
        decision:
          "Banda de fraude ambígua — a ÚNICA regra que chama o LLM para desempatar, ancorada em diretrizes e registada com alternativas (por defeito vai para W2).",
      },
      "R-99": { decision: "Nada mais correspondeu → adjudicação padrão (o destino seguro por defeito)." },
    },
  },

  // ------------------------------------------------------------------- tools
  tools: {
    gateNote:
      "Um pagamento T2 é irrepresentável sem uma referência de autorização: o payment_execute exige uma PaymentAuthorization que transporte uma referência de comporta de política ou de aprovação, pelo que a chamada inválida nem sequer pode ser construída.",
    tiers: {
      T0: { label: "T0 — só de leitura" },
      T1: { label: "T1 — escritas reversíveis" },
      T2: { label: "T2 — pagamento e comunicações externas" },
    },
    items: {
      policy_lookup: "Obter a apólice: estado, coberturas, franquias.",
      coverage_check: "Pré-triagem por regras + determinação de cobertura ancorada em RAG com citações.",
      guideline_search: "Recuperação híbrida (BM25 + kNN) sobre o corpus de diretrizes → ids de excertos para citação.",
      repair_cost_estimator: "Estimativa de reparação por linha a partir de uma tabela de peças/mão de obra.",
      claim_history: "Sinistros anteriores do participante e contagem dos últimos 24 meses.",
      duplicate_claim_check: "Deteção de duplicados exatos + semânticos (por embedding).",
      fraud_signal_scan: "Combinar sinais numa pontuação 0–1 com evidência discriminada.",
      weather_event_verify: "Corroborar perigos meteorológicos contra um conjunto de dados meteorológicos.",
      sanctions_watchlist_check: "Triagem obrigatória pré-pagamento ao estilo OFAC — falha fechada se indisponível.",
      reserve_set: "Definir ou ajustar a reserva financeira.",
      document_request_create: "Abrir o ciclo de pedido de informação do W4.",
      escalate_to_human: "Criar uma tarefa humana com todo o contexto (a saída universal).",
      payment_execute: "Desembolsar a liquidação — exige uma PaymentAuthorization (referência de comporta de política ou de aprovação); idempotente.",
      customer_comm_send: "Redigir ou enviar uma carta ao cliente; o modo de envio exige uma autorização.",
    },
  },

  // ------------------------------------------------------------- not-allowed
  notAllowedTitle: "O que o LLM NÃO pode fazer",
  notAllowed: {
    sideEffect: "Desencadear diretamente qualquer efeito secundário — a sua saída é sempre, primeiro, dado validado.",
    routing: "Ser dono do encaminhamento — isso cabe a uma função de regras pura, versionada e testada unitariamente (o LLM só desempata a R-06, registado).",
    payment: "Executar um pagamento ou enviar uma comunicação ao cliente sem uma comporta estrutural (referência de comporta de política ou de aprovação).",
    loop: "Entrar em ciclo sem fim — no máximo 2 replaneamentos e um orçamento de tokens por sinistro, impostos pelo executor.",
    coverage: "Tomar uma decisão de cobertura sem citar as diretrizes que a sustentam.",
  },

  // ----------------------------------------------------------------- mapping
  mapping: {
    colProd: "Produção (AWS)",
    colLive: "Ao vivo (custo zero)",
    colPattern: "Padrão preservado",
    rows: {
      statemachine: {
        prod: "Step Functions + waitForTaskToken",
        live: "LangGraph + PostgresSaver + interrupt()",
        pattern: "máquina de estados durável, HITL",
      },
      data: {
        prod: "DynamoDB single-table",
        live: "Supabase Postgres (relacional)",
        pattern: "decisões/ferramentas/aprovações como entidades",
      },
      events: {
        prod: "Barramento EventBridge",
        live: "claim_events + Supabase Realtime",
        pattern: "event-sourcing, cockpit ao vivo",
      },
      search: {
        prod: "OpenSearch",
        live: "pgvector (FTS híbrido + kNN)",
        pattern: "RAG com citações",
      },
      llm: {
        prod: "Bedrock",
        live: "Gemini (response_schema = validação)",
        pattern: "saídas tipadas, uma reparação",
      },
      observability: {
        prod: "CloudWatch + X-Ray",
        live: "LangSmith + o nosso registo de decisões",
        pattern: "trace_id ponta a ponta",
      },
      auth: {
        prod: "Cognito",
        live: "Supabase Auth + RLS",
        pattern: "autenticação, papéis viewer/operator",
      },
    },
  },

  // ---------------------------------------------------------------- glossary
  glossary: {
    fnol: { term: "FNOL", def: "First Notice of Loss (Participação Inicial de Sinistro) — o relato inicial do sinistro." },
    peril: { term: "perigo", def: "A causa do sinistro (vidro, colisão, granizo, furto, incêndio, água…)." },
    stp: { term: "STP", def: "Processamento direto — um sinistro liquidado sem qualquer intervenção humana (W1)." },
    siu: { term: "SIU", def: "Special Investigations Unit — a equipa humana de fraude (o W3 entrega aqui)." },
    reserve: { term: "reserva", def: "Dinheiro posto de parte para cobrir o pagamento esperado." },
    fraud_score: { term: "fraud_score", def: "Uma pontuação 0–1 a partir de sinais de fraude discriminados." },
    completeness: { term: "completude", def: "Quão completos estão os campos obrigatórios da receção (controla o W4)." },
    tiers: { term: "T0/T1/T2", def: "Níveis de risco: só de leitura / escrita reversível / pagamento e comunicações externas." },
    authrefs: {
      term: "approval_ref / policy_gate_ref",
      def: "As referências de autorização que tornam um pagamento representável — sem uma, o payment_execute não pode ser construído.",
    },
    claimAggregate: {
      term: "Agregado de Sinistro",
      def: "A memória de trabalho do agente para um sinistro — uma projeção reconstruída a partir dos seus claim_events.",
    },
    citationCoverage: {
      term: "cobertura de citações",
      def: "A fração de uma determinação suportada por excertos de diretrizes recuperados; abaixo de 100% reduz a confiança a 0,5.",
    },
    replan: {
      term: "replaneamento",
      def: "Uma nova tentativa limitada do fluxo; limitada a 2 por sinistro antes de o agente escalar.",
    },
  },
};
