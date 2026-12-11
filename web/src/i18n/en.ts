import { landingEn } from "./ns/landing";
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
import { evidenceEn } from "./ns/evidence";
import { evalEn } from "./ns/evaluations";
import { inspectorEn } from "./ns/stage-inspector";
import { inspectionEn } from "./ns/inspection";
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
    more: "More", navigation: "Main navigation",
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
  landing: landingEn,
  flow: flowEn,
  queue: queueEn,
  inbox: inboxEn,
  console: consoleEn,
  analytics: analyticsEn,
  simulate: simulateEn,
  contact: contactEn,
  claim: claimEn,
  domain: domainEn,
  evidence: evidenceEn,
  evaluation: evalEn,
  inspector: inspectorEn,
  inspection: inspectionEn,
  diagram: diagramEn,
  academy: academyEn,
  replay: replayEn,
};
