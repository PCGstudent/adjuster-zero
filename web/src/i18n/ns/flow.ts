// Namespace: flow — copy for the Live flow page (src/app/flow/page.tsx).
// Authored WITHOUT `as const` so every leaf is typed `string` (not a string literal),
// letting flowPt hold different text while the compiler enforces identical keys.
// FNOL preset BODY text is real claim narrative sent to the backend and lives in the
// page module (not here); only the human-facing preset LABELS are translated here.
// Short codes (W1..W5, POL-*, claim states, tool names) stay verbatim in both languages.
export const flowEn = {
  title: "Live flow",
  intro: "Edit the First Notice of Loss, hit <strong>Go</strong>, and watch the agent route it across the architecture in real time. The LLM proposes; the deterministic spine disposes.",
  presets: {
    glass: { label: "Clean glass (→ W1)" },
    lapsed: { label: "Lapsed policy (→ W2 deny)" },
    missing: { label: "Missing info (→ W4)" },
    fraud: { label: "Fraud suspect (→ W3)" },
  },
  fnolPlaceholder: "Describe the loss…",
  policyPlaceholder: "policy # (optional)",
  claimantPlaceholder: "claimant id (optional)",
  lossDateTitle: "Date of loss — a photo can't carry this; supply it so the claim is complete",
  lossLocationPlaceholder: "loss location",
  lossLocationTitle: "Where the loss happened — completes a photo-only claim",
  go: "Go",
  photoLabel: "or drop a photo of the damage — the agent will <em>see</em> it",
  photoHint: "Set the date & location above first — a photo shows the damage but not when or where.",
  visionSaw: "👁️ The agent saw: “{description}” (peril: {peril})",
  visionFailed: "Vision intake failed (needs the live agent with a Gemini key).",
  tip: "Tip: a valid policy (POL-88341 / POL-77120 / POL-55200 / POL-90013) lets coverage resolve; omit it and watch it route to the information-request loop.",
  injecting: "Injecting…",
  editPrompt: "Edit the FNOL and press Go.",
  fraudLabel: "fraud {score}",
  estLabel: "est ${amount}",
  infoFlow: "Information flow ({count} events)",
};

export const flowPt: typeof flowEn = {
  title: "Fluxo ao vivo",
  intro: "Edite a Participação Inicial de Sinistro, carregue em <strong>Iniciar</strong> e veja o agente encaminhá-la pela arquitetura em tempo real. O LLM propõe; a espinha determinística decide.",
  presets: {
    glass: { label: "Vidro simples (→ W1)" },
    lapsed: { label: "Apólice caducada (→ W2 recusa)" },
    missing: { label: "Informação em falta (→ W4)" },
    fraud: { label: "Suspeita de fraude (→ W3)" },
  },
  fnolPlaceholder: "Descreva o sinistro…",
  policyPlaceholder: "nº da apólice (opcional)",
  claimantPlaceholder: "id do participante (opcional)",
  lossDateTitle: "Data do sinistro — uma foto não a transporta; indique-a para que o sinistro fique completo",
  lossLocationPlaceholder: "local do sinistro",
  lossLocationTitle: "Onde ocorreu o sinistro — completa um sinistro apenas com foto",
  go: "Iniciar",
  photoLabel: "ou largue aqui uma foto dos danos — o agente vai <em>vê-la</em>",
  photoHint: "Defina primeiro a data e o local acima — uma foto mostra os danos, mas não quando nem onde.",
  visionSaw: "👁️ O agente viu: “{description}” (perigo: {peril})",
  visionFailed: "A leitura da imagem falhou (requer o agente ativo com uma chave Gemini).",
  tip: "Dica: uma apólice válida (POL-88341 / POL-77120 / POL-55200 / POL-90013) permite resolver a cobertura; omita-a e veja-a encaminhada para o ciclo de pedido de informação.",
  injecting: "A injetar…",
  editPrompt: "Edite a PIS e carregue em Iniciar.",
  fraudLabel: "fraude {score}",
  estLabel: "est {amount} $",
  infoFlow: "Fluxo de informação ({count} eventos)",
};
