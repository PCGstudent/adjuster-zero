// Shared claims-domain vocabulary: human labels for the backend's event types, tool
// names, "chose not to" skip reasons, and actor roles. Keyed by the stable code so the
// same label is reused by the claim detail page, the walkthrough, and the Academy.
// Event codes contain dots (e.g. "claim.received"); they are nested here so the dotted
// lookup resolves domain.event.claim.received. Access via src/i18n/domain.ts helpers.
export const domainEn = {
  event: {
    claim: {
      received: "Claim received",
      extracted: "Fields extracted from FNOL",
      classified: "Claim classified",
      investigated: "Investigation complete",
      routed: "Routed to a workflow",
      executing: "Executing the plan",
      settled: "Settlement booked",
      closed: "Claim closed",
      parked: "Parked for review",
      document_received: "Documents received — re-triaging",
      denied: "Claim denied",
      escalated: "Escalated to a human",
    },
    approval: {
      requested: "Approval requested (paused)",
      resolved: "Approval resolved",
    },
    control: {
      degraded_mode: "Degraded mode — control unavailable",
    },
  },
  tool: {
    policy_lookup: "Looked up the policy",
    coverage_check: "Checked coverage (rules)",
    repair_cost_estimator: "Estimated repair cost",
    guideline_search: "Searched the guideline corpus",
    claim_history: "Pulled claim history",
    duplicate_claim_check: "Checked for duplicates",
    fraud_signal_scan: "Ran the fraud screen",
    weather_event_verify: "Verified the weather event",
    reserve_set: "Set the financial reserve",
    payment_execute: "Paid the claim automatically",
    customer_comm_send: "Sent/drafted a customer letter",
    document_request_create: "Requested documents",
    escalate_to_human: "Escalated to a human",
  },
  skip: {
    weather_event_verify: "peril is not weather-related",
    document_request_create: "the claim was already complete",
    escalate_to_human: "no escalation condition was met",
    payment_execute: "no settlement was authorized on this path",
    reserve_set: "no reserve was needed on this path",
  },
  actor: {
    orchestrator: "Orchestrator",
    llm: "LLM",
    tool: "Tool",
    human: "Human",
  },
};

export const domainPt: typeof domainEn = {
  event: {
    claim: {
      received: "Sinistro recebido",
      extracted: "Campos extraídos do FNOL",
      classified: "Sinistro classificado",
      investigated: "Investigação concluída",
      routed: "Encaminhado para um workflow",
      executing: "A executar o plano",
      settled: "Liquidação registada",
      closed: "Sinistro fechado",
      parked: "Em espera para revisão",
      document_received: "Documentos recebidos — a re-triar",
      denied: "Sinistro recusado",
      escalated: "Escalado para um humano",
    },
    approval: {
      requested: "Aprovação pedida (em pausa)",
      resolved: "Aprovação resolvida",
    },
    control: {
      degraded_mode: "Modo degradado — controlo indisponível",
    },
  },
  tool: {
    policy_lookup: "Consultou a apólice",
    coverage_check: "Verificou a cobertura (regras)",
    repair_cost_estimator: "Estimou o custo de reparação",
    guideline_search: "Pesquisou o corpus de diretrizes",
    claim_history: "Obteve o histórico de sinistros",
    duplicate_claim_check: "Verificou duplicados",
    fraud_signal_scan: "Correu o rastreio de fraude",
    weather_event_verify: "Verificou o evento meteorológico",
    reserve_set: "Definiu a reserva financeira",
    payment_execute: "Pagou o sinistro automaticamente",
    customer_comm_send: "Enviou/redigiu uma carta ao cliente",
    document_request_create: "Pediu documentos",
    escalate_to_human: "Escalou para um humano",
  },
  skip: {
    weather_event_verify: "o sinistro não está relacionado com meteorologia",
    document_request_create: "o sinistro já estava completo",
    escalate_to_human: "nenhuma condição de escalada foi satisfeita",
    payment_execute: "nenhum pagamento foi autorizado neste caminho",
    reserve_set: "não foi necessária reserva neste caminho",
  },
  actor: {
    orchestrator: "Orquestrador",
    llm: "LLM",
    tool: "Ferramenta",
    human: "Humano",
  },
};
