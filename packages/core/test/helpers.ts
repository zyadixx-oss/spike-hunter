import fixture from './fixtures/boom500-36h.json' with { type: 'json' };
import type { Tick } from '../src/index.ts';

/** 36 hours of real BOOM500 ticks recorded from Deriv's public API (delta encoded). */
export function realTicks(): Tick[] {
  const missing = new Set<number>(fixture.missing);
  const out: Tick[] = [];
  let v = 0;
  let k = 0;
  for (let i = 0; k < fixture.deltas.length; i++) {
    if (missing.has(i)) continue;
    v += fixture.deltas[k++]!;
    out.push({ epoch: fixture.start + i, quote: v / fixture.scale });
  }
  return out;
}
