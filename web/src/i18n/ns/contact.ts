// Namespace: contact — Contact page copy.
// Strings only (no arrays); nested objects allowed. Short codes / process names shown as
// code (claims / invoices / leads / tickets) are NOT translated. The agent's dynamically
// returned decision text and drafted email content are NOT translated here.
export const contactEn = {
  title: "Talk to me",
  intro:
    "Yes — this contact form is also an agent. Submit it and inspect its decisions below.",
  form: {
    namePlaceholder: "Your name",
    emailPlaceholder: "Email",
    processPlaceholder: "Which process? (claims / invoices / leads / tickets)",
    messagePlaceholder: "What would you like to automate?",
    thinking: "Thinking…",
    send: "Send",
  },
  decisions: {
    title: "The contact agent's decisions",
    clarifying: "Clarifying question:",
    draftedEmail: "Drafted email to the owner",
  },
};

export const contactPt: typeof contactEn = {
  title: "Fale comigo",
  intro:
    "Sim — este formulário de contacto também é um agente. Envie-o e inspecione as suas decisões abaixo.",
  form: {
    namePlaceholder: "O seu nome",
    emailPlaceholder: "Email",
    processPlaceholder: "Que processo? (claims / invoices / leads / tickets)",
    messagePlaceholder: "O que gostaria de automatizar?",
    thinking: "A pensar…",
    send: "Enviar",
  },
  decisions: {
    title: "As decisões do agente de contacto",
    clarifying: "Pergunta de esclarecimento:",
    draftedEmail: "Email redigido para o proprietário",
  },
};
