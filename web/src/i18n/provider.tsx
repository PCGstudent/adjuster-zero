"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { en } from "./en";
import { pt } from "./pt";
import type { Dictionary, Lang, TFunc, TKey, TVars } from "./types";

const STORAGE_KEY = "az-lang";
const dictionaries: Record<Lang, Dictionary> = { en, pt };

type LanguageContextValue = {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: TFunc;
};

const LanguageContext = createContext<LanguageContextValue | null>(null);

// Resolve a dotted key against a locale, falling back to English, then the key itself.
function lookup(lang: Lang, key: string): string {
  let cursor: unknown = dictionaries[lang];
  for (const part of key.split(".")) {
    if (cursor && typeof cursor === "object" && part in (cursor as Record<string, unknown>)) {
      cursor = (cursor as Record<string, unknown>)[part];
    } else {
      cursor = undefined;
      break;
    }
  }
  if (typeof cursor === "string") return cursor;
  if (lang !== "en") return lookup("en", key);
  return key;
}

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  // EN-first: the server renders English (matching <html lang="en">). We do NOT read
  // localStorage during render, so the first client render === the server render and
  // there is no hydration mismatch. The stored preference is applied after mount.
  const [lang, setLangState] = useState<Lang>("en");

  useEffect(() => {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "pt" || stored === "en") {
      setLangState(stored);
      document.documentElement.lang = stored;
    }
  }, []);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    window.localStorage.setItem(STORAGE_KEY, next);
    document.documentElement.lang = next;
  }, []);

  const t = useCallback<TFunc>(
    (key: TKey, vars?: TVars) => {
      let value = lookup(lang, key);
      if (vars) {
        for (const [name, replacement] of Object.entries(vars)) {
          value = value.replace(new RegExp(`\\{${name}\\}`, "g"), String(replacement));
        }
      }
      return value;
    },
    [lang],
  );

  const value = useMemo<LanguageContextValue>(() => ({ lang, setLang, t }), [lang, setLang, t]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLang(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error("useLang must be used within a LanguageProvider");
  return ctx;
}

export function useT(): TFunc {
  return useLang().t;
}
