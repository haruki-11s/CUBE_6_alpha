import { describe, expect, it } from 'vitest';
import { ALL_SFX, sfxKey, type SfxSpec, type Stereo } from '../src/ui/sfx';
import { renderSfxExtra, renderSfxNew, type ExtraSfxId } from '../src/ui/sfxNew';

const SR = 48000;

function peakOf({ l, r }: Stereo): number {
  let peak = 0;
  for (let i = 0; i < l.length; i++) peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
  return peak;
}

function loudest50ms({ l, r }: Stereo): number {
  const w = Math.round(0.05 * SR);
  let acc = 0, best = 0;
  for (let i = 0; i < l.length; i++) {
    acc += (l[i] * l[i] + r[i] * r[i]) / 2;
    if (i >= w) acc -= (l[i - w] * l[i - w] + r[i - w] * r[i - w]) / 2;
    best = Math.max(best, acc / w);
  }
  return Math.sqrt(best);
}

describe('redesigned sound effects (sfxNew)', () => {
  const rendered = ALL_SFX.map(s => [sfxKey(s), renderSfxNew(s, SR)] as const);

  it.each(rendered)('%s is clean: finite, no clipping, no DC, silent ends', (_key, out) => {
    const { l, r, wet } = out;
    expect(l.length).toBe(r.length);
    expect(l.length / SR).toBeGreaterThan(0.012);
    expect(l.length / SR).toBeLessThan(2.2);
    let sum = 0;
    for (let i = 0; i < l.length; i++) {
      expect(Number.isFinite(l[i]) && Number.isFinite(r[i])).toBe(true);
      sum += l[i] + r[i];
    }
    const peak = peakOf(out);
    expect(peak).toBeLessThan(0.5);
    expect(peak).toBeGreaterThan(0.01);
    expect(Math.abs(sum / (2 * l.length))).toBeLessThan(1e-3);
    expect(Math.max(Math.abs(l[0]), Math.abs(r[0]))).toBeLessThan(0.02 * peak);
    expect(Math.max(Math.abs(l[l.length - 1]), Math.abs(r[r.length - 1]))).toBeLessThan(1e-3 * peak);
    expect(wet).toBeGreaterThanOrEqual(0);
    expect(wet).toBeLessThanOrEqual(0.5);
  });

  it.each(['winReveal', 'loseReveal', 'warn5', 'tick10'] as ExtraSfxId[])('extra cue (%s) is clean, finite, no DC, silent ends', id => {
    const out = renderSfxExtra(id, SR);
    const { l, r, wet } = out;
    expect(l.length).toBe(r.length);
    expect(l.length / SR).toBeGreaterThan(0.05);
    expect(l.length / SR).toBeLessThan(2.2);
    let sum = 0;
    for (let i = 0; i < l.length; i++) {
      expect(Number.isFinite(l[i]) && Number.isFinite(r[i])).toBe(true);
      sum += l[i] + r[i];
    }
    const peak = peakOf(out);
    expect(peak).toBeLessThan(0.5);
    expect(peak).toBeGreaterThan(0.01);
    expect(Math.abs(sum / (2 * l.length))).toBeLessThan(1e-3);
    expect(Math.max(Math.abs(l[0]), Math.abs(r[0]))).toBeLessThan(0.02 * peak);
    expect(Math.max(Math.abs(l[l.length - 1]), Math.abs(r[r.length - 1]))).toBeLessThan(1e-3 * peak);
    expect(wet).toBeGreaterThanOrEqual(0);
    expect(wet).toBeLessThanOrEqual(0.5);
  });

  it('keeps boom balanced near check and win instead of jumping +10 dB louder', () => {
    const db = (s: SfxSpec) => 20 * Math.log10(loudest50ms(renderSfxNew(s, SR)));
    const boomDb = db({ id: 'boom' });
    const checkDb = db({ id: 'check' });
    const winDb = db({ id: 'win' });
    expect(boomDb).toBeLessThan(checkDb + 3.5);
    expect(boomDb).toBeGreaterThan(winDb - 8);
  });
});
