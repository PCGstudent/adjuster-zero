"use client";

import { useLang } from "@/i18n/provider";
import type { Lang } from "@/i18n/types";
import { cn } from "@/lib/utils";

const OPTIONS: Lang[] = ["en", "pt"];

export function LanguageToggle({ className }: { className?: string }) {
  const { lang, setLang } = useLang();
  return (
    <div
      className={cn("inline-flex overflow-hidden rounded-md border border-border text-xs", className)}
      role="group"
      aria-label="Language"
    >
      {OPTIONS.map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => setLang(option)}
          aria-pressed={lang === option}
          className={cn(
            "px-2 py-1 font-mono uppercase transition-colors",
            lang === option
              ? "bg-primary/15 text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option}
        </button>
      ))}
    </div>
  );
}
