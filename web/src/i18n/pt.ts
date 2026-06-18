import type { Dictionary } from "./types";
import { academyPt } from "./ns/academy";
import { analyticsPt } from "./ns/analytics";
import { claimPt } from "./ns/claim";
import { consolePt } from "./ns/console";
import { contactPt } from "./ns/contact";
import { diagramPt } from "./ns/diagram";
import { domainPt } from "./ns/domain";
import { flowPt } from "./ns/flow";
import { inboxPt } from "./ns/inbox";
import { queuePt } from "./ns/queue";
import { replayPt } from "./ns/replay";
import { simulatePt } from "./ns/simulate";

// Portuguese dictionary. Typed `: Dictionary` so the compiler guarantees it mirrors
// every key in en.ts — a missing or misspelled key fails `tsc --noEmit`, which is the
// gate that keeps EN and PT from drifting and stops anything shipping untranslated.
export const pt: Dictionary = {
  common: {
    synthetic: "100% dados sintéticos",
    zeroCost: "~€0/mês",
    loading: "A carregar…",
  },
  nav: {
    academy: "Academia",
    flow: "Fluxo ao vivo",
    walkthrough: "Passo a passo",
    queue: "Fila",
    inbox: "Caixa de aprovações",
    console: "Consola do agente",
    analytics: "Métricas",
    simulate: "Simulador",
    contact: "Fala comigo",
  },
  landing: {
    heroTitle: "Vê um agente de IA executar um processo de negócio completo — ao vivo, agora mesmo.",
    heroSubtitle:
      "O Adjuster Zero é um departamento de sinistros autónomo com rasto auditável. O LLM propõe; uma máquina de estados determinística dispõe. O dinheiro nunca se move sem um cadeado rígido ou uma assinatura humana — e cada decisão é reproduzível.",
    ctaWatch: "Vê-o decidir — ao vivo",
    ctaHow: "Como funciona",
    ctaNumbers: "Os números",
    heroFootnote: "100% dados sintéticos · ~€0/mês · não é preciso login para explorar",
    scenarios: {
      settle: {
        title: "A liquidação em 90 segundos",
        body: "Um sinistro de para-brisas simples: extrair → verificar → triar → pagar, sem toque humano.",
        route: "W1",
      },
      refusal: {
        title: "A recusa",
        body: "Uma apólice caducada: o agente recusa, cita a cláusula e ainda pede a um humano para assinar.",
        route: "W2",
      },
      fraud: {
        title: "A deteção de fraude",
        body: "Uma narrativa quase duplicada + aumento recente de cobertura: encaminhado para a SIU, sem pagamento possível.",
        route: "W3",
      },
    },
    capsTitle: "Nove capacidades, a acender ao vivo",
    capsFootnote: "Injeta um sinistro na fila e vê-as acender à medida que os eventos chegam.",
    translateTitle: "O mesmo motor, o teu processo",
    translations: {
      claims: { domain: "Sinistros de seguros", flow: "extrair → encaminhar → liquidar" },
      invoices: { domain: "Faturas a pagar", flow: "extrair → conferência tripla → pagar" },
      leads: { domain: "Leads de entrada", flow: "qualificar → enriquecer → encaminhar" },
      tickets: { domain: "Tickets de suporte", flow: "classificar → resolver → escalar" },
    },
    techTitle: "Resumo técnico honesto",
    techBody:
      "Python · FastAPI · LangGraph com checkpointer Postgres no Cloud Run (escala a zero); Next.js na Vercel; Supabase Postgres + pgvector + Realtime; Gemini (flash-lite por omissão, flash para planos/cartas/desempates). Routing determinístico, cadeados de pagamento estruturais, um registo de auditoria event-sourced, cobertura com citações obrigatórias e um portão de avaliação. Todos os dados são sintéticos. Custo de operação: cerca de €0/mês.",
    ctaTitle: "Queres isto no teu processo?",
    ctaSubtitle: "O formulário de contacto abaixo é ele próprio um agente. Inspeciona as suas decisões.",
    ctaTalk: "Fala comigo",
  },
  flow: flowPt,
  queue: queuePt,
  inbox: inboxPt,
  console: consolePt,
  analytics: analyticsPt,
  simulate: simulatePt,
  contact: contactPt,
  claim: claimPt,
  domain: domainPt,
  diagram: diagramPt,
  academy: academyPt,
  replay: replayPt,
};
