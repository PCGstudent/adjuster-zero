"use client";

// The Academy learning hub — the centerpiece educational surface. Eight chapters,
// rendered as <section id="…"> anchors, with a sticky scroll-spy rail. All prose
// resolves through t("academy.<…>"); all ids/ordering come from academy-content.ts.

import { Nav } from "@/components/nav";
import { ArchitectureDiagram } from "@/components/architecture-diagram";
import { ChapterRail } from "@/components/academy/chapter-rail";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/i18n/provider";
import {
  ACTOR_CLASS,
  ACTOR_ORDER,
  GLOSSARY,
  MAPPING,
  NOT_ALLOWED,
  ORIENTATION_CONCEPTS,
  RULES,
  SAFETY_CONCEPTS,
  STEPS,
  TIER_CLASS,
  TOOL_GROUPS,
  WORKFLOWS,
  type ActorId,
  type ChapterId,
  type ConceptId,
} from "@/lib/academy-content";

/* --------------------------------------------------------------- primitives */

function ActorTag({ a, label }: { a: ActorId; label: string }) {
  return (
    <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${ACTOR_CLASS[a]}`}>{label}</span>
  );
}

// Section wrapper: scroll-margin keeps the anchored heading clear of the sticky
// top nav when deep-linking via #id.
function ChapterSection({ id, children }: { id: ChapterId; children: React.ReactNode }) {
  const t = useT();
  return (
    <section id={id} className="scroll-mt-24 border-t border-border/60 pt-10">
      <h2 className="text-xl font-semibold tracking-tight">{t(`academy.chapters.${id}.title`)}</h2>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
        {t(`academy.chapters.${id}.lede`)}
      </p>
      <div className="mt-6">{children}</div>
    </section>
  );
}

function ConceptCard({ id }: { id: ConceptId }) {
  const t = useT();
  return (
    <Card>
      <CardHeader className="p-4 pb-2">
        <CardTitle className="text-base">{t(`academy.concepts.${id}.title`)}</CardTitle>
      </CardHeader>
      <CardContent className="p-4 pt-0">
        <p className="text-sm text-muted-foreground">{t(`academy.concepts.${id}.body`)}</p>
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------- chapters */

function ActorLegend() {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-muted-foreground">{t("academy.actorLegendTitle")}:</span>
      {ACTOR_ORDER.map((a) => (
        <ActorTag key={a} a={a} label={t(`academy.actors.${a}`)} />
      ))}
    </div>
  );
}

function Pipeline() {
  const t = useT();
  return (
    <div className="space-y-6">
      <ArchitectureDiagram />
      <ActorLegend />
      <ol className="space-y-4">
        {STEPS.map((s) => (
          <li key={s.id} className="rounded-lg border border-border bg-card p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                {s.n}
              </span>
              <h3 className="text-base font-semibold">{t(`academy.steps.${s.id}.title`)}</h3>
              <span className="flex flex-wrap gap-1">
                {s.actors.map((a) => (
                  <ActorTag key={a} a={a} label={t(`academy.actors.${a}`)} />
                ))}
              </span>
            </div>
            <p className="text-sm">
              <span className="font-semibold text-foreground">{t("academy.whatLabel")}: </span>
              <span className="text-muted-foreground">{t(`academy.steps.${s.id}.what`)}</span>
            </p>
            <p className="mt-2 text-sm">
              <span className="font-semibold text-foreground">{t("academy.guardLabel")}: </span>
              <span className="text-muted-foreground">{t(`academy.steps.${s.id}.guardrail`)}</span>
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Workflows() {
  const t = useT();
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {WORKFLOWS.map((w) => (
        <Card key={w.id} className="flex flex-col" data-scenario={w.scenarioKey}>
          <CardHeader className="p-4 pb-2">
            <div className="flex items-center gap-2">
              <Badge>{w.id}</Badge>
              <CardTitle className="text-base">{t(`academy.workflows.${w.id}.name`)}</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-3 p-4 pt-0 text-sm">
            <div>
              <span className="font-semibold text-foreground">{t("academy.workflows.triggerLabel")}: </span>
              <span className="text-muted-foreground">{t(`academy.workflows.${w.id}.trigger`)}</span>
            </div>
            <div>
              <span className="font-semibold text-foreground">{t("academy.workflows.pathLabel")}: </span>
              <span className="text-muted-foreground">{t(`academy.workflows.${w.id}.path`)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                <span className="font-semibold text-foreground">{t("academy.workflows.terminalLabel")}: </span>
                <Badge tone={w.terminal}>{w.terminal}</Badge>
              </span>
            </div>
            <div>
              <span className="font-semibold text-foreground">{t("academy.workflows.humanLabel")}: </span>
              <span className="text-muted-foreground">{t(`academy.workflows.${w.id}.human`)}</span>
            </div>
            {/* Placeholder slot — a later phase wires a live launcher per scenarioKey. */}
            <div className="mt-auto pt-2">
              <span className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-md border border-dashed border-border px-2.5 py-1 text-xs text-muted-foreground opacity-70">
                {t("academy.workflows.runHint")}
              </span>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function Routing() {
  const t = useT();
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("academy.routing.note")}</p>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/30 text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-4 py-2">{t("academy.routing.colRule")}</th>
              <th className="px-4 py-2">{t("academy.routing.colRoute")}</th>
              <th className="px-4 py-2">{t("academy.routing.colDecision")}</th>
            </tr>
          </thead>
          <tbody>
            {RULES.map((r) => (
              <tr key={r.id} className="border-t border-border/50">
                <td className="whitespace-nowrap px-4 py-2 font-mono font-medium text-foreground">{r.id}</td>
                <td className="whitespace-nowrap px-4 py-2 font-mono text-muted-foreground">{r.route}</td>
                <td className="px-4 py-2 text-muted-foreground">
                  <span>{t(`academy.routing.rules.${r.id}.decision`)}</span>
                  {r.llm && (
                    <span className="ml-2 inline-flex items-center rounded px-1.5 py-0.5 align-middle text-[10px] font-medium bg-violet-500/15 text-violet-300 ring-1 ring-inset ring-violet-500/25">
                      {t("academy.routing.llmBadge")}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Tools() {
  const t = useT();
  return (
    <div className="space-y-5">
      <div className="space-y-5">
        {TOOL_GROUPS.map((g) => (
          <div key={g.tier}>
            <div className="mb-2 flex items-center gap-2">
              <span className={`rounded px-2 py-0.5 text-xs font-semibold ${TIER_CLASS[g.tier]}`}>
                {t(`academy.tools.tiers.${g.tier}.label`)}
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {g.tools.map((tool) => (
                <div key={tool} className="rounded-lg border border-border bg-card p-3">
                  <code className="text-sm font-semibold text-foreground">{tool}</code>
                  <p className="mt-1 text-xs text-muted-foreground">{t(`academy.tools.items.${tool}`)}</p>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="flex gap-2 rounded-lg border border-rose-500/20 bg-rose-500/5 px-4 py-2 text-sm">
        <span className="text-rose-300">🔒</span>
        <span className="text-muted-foreground">{t("academy.tools.gateNote")}</span>
      </p>
    </div>
  );
}

function Safety() {
  const t = useT();
  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2">
        {SAFETY_CONCEPTS.map((id) => (
          <ConceptCard key={id} id={id} />
        ))}
      </div>
      <div>
        <h3 className="mb-3 text-base font-semibold">
          {t("academy.notAllowedTitle")}
        </h3>
        <ul className="space-y-2">
          {NOT_ALLOWED.map((id) => (
            <li
              key={id}
              className="flex gap-2 rounded-lg border border-rose-500/20 bg-rose-500/5 px-4 py-2 text-sm"
            >
              <span className="text-rose-300">✕</span>
              <span className="text-muted-foreground">{t(`academy.notAllowed.${id}`)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Stacks() {
  const t = useT();
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted/30 text-left text-xs uppercase text-muted-foreground">
          <tr>
            <th className="px-4 py-2">{t("academy.mapping.colProd")}</th>
            <th className="px-4 py-2">{t("academy.mapping.colLive")}</th>
            <th className="px-4 py-2">{t("academy.mapping.colPattern")}</th>
          </tr>
        </thead>
        <tbody>
          {MAPPING.map((id) => (
            <tr key={id} className="border-t border-border/50">
              <td className="px-4 py-2 text-muted-foreground">{t(`academy.mapping.rows.${id}.prod`)}</td>
              <td className="px-4 py-2">{t(`academy.mapping.rows.${id}.live`)}</td>
              <td className="px-4 py-2 text-muted-foreground">{t(`academy.mapping.rows.${id}.pattern`)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Glossary() {
  const t = useT();
  return (
    <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
      {GLOSSARY.map((id) => (
        <div key={id} className="border-l-2 border-border pl-3">
          <dt className="font-mono text-sm font-semibold text-foreground">{t(`academy.glossary.${id}.term`)}</dt>
          <dd className="mt-0.5 text-sm text-muted-foreground">{t(`academy.glossary.${id}.def`)}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ----------------------------------------------------------------------- page */

export default function Academy() {
  const t = useT();
  return (
    <main className="mx-auto max-w-6xl px-6 py-8">
      <Nav />

      <header className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight">{t("academy.title")}</h1>
        <p className="mt-2 max-w-3xl text-muted-foreground">{t("academy.subtitle")}</p>
      </header>

      <div className="gap-10 lg:grid lg:grid-cols-[200px_1fr]">
        {/* Rail: top on mobile (sticky under the nav), left on desktop. */}
        <aside className="mb-8 lg:mb-0">
          <div className="sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto">
            <ChapterRail />
          </div>
        </aside>

        <div className="min-w-0 space-y-2">
          {/* #orientation — reuses CONCEPTS agentic + proposes */}
          <ChapterSection id="orientation">
            <div className="grid gap-4 md:grid-cols-2">
              {ORIENTATION_CONCEPTS.map((id) => (
                <ConceptCard key={id} id={id} />
              ))}
            </div>
          </ChapterSection>

          <ChapterSection id="pipeline">
            <Pipeline />
          </ChapterSection>

          <ChapterSection id="workflows">
            <Workflows />
          </ChapterSection>

          <ChapterSection id="routing">
            <Routing />
          </ChapterSection>

          <ChapterSection id="tools">
            <Tools />
          </ChapterSection>

          <ChapterSection id="safety">
            <Safety />
          </ChapterSection>

          <ChapterSection id="stacks">
            <Stacks />
          </ChapterSection>

          <ChapterSection id="glossary">
            <Glossary />
          </ChapterSection>
        </div>
      </div>
    </main>
  );
}
