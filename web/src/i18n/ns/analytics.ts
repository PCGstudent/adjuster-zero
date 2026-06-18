export const analyticsEn = {
  title: "Analytics",
  runEvals: "Run evals",
  evals: {
    running: "Running 50 golden claims…",
    refused: "Refused: {reason}",
    result: "Route accuracy {route} · terminal {terminal} over {total} claims ({model}).",
  },
  kpi: {
    stpRate: "STP rate",
    overrideRate: "Override rate",
    costPerClaim: "Cost / claim",
    schemaViolationRate: "Schema-violation rate",
    tokensToday: "Tokens today",
  },
  funnel: {
    title: "Funnel",
  },
  calibration: {
    title: "Confidence calibration",
    empty: "Resolve approvals to populate (predicted vs. human agreement).",
    bucket: "{bucket} (n={n})",
    summary: "pred {predicted} · agree {agreement}",
  },
  rpd: {
    title: "RPD budget meter (today)",
    empty: "No LLM calls recorded today.",
    usage: "{requests} req · {tokens} tok",
  },
  toolFailures: {
    title: "Per-tool failure rate",
    empty: "No tool calls yet.",
    ratio: "{errors}/{total} ({rate})",
  },
};

export const analyticsPt: typeof analyticsEn = {
  title: "Análise",
  runEvals: "Executar avaliações",
  evals: {
    running: "A executar 50 reclamações de referência…",
    refused: "Recusado: {reason}",
    result: "Precisão de encaminhamento {route} · terminal {terminal} em {total} reclamações ({model}).",
  },
  kpi: {
    stpRate: "Taxa de STP",
    overrideRate: "Taxa de anulação",
    costPerClaim: "Custo / reclamação",
    schemaViolationRate: "Taxa de violação de esquema",
    tokensToday: "Tokens hoje",
  },
  funnel: {
    title: "Funil",
  },
  calibration: {
    title: "Calibração de confiança",
    empty: "Resolva aprovações para preencher (previsto vs. concordância humana).",
    bucket: "{bucket} (n={n})",
    summary: "prev {predicted} · concord {agreement}",
  },
  rpd: {
    title: "Medidor de orçamento RPD (hoje)",
    empty: "Nenhuma chamada ao LLM registada hoje.",
    usage: "{requests} req · {tokens} tok",
  },
  toolFailures: {
    title: "Taxa de falha por ferramenta",
    empty: "Ainda não há chamadas a ferramentas.",
    ratio: "{errors}/{total} ({rate})",
  },
};
