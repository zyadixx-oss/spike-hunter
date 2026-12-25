'use client';
import type { AlertType } from '@spike/core';

let ctx: AudioContext | null = null;

/** Browsers only allow audio after a user gesture; call this from one. */
export function unlockAudio(): void {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
}

function tone(freq: number, at: number, dur: number, gain: number, type: OscillatorType = 'sine') {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  const t = ctx.currentTime + at;
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.05);
}

/** Distinct sounds: rising = signal/target, falling = stop, single soft = near. */
export function playAlert(type: AlertType, volume: number): void {
  if (!ctx || ctx.state !== 'running') return;
  const v = Math.max(0, Math.min(1, volume)) * 0.35;
  if (type === 'SIGNAL') [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.11, 0.28, v, 'triangle'));
  else if (type === 'TP1' || type === 'TP2' || type === 'TP3') [784, 1175].forEach((f, i) => tone(f, i * 0.12, 0.3, v));
  else if (type === 'SL' || type === 'INVALIDATED' || type === 'FEED_DOWN') [440, 294].forEach((f, i) => tone(f, i * 0.16, 0.35, v, 'sawtooth'));
  else tone(660, 0, 0.25, v * 0.7);
}
