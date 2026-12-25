'use client';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Lang } from '@spike/core';
import { DICT, type Key } from './dict';

interface I18n {
  lang: Lang;
  dir: 'rtl' | 'ltr';
  t: (key: Key, params?: Record<string, string | number>) => string;
  setLang: (l: Lang) => void;
}
const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ initial, children }: { initial: Lang; children: ReactNode }) {
  const [lang, set] = useState<Lang>(initial);
  const setLang = useCallback((l: Lang) => {
    document.cookie = `lang=${l};path=/;max-age=31536000;samesite=lax`;
    document.documentElement.lang = l;
    document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
    set(l);
  }, []);
  const value = useMemo<I18n>(
    () => ({
      lang,
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      setLang,
      t: (key, params) => {
        const s: string = DICT[key][lang === 'ar' ? 0 : 1];
        return params ? s.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? '')) : s;
      },
    }),
    [lang, setLang],
  );
  return <Ctx value={value}>{children}</Ctx>;
}

export function useI18n(): I18n {
  const c = useContext(Ctx);
  if (!c) throw new Error('I18nProvider is missing');
  return c;
}
