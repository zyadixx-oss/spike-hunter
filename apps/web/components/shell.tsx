'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import {
  Bell, ChartCandlestick, FlaskConical, Languages, LayoutDashboard, Menu, PanelRightClose, PanelRightOpen, Radar, ScanSearch, ScrollText, Settings, Target, TrendingUp, TriangleAlert, Volume2, VolumeX, Wifi, WifiOff, X, type LucideIcon,
} from 'lucide-react';
import type { Key } from '@/lib/dict';
import { fmtDateTime, fmtPrice, fmtSigned } from '@/lib/format';
import { useI18n } from '@/lib/i18n';
import { useFeedOk, useLive } from '@/lib/live';
import { setPrefs, usePrefs } from '@/lib/prefs';
import { AlertCenter } from './alert-center';
import { Button, cx, Modal } from './ui';

const NAV: { href: string; key: Key; icon: LucideIcon }[] = [
  { href: '/', key: 'nav.dashboard', icon: LayoutDashboard },
  { href: '/radar', key: 'nav.radar', icon: Radar },
  { href: '/charts', key: 'nav.charts', icon: ChartCandlestick },
  { href: '/signals', key: 'nav.signals', icon: Target },
  { href: '/scanner', key: 'nav.scanner', icon: ScanSearch },
  { href: '/backtesting', key: 'nav.backtesting', icon: FlaskConical },
  { href: '/history', key: 'nav.history', icon: ScrollText },
  { href: '/performance', key: 'nav.performance', icon: TrendingUp },
  { href: '/alerts', key: 'nav.alerts', icon: Bell },
  { href: '/settings', key: 'nav.settings', icon: Settings },
];
const BOTTOM: Record<string, Key> = { '/': 'nav.short.dashboard', '/radar': 'nav.short.radar', '/charts': 'nav.short.charts', '/signals': 'nav.short.signals' };

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5" dir="ltr">
      <svg viewBox="0 0 32 32" className="size-9 shrink-0" aria-hidden>
        <rect width="32" height="32" rx="9" fill="#0b1a2c" />
        <path d="M4 21h7l2.5 2.5L17.5 6l3.5 15h7" fill="none" stroke="#00FF88" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="17.5" cy="6" r="2.4" fill="#00BFFF" />
      </svg>
      {!compact && (
        <span className="text-[15px] leading-none font-extrabold tracking-wide whitespace-nowrap">
          SPIKE <span className="text-up">HUNTER</span>
        </span>
      )}
    </span>
  );
}

function NavList({ compact, onNavigate }: { compact?: boolean; onNavigate?: () => void }) {
  const path = usePathname();
  const { t } = useI18n();
  const open = useLive((s) => s.open.length);
  return (
    <nav className="flex flex-col gap-1">
      {NAV.map(({ href, key, icon: Icon }) => {
        const on = path === href;
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={on ? 'page' : undefined}
            title={compact ? t(key) : undefined}
            className={cx('relative flex h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold transition', compact && 'justify-center', on ? 'bg-accent/12 text-ink' : 'text-ink3 hover:bg-white/4 hover:text-ink')}
          >
            {on && <span className="absolute inset-y-2.5 start-0 w-0.5 rounded-full bg-accent" aria-hidden />}
            <Icon size={19} className={cx('shrink-0', on && 'text-accent')} aria-hidden />
            {compact ? <span className="sr-only">{t(key)}</span> : <span className="truncate">{t(key)}</span>}
            {href === '/signals' && open > 0 && (
              <span className={cx('num rounded-full bg-up px-1.5 text-[11px] font-bold text-bg', compact ? 'absolute end-1 top-1' : 'ms-auto')}>{open}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

export function FeedBadge() {
  const { t, lang } = useI18n();
  const socket = useLive((s) => s.socket);
  const st = useLive((s) => s.status);
  const [open, setOpen] = useState(false);
  const state = socket !== 'open' ? (socket === 'connecting' ? 'connecting' : 'server') : (st?.state ?? 'connecting');
  const ok = state === 'live';
  const row = (k: string, v: ReactNode) => (
    <div className="flex items-center justify-between gap-6 py-1">
      <dt className="text-ink3">{k}</dt>
      <dd className="num font-semibold">{v}</dd>
    </div>
  );
  return (
    <div className="relative" onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex h-9 items-center gap-2 rounded-xl border border-line2 bg-panel2/70 px-3 text-xs font-semibold">
        {ok ? <Wifi size={15} className="text-up" aria-hidden /> : state === 'connecting' ? <Wifi size={15} className="pulse-dot text-warn" aria-hidden /> : <WifiOff size={15} className="text-down" aria-hidden />}
        <span className="hidden whitespace-nowrap sm:inline">{t(`feed.${state}`)}</span>
        {ok && st?.latencyMs != null && <span className="num whitespace-nowrap text-ink3">{st.latencyMs} ms</span>}
      </button>
      {open && (
        <>
          <button type="button" tabIndex={-1} aria-hidden className="fixed inset-0 z-30 cursor-default!" onClick={() => setOpen(false)} />
          <dl className="absolute end-0 top-11 z-40 w-72 rounded-xl border border-line2 bg-panel p-4 text-xs shadow-2xl shadow-black/60">
            {row(t('status'), <span dir="auto">{t(`feed.${state}`)}</span>)}
            {row(t('feed.latency'), st?.latencyMs != null ? `${st.latencyMs} ms` : '—')}
            {row(t('feed.delay'), st?.tickDelayMs != null ? `${st.tickDelayMs} ms` : '—')}
            {row(t('feed.rate'), st ? <span dir="auto">{t('feed.tps', { n: st.ticksPerSecond })}</span> : '—')}
            {row(t('feed.since'), st?.connectedSince ? <span dir="auto">{fmtDateTime(st.connectedSince, lang)}</span> : '—')}
            {row(t('feed.reconnects'), st?.reconnects ?? '—')}
            {row(t('feed.db'), <span dir="auto">{st?.database === false ? t('feed.db.bad') : t('feed.db.ok')}</span>)}
            {st?.backfill && row(t('feed.backfill'), `${Math.round((100 * st.backfill.done) / st.backfill.total)}%`)}
          </dl>
        </>
      )}
    </div>
  );
}

function PriceStrip() {
  const rows = useLive((s) => s.radar);
  if (!rows.length) return <div className="h-9 border-b border-line bg-panel/60" />;
  const items = (hidden: boolean) =>
    rows.map((r) => (
      <Link key={r.symbol} href={`/charts?symbol=${r.symbol}`} tabIndex={hidden ? -1 : 0} className="flex shrink-0 items-center gap-2 px-4 text-xs hover:bg-white/5">
        <span className="font-semibold text-ink2">{r.name}</span>
        <span className={cx('num font-bold', r.stale && 'opacity-40')}>{fmtPrice(r.price, r.decimals)}</span>
        <span className={cx('num', (r.change1h ?? 0) >= 0 ? 'text-up' : 'text-down')}>{fmtSigned(r.change1h)}</span>
      </Link>
    ));
  return (
    <div dir="ltr" className="overflow-hidden border-b border-line bg-panel/60">
      <div className="marquee flex h-9 w-max">
        {items(false)}
        <div className="flex" aria-hidden>
          {items(true)}
        </div>
      </div>
    </div>
  );
}

function FeedBanner() {
  const { t } = useI18n();
  const feedOk = useFeedOk();
  const dbDown = useLive((s) => s.status?.database === false);
  const ok = feedOk && !dbDown;
  const socket = useLive((s) => s.socket);
  const st = useLive((s) => s.status);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (ok) return setShow(false);
    const id = setTimeout(() => setShow(true), 4000);
    return () => clearTimeout(id);
  }, [ok]);
  if (!show || ok) return null;
  const state = socket !== 'open' ? 'server' : (st?.state ?? 'connecting');
  return (
    <div role="status" className="mb-4 flex items-center gap-3 rounded-xl border border-warn/40 bg-warn/10 px-4 py-3 text-sm">
      <TriangleAlert size={18} className="shrink-0 text-warn" aria-hidden />
      <span>
        {feedOk ? <b>{t('feed.db.blocked')}</b> : <><b>{t(`feed.${state}`)}</b> — {t('feed.blocked')}</>}
      </span>
    </div>
  );
}

function RiskGate() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(localStorage.getItem('sh.risk') !== '1'), []);
  const accept = () => {
    localStorage.setItem('sh.risk', '1');
    setOpen(false);
  };
  return (
    <Modal open={open} onClose={accept} title={<span className="flex items-center gap-2"><TriangleAlert className="text-warn" size={20} aria-hidden />{t('risk.title')}</span>}>
      <p className="leading-loose text-ink2">{t('risk.long')}</p>
      <Button variant="primary" className="mt-5 w-full" onClick={accept}>
        {t('risk.ok')}
      </Button>
    </Modal>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { t, lang, setLang } = useI18n();
  const prefs = usePrefs();
  const path = usePathname();
  const [drawer, setDrawer] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);
  const compact = mounted && prefs.collapsed;
  const title = NAV.find((n) => n.href === path);
  const Collapse = compact ? PanelRightOpen : PanelRightClose;

  return (
    <MotionConfig reducedMotion="user">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2 focus:text-bg">
        {t('nav.dashboard')}
      </a>
      <div className="flex min-h-dvh">
        <aside className={cx('sticky top-0 hidden h-dvh shrink-0 flex-col border-e border-line bg-panel/70 p-3 backdrop-blur-xl transition-[width] duration-300 lg:flex', compact ? 'w-[4.75rem]' : 'w-60')}>
          <Link href="/" className={cx('mb-5 flex h-12 items-center px-1.5', compact && 'justify-center')} aria-label="SPIKE HUNTER">
            <Logo compact={compact} />
          </Link>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <NavList compact={compact} />
          </div>
          <Button variant="ghost" size="sm" className="mt-2 w-full" onClick={() => setPrefs({ collapsed: !prefs.collapsed })} aria-label={compact ? t('nav.expand') : t('nav.collapse')}>
            <Collapse size={17} className="ltr:-scale-x-100" />
            {!compact && t('nav.collapse')}
          </Button>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="sticky top-0 z-30 bg-bg/85 backdrop-blur-xl">
            <PriceStrip />
            <header className="flex h-14 items-center gap-2 border-b border-line px-3 sm:px-6">
              <Button variant="ghost" size="sm" className="px-2! lg:hidden" onClick={() => setDrawer(true)} aria-label={t('nav.more')}>
                <Menu size={20} />
              </Button>
              <h1 className="truncate text-base font-bold sm:text-lg">{title ? t(title.key) : 'SPIKE HUNTER'}</h1>
              <div className="ms-auto flex items-center gap-2">
                <FeedBadge />
                <Button variant="ghost" size="sm" className="px-2!" aria-pressed={prefs.sound} aria-label={t('al.sound')} title={t('al.sound')} onClick={() => setPrefs({ sound: !prefs.sound })}>
                  {mounted && !prefs.sound ? <VolumeX size={18} /> : <Volume2 size={18} />}
                </Button>
                <Button variant="ghost" size="sm" className="px-2!" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} aria-label={t('set.language')}>
                  <Languages size={18} />
                  <span lang={lang === 'ar' ? 'en' : 'ar'}>{lang === 'ar' ? 'EN' : 'عربي'}</span>
                </Button>
              </div>
            </header>
          </div>

          <main id="main" className="mx-auto w-full max-w-[1500px] flex-1 px-3 pt-4 pb-6 sm:px-6 sm:pt-6">
            <FeedBanner />
            {children}
          </main>
          <footer className="border-t border-line px-4 pt-4 pb-24 text-center text-xs leading-relaxed text-ink3 lg:pb-4">
            <TriangleAlert size={13} className="me-1.5 inline text-warn" aria-hidden />
            {t('risk.short')}
          </footer>
        </div>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-panel/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden">
        {NAV.filter((n) => n.href in BOTTOM).map(({ href, icon: Icon }) => (
          <Link key={href} href={href} aria-current={path === href ? 'page' : undefined} className={cx('flex h-15 flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold', path === href ? 'text-accent' : 'text-ink3')}>
            <Icon size={20} aria-hidden />
            <span className="max-w-full truncate">{t(BOTTOM[href]!)}</span>
          </Link>
        ))}
        <button type="button" onClick={() => setDrawer(true)} className="flex h-15 flex-col items-center justify-center gap-1 text-[10px] font-semibold text-ink3">
          <Menu size={20} aria-hidden />
          {t('nav.more')}
        </button>
      </nav>

      <AnimatePresence>
        {drawer && (
          <motion.div className="fixed inset-0 z-40 bg-bg/70 backdrop-blur-sm lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setDrawer(false)}>
            <motion.aside
              className="absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col border-e border-line2 bg-panel p-4"
              initial={{ x: lang === 'ar' ? 300 : -300 }}
              animate={{ x: 0 }}
              exit={{ x: lang === 'ar' ? 300 : -300 }}
              transition={{ type: 'spring', bounce: 0, duration: 0.35 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-5 flex items-center justify-between">
                <Logo />
                <Button variant="ghost" size="sm" className="px-2!" onClick={() => setDrawer(false)} aria-label={t('nav.close')}>
                  <X size={20} />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <NavList onNavigate={() => setDrawer(false)} />
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
      <AlertCenter />
      <RiskGate />
    </MotionConfig>
  );
}
