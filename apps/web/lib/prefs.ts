'use client';
import { useSyncExternalStore } from 'react';

/** Alert preferences of this browser only. */
export interface DevicePrefs {
  sound: boolean;
  volume: number;
  notify: boolean;
  symbols: string[] | null;
  minScore: number;
  events: { signal: boolean; near: boolean; targets: boolean; stop: boolean; closed: boolean; feed: boolean };
  collapsed: boolean;
}
const DEFAULT: DevicePrefs = {
  sound: true, volume: 0.6, notify: false, symbols: null, minScore: 0, collapsed: false,
  events: { signal: true, near: true, targets: true, stop: true, closed: true, feed: true },
};
const KEY = 'sh.prefs';
let cache: DevicePrefs | null = null;
const listeners = new Set<() => void>();

export function getPrefs(): DevicePrefs {
  if (cache) return cache;
  if (typeof window === 'undefined') return DEFAULT;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<DevicePrefs>;
    cache = { ...DEFAULT, ...v, events: { ...DEFAULT.events, ...v.events } };
  } catch {
    cache = DEFAULT;
  }
  return cache;
}
export function setPrefs(p: Partial<DevicePrefs>): void {
  cache = { ...getPrefs(), ...p };
  localStorage.setItem(KEY, JSON.stringify(cache));
  for (const l of listeners) l();
}
export const usePrefs = (): DevicePrefs =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getPrefs,
    () => DEFAULT,
  );
