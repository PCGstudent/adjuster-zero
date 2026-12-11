"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Camera, CarFront, MapPinOff, HeartPulse } from "lucide-react";
import { Nav } from "@/components/nav";
import { useLang } from "@/i18n/provider";
import { useClaims } from "@/lib/hooks";
import s from "./home.module.css";

const starters = [
  { key: "glass", icon: CarFront },
  { key: "missing", icon: MapPinOff },
  { key: "injury", icon: HeartPulse },
] as const;

export default function Landing() {
  const { t, lang } = useLang();
  const { claims } = useClaims();
  const recent = [...claims].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 3);
  return (
    <main className={s.page}>
      <Nav />
      <section className={s.hero}>
        <div className={s.intro}>
          <h1>{t("landing.title")}</h1>
          <p>{t("landing.description")}</p>
          <div className={s.actions}>
            <Link href="/flow" className={s.primary}>{t("landing.enter")} <ArrowRight size={17} /></Link>
            <Link href="/academy" className={s.secondary}>{t("landing.explore")} <ArrowUpRight size={15} /></Link>
          </div>
        </div>
        <figure className={s.figure}>
          <Image src="/samples/windscreen.jpg" fill priority sizes="(max-width: 760px) 100vw, 52vw" alt={t("landing.alt")} />
          <figcaption><Camera size={20} aria-hidden="true" /><span><small>{t("landing.sample")}</small>{t("landing.photograph")}</span></figcaption>
        </figure>
      </section>
      <section className={s.examples}>
        <h2>{t("landing.start")}</h2>
        <div className={s.tiles}>
          {starters.map(({ key, icon: Icon }) => (
            <Link href={`/flow?scenario=${key}`} key={key} className={s.tile}>
              <span className={s.icon}><Icon size={20} /></span>
              <div><h3>{t(`flow.presets.${key}`)}</h3><p>{t(`landing.${key}`)}</p></div>
              <ArrowUpRight className={s.arrow} size={16} aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>
      <section className={s.history}>
        <div className={s.sectionHead}><h2>{t("landing.history")}</h2><Link href="/queue">{t("landing.all")} <ArrowRight size={14} /></Link></div>
        {recent.length ? recent.map(c => (
          <Link className={s.row} href={`/claims/${encodeURIComponent(c.id)}`} key={c.id}>
            <span className={s.caseId}>{c.id}</span><span>{c.workflow || "—"}</span>
            <span className={s.state}>{c.state.replaceAll("_", " ")}</span>
            <time dateTime={c.updated_at}>{new Date(c.updated_at).toLocaleTimeString(lang === "pt" ? "pt-PT" : "en-GB", {hour:"2-digit", minute:"2-digit"})}</time>
            <ArrowUpRight size={15} aria-label={t("landing.openCase")} />
          </Link>
        )) : <p className={s.empty}>{t("landing.empty")}</p>}
      </section>
    </main>
  );
}
