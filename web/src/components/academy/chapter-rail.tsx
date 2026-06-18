"use client";

// Sticky chapter navigation for the Academy hub. Watches every <section id="…">
// with an IntersectionObserver and highlights the chapter whose section is most
// prominent in the viewport (scroll-spy), while the anchors deep-link via #id.
//
// Pure presentation: chapter ids + order come from academy-content.ts and the
// labels come from the i18n dictionary, so this component carries no prose.

import { useEffect, useState } from "react";
import { CHAPTERS, type ChapterId } from "@/lib/academy-content";
import { useT } from "@/i18n/provider";
import { cn } from "@/lib/utils";

export function ChapterRail() {
  const t = useT();
  const [active, setActive] = useState<ChapterId>(CHAPTERS[0]);

  useEffect(() => {
    const sections = CHAPTERS.map((id) => document.getElementById(id)).filter(
      (el): el is HTMLElement => el != null,
    );
    if (sections.length === 0) return;

    // Track each section's current intersection ratio; the most-visible section
    // wins. rootMargin biases the "active" line toward the upper third so a
    // chapter lights up as its heading scrolls into the reading zone.
    const ratios = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          ratios.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0);
        }
        let best: ChapterId = active;
        let bestRatio = -1;
        for (const id of CHAPTERS) {
          const r = ratios.get(id) ?? 0;
          if (r > bestRatio) {
            bestRatio = r;
            best = id;
          }
        }
        if (bestRatio > 0) setActive(best);
      },
      { rootMargin: "-12% 0px -55% 0px", threshold: [0, 0.25, 0.5, 0.75, 1] },
    );

    sections.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
    // CHAPTERS is module-constant; we intentionally run this once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <nav aria-label={t("academy.tocLabel")} className="text-sm">
      <p className="mb-3 px-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {t("academy.tocLabel")}
      </p>
      <ol className="space-y-0.5">
        {CHAPTERS.map((id, i) => {
          const isActive = id === active;
          return (
            <li key={id}>
              <a
                href={`#${id}`}
                aria-current={isActive ? "true" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-md border-l-2 px-3 py-1.5 transition-colors",
                  isActive
                    ? "border-primary bg-primary/10 font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:border-border hover:bg-muted/40 hover:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "w-4 shrink-0 text-right text-xs tabular-nums",
                    isActive ? "text-primary" : "text-muted-foreground/60",
                  )}
                >
                  {i + 1}
                </span>
                <span>{t(`academy.chapters.${id}.label`)}</span>
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
