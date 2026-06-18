// English dictionary — the SOURCE OF TRUTH for all user-facing copy.
// Authored WITHOUT `as const` on purpose: that keeps every leaf typed as `string`
// (not a string literal), so `pt.ts` (typed `: Dictionary`) may hold different text
// while the compiler still enforces that it has exactly the same keys.
// Structure: namespaced by page/section. Leaves are strings only (no arrays) so the
// dotted-key lookup stays simple and fully typed. Lists are modelled as keyed objects.
// Per-page namespaces live in ./ns/* fragments and are composed in here.
import { academyEn } from "./ns/academy";
import { analyticsEn } from "./ns/analytics";
import { claimEn } from "./ns/claim";
import { consoleEn } from "./ns/console";
import { contactEn } from "./ns/contact";
import { diagramEn } from "./ns/diagram";
import { domainEn } from "./ns/domain";
import { flowEn } from "./ns/flow";
import { inboxEn } from "./ns/inbox";
import { queueEn } from "./ns/queue";
import { replayEn } from "./ns/replay";
import { simulateEn } from "./ns/simulate";

export const en = {
  common: {
    synthetic: "100% synthetic data",
    zeroCost: "~€0/month",
    loading: "Loading…",
  },
  nav: {
    academy: "Academy",
    flow: "Live flow",
    walkthrough: "Step-by-step",
    queue: "Queue",
    inbox: "Approval inbox",
    console: "Agent console",
    analytics: "Analytics",
    simulate: "Simulator",
    contact: "Talk to me",
  },
  landing: {
    heroTitle: "Watch an AI agent run a complete business process — live, right now.",
    heroSubtitle:
      "Adjuster Zero is an autonomous claims department with a paper trail. The LLM proposes; a deterministic state machine disposes. Money never moves without a hard gate or a human signature — and every decision is replayable.",
    ctaWatch: "Watch it route — live",
    ctaHow: "How it works",
    ctaNumbers: "The numbers",
    heroFootnote: "100% synthetic data · ~€0/month · no login required to look around",
    scenarios: {
      settle: {
        title: "The 90-second settle",
        body: "A clean windshield claim: extract → verify → screen → pay, with zero human touch.",
        route: "W1",
      },
      refusal: {
        title: "The refusal",
        body: "A lapsed policy: the agent declines, cites the clause, and still asks a human to sign.",
        route: "W2",
      },
      fraud: {
        title: "The fraud catch",
        body: "A near-duplicate narrative + recent coverage bump: routed to SIU, no payment reachable.",
        route: "W3",
      },
    },
    capsTitle: "Nine capabilities, lighting up live",
    capsFootnote: "Inject a claim on the queue and watch these light up as the events arrive.",
    translateTitle: "Same engine, your process",
    translations: {
      claims: { domain: "Insurance claims", flow: "extract → route → settle" },
      invoices: { domain: "AP invoices", flow: "extract → 3-way match → pay" },
      leads: { domain: "Inbound leads", flow: "qualify → enrich → route" },
      tickets: { domain: "Support tickets", flow: "classify → resolve → escalate" },
    },
    techTitle: "Honest tech summary",
    techBody:
      "Python · FastAPI · LangGraph with a Postgres checkpointer on Cloud Run (scale-to-zero); Next.js on Vercel; Supabase Postgres + pgvector + Realtime; Gemini (flash-lite default, flash for plans/letters/tiebreaks). Deterministic routing, structural payment gates, an event-sourced audit log, citation-enforced coverage, and an eval gate. All data synthetic. Running cost: about €0/month.",
    ctaTitle: "Want this on your process?",
    ctaSubtitle: "The contact form below is itself an agent. Inspect its decisions.",
    ctaTalk: "Talk to me",
  },
  flow: flowEn,
  queue: queueEn,
  inbox: inboxEn,
  console: consoleEn,
  analytics: analyticsEn,
  simulate: simulateEn,
  contact: contactEn,
  claim: claimEn,
  domain: domainEn,
  diagram: diagramEn,
  academy: academyEn,
  replay: replayEn,
};
