"use client";

import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LanguageToggle } from "@/components/language-toggle";
import { CAPABILITIES, litCapabilities } from "@/lib/capabilities";
import { useGlobalEvents } from "@/lib/hooks";
import { useT } from "@/i18n/provider";

// Copy lives in the dictionary (landing.*); these arrays carry only stable keys so the
// data stays pure and the text is resolved at render via t().
const SCENARIO_KEYS = ["settle", "refusal", "fraud"] as const;
const TRANSLATION_KEYS = ["claims", "invoices", "leads", "tickets"] as const;

export default function Landing() {
  const t = useT();
  const events = useGlobalEvents();
  const lit = litCapabilities(new Set(events.map((e) => e.type)));

  return (
    <main className="mx-auto max-w-5xl px-6 py-16">
      <div className="mb-6 flex justify-end">
        <LanguageToggle />
      </div>

      <section className="mb-16 text-center">
        <h1 className="text-balance text-5xl font-bold tracking-tight">{t("landing.heroTitle")}</h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-muted-foreground">
          {t("landing.heroSubtitle")}
        </p>
        <div className="mt-8 flex justify-center gap-3">
          <Link href="/flow">
            <Button size="lg">
              {t("landing.ctaWatch")} <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
          <Link href="/academy">
            <Button size="lg" variant="outline">
              {t("landing.ctaHow")}
            </Button>
          </Link>
          <Link href="/analytics">
            <Button size="lg" variant="outline">
              {t("landing.ctaNumbers")}
            </Button>
          </Link>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">{t("landing.heroFootnote")}</p>
      </section>

      <section className="mb-16 grid gap-4 md:grid-cols-3">
        {SCENARIO_KEYS.map((key) => (
          <Card key={key}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                {t(`landing.scenarios.${key}.title`)}
                <span className="text-xs text-muted-foreground">
                  {t(`landing.scenarios.${key}.route`)}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              {t(`landing.scenarios.${key}.body`)}
            </CardContent>
          </Card>
        ))}
      </section>

      <section className="mb-16">
        <h2 className="mb-4 text-center text-2xl font-semibold">{t("landing.capsTitle")}</h2>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
          {CAPABILITIES.map((c, i) => {
            const on = lit.has(c.key);
            return (
              <div
                key={c.key}
                className={`rounded-lg border px-3 py-2 text-sm transition-colors ${on ? "border-primary/50 bg-primary/10 text-foreground" : "border-border text-muted-foreground"}`}
              >
                <span className="mr-2 font-mono text-xs">{i + 1}</span>
                {c.label} {on && <Check className="inline h-3 w-3 text-primary" />}
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">{t("landing.capsFootnote")}</p>
      </section>

      <section className="mb-16">
        <h2 className="mb-4 text-center text-2xl font-semibold">{t("landing.translateTitle")}</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {TRANSLATION_KEYS.map((key) => (
            <div
              key={key}
              className="flex items-center justify-between rounded-lg border border-border px-4 py-3 text-sm"
            >
              <span className="font-medium">{t(`landing.translations.${key}.domain`)}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {t(`landing.translations.${key}.flow`)}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="mb-16 rounded-lg border border-border p-6 text-sm text-muted-foreground">
        <h2 className="mb-3 text-lg font-semibold text-foreground">{t("landing.techTitle")}</h2>
        <p>{t("landing.techBody")}</p>
      </section>

      <section className="text-center">
        <h2 className="text-2xl font-semibold">{t("landing.ctaTitle")}</h2>
        <p className="mt-2 text-muted-foreground">{t("landing.ctaSubtitle")}</p>
        <div className="mt-5">
          <Link href="/contact">
            <Button size="lg">
              {t("landing.ctaTalk")} <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </div>
      </section>
    </main>
  );
}
