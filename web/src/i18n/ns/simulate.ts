// Namespace: simulate — copy for the Policy simulator page (src/app/simulate/page.tsx).
// Authored WITHOUT `as const` so every leaf is typed `string` (not a string literal),
// letting simulatePt hold different text while the compiler enforces identical keys.
// KNOBS copy is keyed by knob id (auto_pay_ceiling, fraud_low, …); the page keeps the
// numeric config (min/max/step/def/key) and resolves label via t("simulate.knobs.<id>.label").
// Codes stay verbatim in both languages: W1..W5, "%", "$", SIU, STP, R-* threshold names.
// The intro and tip paragraphs wrap inline <strong>/<em>/<span> in the page, so they are
// split into ordered text segments here (the page composes them around the JSX elements).
export const simulateEn = {
  title: "Policy simulator",
  intro: {
    pre: "Routing is a ",
    pure: "pure, replayable function",
    mid: " of typed inputs and config thresholds. Move the thresholds and re-run the 50-claim golden set — watch the straight-through rate and the workflow mix change instantly. This is how an ops manager raises the auto-pay ceiling",
    em: " with data",
    post: ", not on faith.",
  },
  knobs: {
    auto_pay_ceiling: { label: "Auto-pay ceiling ($)" },
    fraud_low: { label: "Fraud low (STP ceiling)" },
    fraud_high: { label: "Fraud high (→ SIU)" },
    severity_stp_max: { label: "Max severity for STP" },
    coverage_conf_min: { label: "Min coverage confidence" },
  },
  simulate: "Simulate",
  resetDefaults: "reset to defaults",
  stpRate: "STP rate",
  routeAccuracy: "Route accuracy vs labels",
  goldenClaims: "Golden claims",
  workflowMix: "Workflow mix",
  tip: {
    pre: "Try raising the ceiling to ",
    amount: "$3,000",
    post: ": the collision claims jump from W2 (human approval) into W1 (auto-pay) — higher STP, but you accept more auto-paid value.",
  },
};

export const simulatePt: typeof simulateEn = {
  title: "Simulador de políticas",
  intro: {
    pre: "O encaminhamento é uma ",
    pure: "função pura e reproduzível",
    mid: " de entradas tipadas e limiares de configuração. Mova os limiares e reexecute o conjunto dourado de 50 reclamações — veja a taxa de processamento automático e a distribuição de fluxos mudarem instantaneamente. É assim que um gestor de operações aumenta o teto de pagamento automático",
    em: " com dados",
    post: ", e não por fé.",
  },
  knobs: {
    auto_pay_ceiling: { label: "Teto de pagamento automático ($)" },
    fraud_low: { label: "Fraude baixa (teto STP)" },
    fraud_high: { label: "Fraude alta (→ SIU)" },
    severity_stp_max: { label: "Gravidade máxima para STP" },
    coverage_conf_min: { label: "Confiança mínima de cobertura" },
  },
  simulate: "Simular",
  resetDefaults: "repor predefinições",
  stpRate: "Taxa STP",
  routeAccuracy: "Precisão de encaminhamento vs. etiquetas",
  goldenClaims: "Reclamações douradas",
  workflowMix: "Distribuição de fluxos",
  tip: {
    pre: "Experimente aumentar o teto para ",
    amount: "$3,000",
    post: ": as reclamações de colisão saltam de W2 (aprovação humana) para W1 (pagamento automático) — STP mais alto, mas aceita mais valor pago automaticamente.",
  },
};
