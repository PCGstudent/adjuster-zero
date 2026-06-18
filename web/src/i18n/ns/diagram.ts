// Captions for the live FlowDiagram SVG. Codes (W1..W5, CLOSED, INFO_PENDING,
// R-00..99) stay verbatim; surrounding words and proper nouns (Gemini, Supabase,
// pgvector) are kept/translated as appropriate.
export const diagramEn = {
  pipe: {
    input: { label: "FNOL message", sub: "your text" },
    intake: { label: "Intake", sub: "normalize" },
    extract: { label: "Extract", sub: "Gemini" },
    classify: { label: "Classify", sub: "Gemini" },
    investigate: { label: "Investigate", sub: "tools · RAG" },
    route: { label: "Router", sub: "rules R-00..99" },
  },
  lane: {
    W1: { label: "W1 · STP", term: "CLOSED · paid" },
    W2: { label: "W2 · adjudicate", term: "REVIEW → DENIED/SETTLED" },
    W3: { label: "W3 · fraud (SIU)", term: "ESCALATED · no payment" },
    W4: { label: "W4 · info request", term: "INFO_PENDING" },
    W5: { label: "W5 · high-severity", term: "ESCALATED · senior" },
  },
  infra: {
    gemini: { label: "Gemini", sub: "flash-lite / flash" },
    supabase: { label: "Supabase", sub: "events · checkpoints" },
    registry: { label: "Tool registry", sub: "schema · risk tiers" },
    pgvector: { label: "pgvector", sub: "guideline RAG" },
  },
  orchestrated: "Orchestrated services (the agent calls these; they never call it):",
};

export const diagramPt: typeof diagramEn = {
  pipe: {
    input: { label: "Mensagem FNOL", sub: "o teu texto" },
    intake: { label: "Receção", sub: "normalizar" },
    extract: { label: "Extrair", sub: "Gemini" },
    classify: { label: "Classificar", sub: "Gemini" },
    investigate: { label: "Investigar", sub: "ferramentas · RAG" },
    route: { label: "Router", sub: "regras R-00..99" },
  },
  lane: {
    W1: { label: "W1 · STP", term: "CLOSED · pago" },
    W2: { label: "W2 · adjudicar", term: "REVIEW → DENIED/SETTLED" },
    W3: { label: "W3 · fraude (SIU)", term: "ESCALATED · sem pagamento" },
    W4: { label: "W4 · pedido de info", term: "INFO_PENDING" },
    W5: { label: "W5 · alta severidade", term: "ESCALATED · sénior" },
  },
  infra: {
    gemini: { label: "Gemini", sub: "flash-lite / flash" },
    supabase: { label: "Supabase", sub: "eventos · checkpoints" },
    registry: { label: "Registo de ferramentas", sub: "schema · níveis de risco" },
    pgvector: { label: "pgvector", sub: "RAG de diretrizes" },
  },
  orchestrated: "Serviços orquestrados (o agente chama-os; eles nunca o chamam):",
};
