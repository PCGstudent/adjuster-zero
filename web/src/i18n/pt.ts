import { landingPt } from "./ns/landing";
import type { Dictionary } from "./types";
import { academyPt } from "./ns/academy";
import { analyticsPt } from "./ns/analytics";
import { claimPt } from "./ns/claim";
import { consolePt } from "./ns/console";
import { contactPt } from "./ns/contact";
import { diagramPt } from "./ns/diagram";
import { domainPt } from "./ns/domain";
import { evidencePt } from "./ns/evidence";
import { evalPt } from "./ns/evaluations";
import { inspectorPt } from "./ns/stage-inspector";
import { inspectionPt } from "./ns/inspection";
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
    more: "Mais", navigation: "Navegação principal",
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
  landing: landingPt,
  flow: flowPt,
  queue: queuePt,
  inbox: inboxPt,
  console: consolePt,
  analytics: analyticsPt,
  simulate: simulatePt,
  contact: contactPt,
  claim: claimPt,
  domain: domainPt,
  evidence: evidencePt,
  evaluation: evalPt,
  inspector: inspectorPt,
  inspection: inspectionPt,
  diagram: diagramPt,
  academy: academyPt,
  replay: replayPt,
};
