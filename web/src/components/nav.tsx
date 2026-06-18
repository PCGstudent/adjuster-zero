"use client";

import Link from "next/link";
import { LanguageToggle } from "@/components/language-toggle";
import { useT } from "@/i18n/provider";
import type { TKey } from "@/i18n/types";

const LINKS: [href: string, labelKey: TKey][] = [
  ["/academy", "nav.academy"],
  ["/flow", "nav.flow"],
  ["/walkthrough", "nav.walkthrough"],
  ["/queue", "nav.queue"],
  ["/inbox", "nav.inbox"],
  ["/console", "nav.console"],
  ["/analytics", "nav.analytics"],
  ["/simulate", "nav.simulate"],
  ["/contact", "nav.contact"],
];

export function Nav() {
  const t = useT();
  return (
    <nav className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-border pb-3 text-sm">
      <Link href="/" className="font-bold tracking-tight">
        Adjuster Zero
      </Link>
      {LINKS.map(([href, labelKey]) => (
        <Link key={href} href={href} className="text-muted-foreground hover:text-foreground">
          {t(labelKey)}
        </Link>
      ))}
      <LanguageToggle className="ml-auto" />
    </nav>
  );
}
