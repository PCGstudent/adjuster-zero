"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { ChevronDown, Layers3 } from "lucide-react";
import { LanguageToggle } from "./language-toggle";
import { useT } from "@/i18n/provider";
import type { TKey } from "@/i18n/types";
import s from "./nav.module.css";

const primary = [
  ["/flow", "nav.flow"], ["/evaluations", "evaluation.nav"], ["/queue", "nav.queue"], ["/inbox", "nav.inbox"], ["/analytics", "nav.analytics"],
] as const;
const secondary = [
  ["/walkthrough", "nav.walkthrough"], ["/simulate", "nav.simulate"], ["/console", "nav.console"],
  ["/academy", "nav.academy"], ["/contact", "nav.contact"],
] as const;

export function Nav({ claimId }: { claimId?: string | null }) {
  const t = useT();
  const path = usePathname();
  const more = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (more.current?.open && !more.current.contains(event.target as Node)) more.current.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
  function item([href, key]: readonly [string, TKey]) {
    let destination = href;
    if (claimId && path !== href) {
      const id = encodeURIComponent(claimId);
      if (href === "/flow") destination = `/flow?claim=${id}`;
      if (href === "/evaluations") destination = `/evaluations?claim=${id}&view=assessment`;
    }
    return <Link key={href} href={destination} aria-current={path === href ? "page" : undefined}
      onClick={() => { if (more.current) more.current.open = false; }}>{t(key)}</Link>;
  }
  const currentExtra = secondary.find(([href]) => path === href);
  return (
    <nav className={s.nav} aria-label={t("nav.navigation")}>
      <Link href="/" className={s.brand} aria-label="Adjuster Zero">
        <span className={s.mark} aria-hidden="true"><Layers3 size={19} strokeWidth={2.2} /></span>
        <span>Adjuster <strong>Zero</strong></span>
      </Link>
      <div className={s.primary}>{primary.map(item)}</div>
      <div className={s.end}>
        <details ref={more} className={s.more} onKeyDown={e => {
          if (e.key === "Escape" && more.current?.open) {
            more.current.open = false;
            more.current.querySelector("summary")?.focus();
          }
        }}>
          <summary className={currentExtra ? s.selected : undefined}>
            {t(currentExtra ? currentExtra[1] : "nav.more")} <ChevronDown size={14} aria-hidden="true" />
          </summary>
          <div className={s.menu}>{secondary.map(item)}</div>
        </details>
        <LanguageToggle />
      </div>
    </nav>
  );
}
