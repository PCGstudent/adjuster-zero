export const queueEn = {
  intro: "Watch the agent decide, live. Inject a claim or run the guided demo.",
  inFlight: "{n} in flight (admission control)",
  storm: "Storm (25)",
  watchDemo: "Watch the guided demo",
  injectHeading: "Inject a synthetic claim",
  agentUnreachable: "Unable to reach the agent at {base}.",
  queueHeading: "Claims queue ({n})",
  table: {
    claim: "Claim",
    state: "State",
    workflow: "Workflow",
    peril: "Peril",
    amount: "Amount",
    confidence: "Conf.",
    paid: "Paid",
  },
  empty: "No claims yet — inject one above.",
  tour: {
    clean_glass: "Clean glass claim — watch rule R-03 fire and the agent auto-pay in seconds.",
    lapsed_policy:
      "Lapsed policy — the agent refuses, cites the clause, and still asks a human (durable interrupt).",
    fraud_suspect:
      "Fraud suspect — score > 0.70, routed to SIU; from W3 no payment is reachable, by construction.",
  },
};

export const queuePt: typeof queueEn = {
  intro: "Veja o agente decidir, em direto. Injete uma reclamação ou execute a demo guiada.",
  inFlight: "{n} em processamento (controlo de admissão)",
  storm: "Tempestade (25)",
  watchDemo: "Ver a demo guiada",
  injectHeading: "Injetar uma reclamação sintética",
  agentUnreachable: "Não foi possível contactar o agente em {base}.",
  queueHeading: "Fila de reclamações ({n})",
  table: {
    claim: "Reclamação",
    state: "Estado",
    workflow: "Fluxo",
    peril: "Risco",
    amount: "Montante",
    confidence: "Conf.",
    paid: "Pago",
  },
  empty: "Ainda não há reclamações — injete uma acima.",
  tour: {
    clean_glass:
      "Reclamação de vidro simples — veja a regra R-03 disparar e o agente pagar automaticamente em segundos.",
    lapsed_policy:
      "Apólice caducada — o agente recusa, cita a cláusula e ainda assim pede a um humano (interrupção durável).",
    fraud_suspect:
      "Suspeita de fraude — pontuação > 0,70, encaminhada para o SIU; a partir de W3 nenhum pagamento é alcançável, por construção.",
  },
};
