/**
 * Finalized CUBE 6 sound effects:
 * Calm near-future board-game acoustics — sculpted aerodynamic motion, obsidian/ceramic
 * tactile contacts, poised crystalline harmonies, unified chronometer countdown, and balanced dynamics.
 */
import { ANIM, arch, cubicSpeed, moveLanding, roundSpeed, type Sfx, type SfxSpec, type Side } from './sfx';

export type ExtraSfxId = 'winReveal' | 'loseReveal' | 'warn5' | 'tick10';

const TAU = 2 * Math.PI;
const NOTE = {
  D3: 146.83, E3: 164.81, F3: 174.61, Fs3: 185.0, Gs3: 207.65, A3: 220.0, B3: 246.94,
  Cs4: 277.18, D4: 293.66, E4: 329.63, Fs4: 369.99, Gs4: 415.3,
  A4: 440, B4: 493.88, C5: 523.25, Cs5: 554.37, D5: 587.33, E5: 659.26, Fs5: 739.99,
  A5: 880, B5: 987.77, C6: 1046.5, Cs6: 1108.73, D6: 1174.66, E6: 1318.51, Fs6: 1479.98,
  A6: 1760, B6: 1975.53, Cs7: 2217.46, D7: 2349.32, E7: 2637.02, Fs7: 2959.96,
} as const;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const glide = (a: number, b: number, x: number): number => a * Math.pow(b / a, Math.min(1, Math.max(0, x)));
const decayStep = (tau: number, sr: number): number => Math.exp(-1 / (tau * sr));

function panGains(p: number): [number, number] {
  if (p === 0) return [1, 1];
  const a = (Math.max(-1, Math.min(1, p)) + 1) * Math.PI / 4;
  return [Math.SQRT2 * Math.cos(a), Math.SQRT2 * Math.sin(a)];
}

function tailFade(i: number, n: number): number {
  const s = n * 0.88;
  return i < s ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * (i - s) / (n - s));
}

interface Coef { k: number; a1: number; a2: number; a3: number }
function coef(fc: number, q: number, sr: number): Coef {
  const g = Math.tan(Math.PI * Math.min(fc, sr * 0.45) / sr), k = 1 / q, a1 = 1 / (1 + g * (g + k));
  return { k, a1, a2: g * a1, a3: g * g * a1 };
}

class Svf {
  private s1 = 0;
  private s2 = 0;
  lp = 0;
  bp = 0;
  hp = 0;
  tick(x: number, c: Coef): void {
    const v3 = x - this.s2;
    const v1 = c.a1 * this.s1 + c.a2 * v3;
    const v2 = this.s2 + c.a2 * this.s1 + c.a3 * v3;
    this.s1 = 2 * v1 - this.s1;
    this.s2 = 2 * v2 - this.s2;
    this.lp = v2;
    this.bp = c.k * v1;
    this.hp = x - c.k * v1 - v2;
  }
}

class Mix {
  readonly l: Float32Array<ArrayBuffer>;
  readonly r: Float32Array<ArrayBuffer>;
  wet = 0;
  constructor(readonly sr: number, seconds: number) {
    const n = Math.ceil(seconds * sr);
    this.l = new Float32Array(n);
    this.r = new Float32Array(n);
  }
  add(i: number, vl: number, vr: number): void {
    if (i >= 0 && i < this.l.length) {
      this.l[i] += vl;
      this.r[i] += vr;
    }
  }
  done(peakDb: number): Sfx {
    const n = this.l.length, sr = this.sr;
    const hl = new Svf(), hr = new Svf(), c = coef(28, 0.7, sr);
    let peak = 0;
    for (let i = 0; i < n; i++) {
      hl.tick(this.l[i], c);
      hr.tick(this.r[i], c);
      this.l[i] = hl.hp;
      this.r[i] = hr.hp;
      peak = Math.max(peak, Math.abs(hl.hp), Math.abs(hr.hp));
    }
    if (peak <= 0) return { l: new Float32Array(1), r: new Float32Array(1), wet: 0 };
    const k = Math.pow(10, peakDb / 20) / peak;
    const floor = peak * Math.pow(10, -76 / 20);
    let end = n;
    while (end > 1 && Math.abs(this.l[end - 1]) < floor && Math.abs(this.r[end - 1]) < floor) end--;
    end = Math.min(n, end + Math.round(0.004 * sr));
    const fade = Math.min(end, Math.round(0.008 * sr));
    const l = this.l.slice(0, end), r = this.r.slice(0, end);
    for (let i = 0; i < end; i++) {
      const f = i < end - fade ? 1 : (end - i) / fade;
      l[i] *= k * f;
      r[i] *= k * f;
    }
    return { l, r, wet: this.wet };
  }
}

/** Crisp resonant impulse (clean hardware click / ceramic strike). */
function impulse(m: Mix, at: number, f: number, q: number, gain: number, pan = 0): void {
  const sr = m.sr, sv = new Svf(), c = coef(f, q, sr);
  const n = Math.max(24, Math.round(8.5 * q / (Math.PI * f) * sr));
  const out = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    sv.tick(i === 3 ? 0.5 : i === 2 || i === 4 ? 0.25 : 0, c);
    out[i] = sv.bp * tailFade(i, n);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  if (peak <= 0) return;
  const [gl, gr] = panGains(pan), g = gain / peak, i0 = Math.round(at * sr);
  for (let i = 0; i < n; i++) m.add(i0 + i, out[i] * g * gl, out[i] * g * gr);
}

/** Tuned modal bar/ceramic partial cluster: pure, clean, acoustic-digital ring. */
function modal(
  m: Mix, at: number,
  partials: readonly { f: number; decay: number; amp: number; pan?: number }[],
  attack = 0.0008,
): void {
  const sr = m.sr, i0 = Math.round(at * sr), nAtt = Math.max(2, attack * sr);
  for (const p of partials) {
    const n = Math.round(p.decay * 6.5 * sr + nAtt);
    const w = TAU * p.f / sr, c = 2 * Math.cos(w), dA = decayStep(p.decay, sr);
    const [gl, gr] = panGains(p.pan ?? 0);
    let y1 = 0, y2 = -Math.sin(w), a = p.amp;
    for (let i = 0; i < n; i++) {
      const y = c * y1 - y2;
      y2 = y1;
      y1 = y;
      const att = i < nAtt ? Math.sin(Math.PI / 2 * i / nAtt) ** 2 : 1;
      const v = y * a * att * tailFade(i, n);
      a *= dA;
      m.add(i0 + i, v * gl, v * gr);
    }
  }
}

/** Velvety FM glass bell / marble-on-glass strike (optional crisp inharmonic glass partial). */
function warmBell(
  m: Mix, at: number,
  o: {
    f: number; decay: number; gain: number;
    attack?: number; index?: number; indexDecay?: number; ratio?: number; glass?: number; pan?: number;
  },
): void {
  const sr = m.sr, nAtt = (o.attack ?? 0.006) * sr;
  const n = Math.round(o.decay * 5.6 * sr + nAtt), i0 = Math.round(at * sr);
  const w0 = TAU * o.f / sr, ratio = o.ratio ?? 1;
  const dA = decayStep(o.decay, sr), dI = decayStep(o.indexDecay ?? 0.045, sr), dG = decayStep(0.011, sr);
  const [gl, gr] = panGains(o.pan ?? 0);
  let pc = 0, pm = 0, pg = 0, a = o.gain, idx = o.index ?? 0.5, gls = o.glass ?? 0;
  for (let i = 0; i < n; i++) {
    pc += w0;
    pm += w0 * ratio;
    let s = Math.sin(pc + idx * Math.sin(pm));
    idx *= dI;
    if (gls > 1e-4) {
      pg += w0 * 3.53;
      s += gls * Math.sin(pg);
      gls *= dG;
    }
    const att = i < nAtt ? Math.sin(Math.PI / 2 * i / nAtt) ** 2 : 1;
    const v = s * a * att * tailFade(i, n);
    a *= dA;
    m.add(i0 + i, v * gl, v * gr);
  }
}

/** Short damped solid-body thud (tight filtered noise burst). */
function tapBody(
  m: Mix, at: number,
  modes: readonly { f: number; q: number; decay: number; amp: number }[],
  seed = 31, pan = 0,
): void {
  const sr = m.sr, i0 = Math.round(at * sr), nAtt = 0.0004 * sr;
  const [gl, gr] = panGains(pan);
  for (const md of modes) {
    const n = Math.round(md.decay * 6.5 * sr + nAtt), rnd = rng(seed++);
    const f = new Svf(), c = coef(md.f, md.q, sr), dA = decayStep(md.decay, sr);
    let a = md.amp * Math.sqrt(1.4 * md.q * sr / (Math.PI * md.f));
    for (let i = 0; i < n; i++) {
      f.tick(rnd() * 2 - 1, c);
      const g = a * Math.min(1, i / nAtt) * tailFade(i, n);
      a *= dA;
      m.add(i0 + i, f.bp * g * gl, f.bp * g * gr);
    }
  }
}

/** Smooth tonal glide (used sparingly for reverse/undo cues). */
function magGlide(
  m: Mix, at: number, dur: number,
  fStart: number, fEnd: number,
  env: (x: number) => number,
  gain: number,
  harm2 = 0.28,
  panFn?: (x: number) => number,
): void {
  const sr = m.sr, n = Math.round(dur * sr), i0 = Math.round(at * sr);
  let ph = 0, gl = 1, gr = 1;
  for (let i = 0; i < n; i++) {
    const x = i / n, e = env(x);
    if (i % 16 === 0 && panFn) [gl, gr] = panGains(panFn(x));
    const f = glide(fStart, fEnd, x);
    ph += TAU * f / sr;
    const v = (Math.sin(ph) + harm2 * Math.sin(ph * 2.003) + 0.08 * Math.sin(ph * 3.01)) * e * gain * tailFade(i, n);
    m.add(i0 + i, v * gl, v * gr);
  }
}

/** Inertia-arched magnetic motion: swells smoothly through mid-travel and settles into stop. */
function archedGlide(
  m: Mix, at: number, dur: number,
  fEdge: number, fPeak: number,
  env: (x: number) => number,
  gain: number,
  harm2 = 0.22,
  panFn?: (x: number) => number,
): void {
  const sr = m.sr, n = Math.round(dur * sr), i0 = Math.round(at * sr);
  let ph = 0, gl = 1, gr = 1;
  for (let i = 0; i < n; i++) {
    const x = i / n, e = env(x);
    if (i % 16 === 0 && panFn) [gl, gr] = panGains(panFn(x));
    const f = fEdge + (fPeak - fEdge) * Math.sin(Math.PI * x);
    ph += TAU * f / sr;
    const v = (Math.sin(ph) + harm2 * Math.sin(ph * 1.998) + 0.06 * Math.sin(ph * 3.0)) * e * gain * tailFade(i, n);
    m.add(i0 + i, v * gl, v * gr);
  }
}

/** Steady non-sliding harmonic whisper modulated by movement velocity (sleek kinetic carrier). */
function steadyShimmer(
  m: Mix, at: number, dur: number,
  freqs: readonly { f: number; amp: number }[],
  env: (x: number) => number,
  panFn?: (x: number) => number,
): void {
  const sr = m.sr, n = Math.round(dur * sr), i0 = Math.round(at * sr);
  const phs = freqs.map(() => 0);
  const ws = freqs.map(x => TAU * x.f / sr);
  let gl = 1, gr = 1;
  for (let i = 0; i < n; i++) {
    const x = i / n, e = env(x) * tailFade(i, n);
    if (i % 16 === 0 && panFn) [gl, gr] = panGains(panFn(x));
    let v = 0;
    for (let k = 0; k < freqs.length; k++) {
      phs[k] += ws[k];
      v += Math.sin(phs[k]) * freqs[k].amp;
    }
    m.add(i0 + i, v * e * gl, v * e * gr);
  }
}

/** Controlled short sub-drop with configurable soft attack (0.02s+ avoids startling transient). */
function subDrop(
  m: Mix, at: number, f0: number, f1: number, bend: number, decay: number, gain: number, attack = 0.001,
): void {
  const sr = m.sr, nAtt = Math.max(2, attack * sr);
  const n = Math.round(decay * 6 * sr + nAtt), i0 = Math.round(at * sr);
  const dA = decayStep(decay, sr), dB = decayStep(bend, sr);
  let ph = 0, a = gain, df = f0 - f1;
  for (let i = 0; i < n; i++) {
    ph += TAU * (f1 + df) / sr;
    df *= dB;
    const att = i < nAtt ? Math.sin(Math.PI / 2 * i / nAtt) ** 2 : 1;
    const v = Math.sin(ph) * a * att * tailFade(i, n);
    a *= dA;
    m.add(i0 + i, v, v);
  }
}

interface SculptedAirOpts {
  dur: number;
  env: (x: number) => number;
  freq: (x: number, e: number) => number;
  q: number;
  gain: number;
  pan?: (x: number) => number;
  width?: number;
  low?: number;
  sheen?: number;
  sheenQ?: number;
  seed?: number;
}

/** Sculpted aerodynamic stream: silky band-passed air with optional tuned glass sheen. */
function sculptedAir(m: Mix, at: number, o: SculptedAirOpts): void {
  const sr = m.sr, n = Math.round(o.dur * sr), i0 = Math.round(at * sr);
  const { env, freq, pan, q, gain } = o;
  const sheen = o.sheen ?? 0, sq = o.sheenQ ?? 13;
  const rnd = rng(o.seed ?? 73);
  const w = o.width ?? 0.5, wc = Math.sqrt(1 - w), wi = Math.sqrt(w);
  const bl = new Svf(), br = new Svf(), tl = new Svf(), tr = new Svf(), hl = new Svf(), hr = new Svf();
  const hc = coef(o.low ?? 220, 0.7, sr);
  let c = hc, cs = hc, gl = 1, gr = 1;
  for (let i = 0; i < n; i++) {
    const x = i / n, e = env(x);
    if (i % 16 === 0) {
      const f = freq(x, e);
      c = coef(f, q, sr);
      if (sheen) cs = coef(f, sq, sr);
      if (pan) [gl, gr] = panGains(pan(x));
    }
    const common = rnd() * 2 - 1;
    const nl = wc * common + wi * (rnd() * 2 - 1);
    const nr = wc * common + wi * (rnd() * 2 - 1);
    bl.tick(nl, c);
    br.tick(nr, c);
    let vl = bl.bp, vr = br.bp;
    if (sheen) {
      tl.tick(nl, cs);
      tr.tick(nr, cs);
      vl += sheen * tl.bp;
      vr += sheen * tr.bp;
    }
    hl.tick(vl, hc);
    hr.tick(vr, hc);
    const g = e * gain * tailFade(i, n);
    m.add(i0 + i, hl.hp * g * gl, hr.hp * g * gr);
  }
}

/** Sleek near-future chronometer escapement pulse ("チク／タク" shared across 10s, 5s, and 4–1s). */
function chronoPulse(
  m: Mix, at: number,
  o: { fImp: number; fBody: number; fTone: number; toneDecay?: number; toneAmp?: number; gain?: number; pan?: number; seed?: number },
): void {
  const g = o.gain ?? 1;
  const pan = o.pan ?? 0;
  // Crisp quartz-escapement snap
  impulse(m, at, o.fImp, 2.25, 0.56 * g, pan);
  // Tight mechanical watch-housing tick (gives unmistakable tick-tock character without harshness)
  tapBody(m, at, [
    { f: o.fBody, q: 3.1, decay: 0.0034, amp: 0.44 * g },
    { f: o.fBody * 0.44, q: 2.5, decay: 0.0046, amp: 0.22 * g },
  ], o.seed ?? 71, pan);
  // Ultra-clean short optical quartz harmonic (sleek & near-future, never shrill or ringing)
  modal(m, at, [
    { f: o.fTone, decay: o.toneDecay ?? 0.012, amp: (o.toneAmp ?? 0.24) * g, pan },
    { f: o.fTone * 1.5, decay: (o.toneDecay ?? 0.012) * 0.55, amp: (o.toneAmp ?? 0.24) * 0.28 * g, pan },
  ], 0.0003);
}

function ceramicDock(m: Mix, at: number, side: Side): void {
  const k = side === 'O' ? 1 : 0.92;
  impulse(m, at, 2550 * k, 1.4, 0.62);
  tapBody(m, at, [
    { f: 210 * k, q: 2.2, decay: 0.013, amp: 0.34 },
    { f: 640 * k, q: 3.0, decay: 0.009, amp: 0.38 },
    { f: 1320 * k, q: 4.0, decay: 0.006, amp: 0.22 },
  ], side === 'O' ? 13 : 19);
  modal(m, at, [
    { f: 88 * k, decay: 0.018, amp: 0.38 },
    { f: side === 'O' ? NOTE.E6 : NOTE.B5, decay: 0.044, amp: 0.22 },
    { f: side === 'O' ? NOTE.A6 : NOTE.E6, decay: 0.022, amp: 0.12 },
  ], 0.0005);
}

/** Ambient two-chord glass pad resolution (Stage 2 Victory Result reveal). */
function renderWinRevealPad(sr: number): Sfx {
  const m = new Mix(sr, 2.02);
  modal(m, 0, [
    { f: NOTE.A4, decay: 0.22, amp: 0.45, pan: -0.2 },
    { f: NOTE.E5, decay: 0.22, amp: 0.42, pan: 0.2 },
    { f: NOTE.B5, decay: 0.18, amp: 0.26, pan: 0 },
  ], 0.016);
  modal(m, 0.26, [
    { f: NOTE.D3, decay: 0.25, amp: 0.26 },
    { f: NOTE.D5, decay: 0.25, amp: 0.52, pan: -0.22 },
    { f: NOTE.Fs5, decay: 0.25, amp: 0.54, pan: 0.22 },
    { f: NOTE.A5, decay: 0.23, amp: 0.4, pan: -0.08 },
    { f: NOTE.D6, decay: 0.21, amp: 0.34, pan: 0.16 },
  ], 0.018);
  m.wet = 0.32;
  return m.done(PEAK.winReveal);
}

/** Consecutive 2-note low ceramic settle (Stage 2 Loss Result reveal). */
function renderLoseReveal(sr: number): Sfx {
  const m = new Mix(sr, 1.55);
  tapBody(m, 0, [{ f: 280, q: 2.5, decay: 0.016, amp: 0.24 }], 113);
  modal(m, 0, [
    { f: NOTE.A3, decay: 0.20, amp: 0.62, pan: 0.10 },
    { f: NOTE.E4, decay: 0.17, amp: 0.40, pan: -0.10 },
    { f: NOTE.Gs4, decay: 0.12, amp: 0.18, pan: 0 },
  ], 0.005);
  tapBody(m, 0.24, [{ f: 235, q: 2.4, decay: 0.018, amp: 0.22 }], 117);
  modal(m, 0.24, [
    { f: NOTE.Fs3, decay: 0.28, amp: 0.66, pan: -0.12 },
    { f: NOTE.Cs4, decay: 0.24, amp: 0.44, pan: 0.12 },
    { f: NOTE.E4, decay: 0.19, amp: 0.24, pan: 0 },
  ], 0.006);
  m.wet = 0.18;
  return m.done(PEAK.loseReveal);
}

/** Balanced peak levels (dBFS) calibrated so no sound jumps out harshly. */
const PEAK = {
  click: -16.5, hover: -26.5, 'toggle:1': -16.5, 'toggle:0': -18.0,
  open: -23.0, close: -24.5, whoosh: -21.0, invalid: -15.5,
  'tick:0': -16.5, 'tick:1': -16.2, tick10: -15.2, warn5: -15.0, byoyomi: -17.5, start: -16.2,
  select: -15.0, deselect: -17.5, preview: -17.0, confirm: -13.2, cancel: -17.5,
  'place:O': -8.5, 'place:X': -8.8, move: -16.5, rotate: -13.2, slide: -15.5,
  'turn:O': -17.6, 'turn:X': -17.6, check: -11.5, undo: -17.5,
  win: -12.5, winReveal: -13.5, lose: -16.0, loseReveal: -16.0, draw: -17.5, boom: -12.0, secret: -15.0,
} as const;

/** Renders the redesigned SE cues. */
export function renderSfxNew(s: SfxSpec, sr: number): Sfx {
  switch (s.id) {
    // ── UI ───────────────────────────────────────────────────────────────
    case 'click': {
      const m = new Mix(sr, 0.045);
      impulse(m, 0, 2700, 1.5, 0.55);
      tapBody(m, 0, [{ f: 1180, q: 3.0, decay: 0.005, amp: 0.32 }], 17);
      modal(m, 0, [{ f: NOTE.E6, decay: 0.01, amp: 0.14 }], 0.0003);
      return m.done(PEAK.click);
    }
    case 'hover': {
      const m = new Mix(sr, 0.024);
      impulse(m, 0, 4400, 1.8, 0.5);
      modal(m, 0, [{ f: NOTE.A6, decay: 0.006, amp: 0.12 }], 0.0003);
      return m.done(PEAK.hover);
    }
    case 'toggle': {
      const [f1, f2] = s.on ? [NOTE.A5, NOTE.E6] : [NOTE.E6, NOTE.A5];
      const m = new Mix(sr, 0.095);
      impulse(m, 0, 2400, 1.5, 0.38);
      modal(m, 0, [{ f: f1, decay: 0.018, amp: 0.24 }], 0.0005);
      impulse(m, 0.022, s.on ? 3200 : 2000, 1.5, 0.48);
      modal(m, 0.022, [{ f: f2, decay: 0.032, amp: 0.34 }], 0.0005);
      return m.done(PEAK[s.on ? 'toggle:1' : 'toggle:0']);
    }
    case 'open': {
      const m = new Mix(sr, 0.19);
      modal(m, 0, [
        { f: NOTE.A5, decay: 0.048, amp: 0.36, pan: -0.15 },
        { f: NOTE.E6, decay: 0.068, amp: 0.24, pan: 0.15 },
      ], 0.004);
      modal(m, 0.026, [{ f: NOTE.A6, decay: 0.055, amp: 0.28, pan: 0.2 }], 0.003);
      m.wet = 0.14;
      return m.done(PEAK.open);
    }
    case 'close': {
      const m = new Mix(sr, 0.15);
      modal(m, 0, [
        { f: NOTE.E6, decay: 0.032, amp: 0.3, pan: 0.12 },
        { f: NOTE.A5, decay: 0.045, amp: 0.38, pan: -0.12 },
      ], 0.002);
      m.wet = 0.1;
      return m.done(PEAK.close);
    }
    case 'whoosh': {
      // Approved: calm architectural layer-separation glide
      const m = new Mix(sr, 0.30);
      sculptedAir(m, 0, {
        dur: 0.27,
        env: x => arch(x, 0.4, 1.45),
        freq: x => (x < 0.4 ? glide(460, 1680, x / 0.4) : glide(1680, 960, (x - 0.4) / 0.6)),
        q: 0.92, gain: 0.58, width: 0.85, pan: x => -0.22 + 0.44 * x,
        low: 200, sheen: 0.8, sheenQ: 13, seed: 51,
      });
      archedGlide(m, 0.01, 0.24, 154, 192, x => arch(x, 0.42, 1.5), 0.2, 0.14, x => -0.18 + 0.36 * x);
      modal(m, 0.04, [
        { f: NOTE.A5, decay: 0.065, amp: 0.12, pan: -0.2 },
        { f: NOTE.E6, decay: 0.06, amp: 0.09, pan: 0.2 },
      ], 0.035);
      m.wet = 0.15;
      return m.done(PEAK.whoosh);
    }
    case 'invalid': {
      // Approved: legacy grounded low double-knock refined with clear lock-denial interval
      const m = new Mix(sr, 0.22);
      const hits: readonly [number, number, number, number, number][] = [
        [0.0, NOTE.Gs3, NOTE.D4, 360, 1.0],
        [0.08, NOTE.F3, NOTE.B3, 300, 0.88],
      ];
      for (const [at, f1, f2, bodyF, g] of hits) {
        impulse(m, at, bodyF * 3.1, 1.8, 0.34 * g);
        tapBody(m, at, [
          { f: bodyF, q: 2.3, decay: 0.011, amp: 0.48 * g },
          { f: bodyF * 2.1, q: 2.8, decay: 0.007, amp: 0.24 * g },
        ], at === 0 ? 63 : 69);
        modal(m, at, [
          { f: f1, decay: 0.026, amp: 0.56 * g },
          { f: f2, decay: 0.022, amp: 0.42 * g },
          { f: f1 * 2, decay: 0.012, amp: 0.16 * g },
        ], 0.0005);
      }
      m.wet = 0.04;
      return m.done(PEAK.invalid);
    }

    // ── Clock / Start ────────────────────────────────────────────────────
    case 'tick': {
      // Polished unified near-future chronometer tick ("チクタク" base — played alternating tick/tock on 4-1s)
      const m = new Mix(sr, 0.055);
      if (s.urgent) {
        chronoPulse(m, 0, {
          fImp: 3150, fBody: 1420, fTone: NOTE.E6, toneDecay: 0.011, toneAmp: 0.23, seed: 71,
        });
        m.wet = 0.03;
        return m.done(PEAK['tick:1']);
      }
      chronoPulse(m, 0, {
        fImp: 2700, fBody: 1240, fTone: NOTE.B5, toneDecay: 0.009, toneAmp: 0.16, seed: 73,
      });
      m.wet = 0.02;
      return m.done(PEAK['tick:0']);
    }
    case 'byoyomi': {
      const m = new Mix(sr, 0.55);
      for (const [at, pan] of [[0, -0.25], [0.12, 0.25]] as const) {
        impulse(m, at, 3400, 1.8, 0.35, pan);
        modal(m, at, [
          { f: NOTE.E6, decay: 0.11, amp: 0.65, pan },
          { f: NOTE.B6, decay: 0.065, amp: 0.25, pan },
        ], 0.001);
      }
      m.wet = 0.16;
      return m.done(PEAK.byoyomi);
    }
    case 'start': {
      // GAME START: warm velvety glass-pad resonance
      const m = new Mix(sr, 1.45);
      sculptedAir(m, 0, {
        dur: 0.30,
        env: x => arch(x, 0.28, 1.4),
        freq: x => glide(2200, 760, x),
        q: 0.78, gain: 0.28, width: 0.65, low: 180, sheen: 0.9, sheenQ: 12, seed: 47,
      });
      warmBell(m, 0.03, { f: NOTE.A4, decay: 0.30, gain: 0.78, attack: 0.008, index: 0.52, indexDecay: 0.05, pan: -0.18 });
      warmBell(m, 0.055, { f: NOTE.C5, decay: 0.28, gain: 0.66, attack: 0.008, index: 0.52, indexDecay: 0.05, pan: 0.18 });
      warmBell(m, 0.085, { f: NOTE.E5, decay: 0.25, gain: 0.42, attack: 0.01, index: 0.45, indexDecay: 0.04, pan: 0 });
      impulse(m, 0.085, 3200, 2.0, 0.14);
      m.wet = 0.24;
      return m.done(PEAK.start);
    }

    // ── Board ────────────────────────────────────────────────────────────
    case 'select': {
      const m = new Mix(sr, 0.07);
      impulse(m, 0, 3100, 1.6, 0.48);
      modal(m, 0, [{ f: NOTE.A6, decay: 0.022, amp: 0.32 }, { f: NOTE.E6, decay: 0.028, amp: 0.2 }], 0.0004);
      return m.done(PEAK.select);
    }
    case 'deselect': {
      const m = new Mix(sr, 0.06);
      impulse(m, 0, 2100, 1.6, 0.42);
      modal(m, 0, [{ f: NOTE.E6, decay: 0.018, amp: 0.28 }], 0.0004);
      return m.done(PEAK.deselect);
    }
    case 'preview': {
      const m = new Mix(sr, 0.042);
      impulse(m, 0, 3400, 1.8, 0.5);
      tapBody(m, 0, [{ f: 1450, q: 3.2, decay: 0.004, amp: 0.2 }], 29);
      modal(m, 0, [{ f: NOTE.D7, decay: 0.01, amp: 0.18 }], 0.0003);
      return m.done(PEAK.preview);
    }
    case 'confirm': {
      // Approved: crisp precision tactile two-stage switch click
      const m = new Mix(sr, 0.064);
      impulse(m, 0, 3050, 1.45, 0.72);
      impulse(m, 0.008, 4500, 1.85, 0.34);
      tapBody(m, 0, [
        { f: 1320, q: 3.0, decay: 0.0055, amp: 0.36 },
        { f: 520, q: 2.5, decay: 0.007, amp: 0.24 },
      ], 37);
      modal(m, 0, [
        { f: 118, decay: 0.011, amp: 0.22 },
        { f: NOTE.E6, decay: 0.015, amp: 0.17 },
      ], 0.0003);
      m.wet = 0.06;
      return m.done(PEAK.confirm);
    }
    case 'cancel': {
      const m = new Mix(sr, 0.06);
      impulse(m, 0, 1650, 1.6, 0.46);
      modal(m, 0, [{ f: NOTE.D6, decay: 0.014, amp: 0.24 }], 0.0004);
      return m.done(PEAK.cancel);
    }
    case 'place': {
      const m = new Mix(sr, 0.15);
      ceramicDock(m, 0, s.side);
      m.wet = 0.09;
      return m.done(PEAK[`place:${s.side}`]);
    }
    case 'move': {
      // Approved: mild sleek aerodynamic-shimmer glide (lands with place)
      const d = moveLanding(s.speed);
      const m = new Mix(sr, d + 0.012);
      const flightDur = d * 0.96;
      sculptedAir(m, 0, {
        dur: flightDur,
        env: x => Math.pow(cubicSpeed(x), 1.35),
        freq: (_x, e) => glide(520, 1720, Math.pow(e, 0.72)),
        q: 1.35, gain: 0.56, width: 0.45, pan: x => -0.18 + 0.36 * x,
        low: 280, sheen: 0.8, sheenQ: 14, seed: 61,
      });
      steadyShimmer(
        m, 0, flightDur,
        [{ f: NOTE.D5, amp: 0.11 }, { f: NOTE.A5, amp: 0.065 }],
        x => Math.pow(cubicSpeed(x), 1.45),
        x => -0.2 + 0.4 * x,
      );
      m.wet = 0.1;
      return m.done(PEAK.move);
    }
    case 'rotate': {
      // Polished knock-free rotation: sculpted aerodynamic wind-cut that curls smoothly to a frictionless halt (zero "コンッ")
      const d = ANIM.rotate / 1000 * roundSpeed(s.speed);
      const m = new Mix(sr, d + 0.12);
      const sweepDur = 0.94 * d;
      // Primary sculpted satin wind stream (rises with angular velocity, curls smoothly down into silence)
      sculptedAir(m, 0, {
        dur: sweepDur,
        env: x => Math.pow(cubicSpeed(x), 1.28),
        freq: (x, e) => (x < 0.56
          ? glide(520, 2680, Math.pow(e, 0.78))
          : glide(1480, 2680, Math.pow(e, 0.85))),
        q: 0.92, gain: 0.82, width: 0.68, pan: x => -0.30 + 0.60 * x,
        low: 220, sheen: 1.24, sheenQ: 14, seed: 83,
      });
      // Cohesive warm low-mid aerodynamic body (gives weight & 3D presence with zero knock)
      sculptedAir(m, 0, {
        dur: sweepDur * 0.94,
        env: x => Math.pow(cubicSpeed(x), 1.18),
        freq: (_x, e) => glide(210, 680, Math.pow(e, 0.8)),
        q: 0.98, gain: 0.38, width: 0.5, pan: x => -0.20 + 0.40 * x,
        low: 115, seed: 89,
      });
      m.wet = 0.12;
      return m.done(PEAK.rotate);
    }
    case 'slide': {
      // Polished slide matched to knock-free rotate: cohesive dual-layer satin-air "スーッ" glide (zero click)
      const d = ANIM.slide / 1000 * roundSpeed(s.speed);
      const m = new Mix(sr, d + 0.10);
      sculptedAir(m, 0, {
        dur: d * 0.96,
        env: x => Math.pow(cubicSpeed(x), 1.08),
        freq: (_x, e) => glide(880, 2250, Math.pow(e, 0.72)),
        q: 1.72, gain: 0.86, width: 0.78, pan: x => -0.40 + 0.80 * x,
        low: 420, sheen: 0.96, sheenQ: 15, seed: 137,
      });
      // Matched subtle warm air cushion (unifies slide timbre with rotate while staying purely airy "スーッ")
      sculptedAir(m, 0, {
        dur: d * 0.90,
        env: x => Math.pow(cubicSpeed(x), 1.16),
        freq: (_x, e) => glide(240, 560, Math.pow(e, 0.78)),
        q: 1.05, gain: 0.24, width: 0.56, pan: x => -0.32 + 0.64 * x,
        low: 130, seed: 141,
      });
      m.wet = 0.12;
      return m.done(PEAK.slide);
    }
    case 'turn': {
      // Turn handoff: tactile stone-ceramic contact + geometric optical pulse sliding left<->right by side.
      const m = new Mix(sr, 0.44);
      const isO = s.side === 'O';
      const p1 = isO ? -0.28 : 0.28;
      const p2 = isO ? 0.24 : -0.24;
      const fMain = isO ? NOTE.Fs6 : NOTE.Cs6;
      const fSub = isO ? NOTE.B5 : NOTE.Fs5;
      tapBody(m, 0, [
        { f: isO ? 780 : 620, q: 3.0, decay: 0.007, amp: 0.34 },
        { f: isO ? 1680 : 1340, q: 3.6, decay: 0.0045, amp: 0.24 },
      ], isO ? 171 : 177, p1);
      impulse(m, 0, isO ? 3200 : 2600, 2.1, 0.30, p1);
      modal(m, 0, [{ f: fSub, decay: 0.055, amp: 0.38, pan: p1 }], 0.0008);
      impulse(m, 0.068, isO ? 4100 : 3300, 2.4, 0.20, p2);
      modal(m, 0.068, [
        { f: fMain, decay: 0.078, amp: 0.48, pan: p2 },
        { f: fSub, decay: 0.088, amp: 0.24, pan: p2 },
      ], 0.0012);
      m.wet = 0.11;
      return m.done(PEAK[`turn:${s.side}`]);
    }
    case 'check': {
      // Check: poised glass-metal double tension pulse with subtle low B3 weight
      const m = new Mix(sr, 0.72);
      modal(m, 0, [{ f: NOTE.B3, decay: 0.14, amp: 0.28 }], 0.002);
      for (const [at, k, pan] of [[0, 1, -0.18], [0.095, 0.68, 0.18]] as const) {
        impulse(m, at, 3800, 1.5, 0.48 * k, pan);
        modal(m, at, [
          { f: NOTE.B5, decay: 0.13, amp: 0.62 * k, pan: -pan },
          { f: NOTE.E6, decay: 0.12, amp: 0.72 * k, pan },
          { f: NOTE.Fs6, decay: 0.075, amp: 0.32 * k, pan },
        ], 0.0008);
      }
      m.wet = 0.18;
      return m.done(PEAK.check);
    }
    case 'undo': {
      const m = new Mix(sr, 0.19);
      magGlide(m, 0, 0.13, 460, 230, x => arch(x, 0.65, 1.3), 0.34, 0.2, x => 0.2 - 0.4 * x);
      impulse(m, 0.13, 2100, 1.6, 0.42, -0.15);
      modal(m, 0.13, [{ f: NOTE.D6, decay: 0.022, amp: 0.25, pan: -0.15 }], 0.0005);
      m.wet = 0.08;
      return m.done(PEAK.undo);
    }

    // ── Results ──────────────────────────────────────────────────────────
    case 'win': {
      // Approved Stage 1: Calm, dignified two-phrase crystalline cadence (D-A-E -> Dmaj9 bloom)
      const m = new Mix(sr, 2.02);
      modal(m, 0, [
        { f: NOTE.D3, decay: 0.25, amp: 0.34, pan: -0.06 },
        { f: NOTE.A3, decay: 0.22, amp: 0.24, pan: 0.06 },
      ], 0.012);
      const rise: [number, number, number, number][] = [
        [0.0, NOTE.D5, 0.19, -0.22],
        [0.095, NOTE.A5, 0.19, 0],
        [0.19, NOTE.E6, 0.2, 0.22],
      ];
      for (const [at, f, dec, pan] of rise) {
        impulse(m, at, 3400, 2.2, 0.12, pan);
        modal(m, at, [
          { f, decay: dec, amp: 0.54, pan },
          { f: f * 2, decay: dec * 0.45, amp: 0.12, pan },
        ], 0.003);
      }
      const resAt = 0.34;
      impulse(m, resAt, 3800, 2.0, 0.14);
      modal(m, resAt, [
        { f: NOTE.D3, decay: 0.24, amp: 0.24 },
        { f: NOTE.D5, decay: 0.24, amp: 0.46, pan: -0.24 },
        { f: NOTE.Fs5, decay: 0.24, amp: 0.52, pan: 0.2 },
        { f: NOTE.A5, decay: 0.23, amp: 0.44, pan: -0.1 },
        { f: NOTE.E6, decay: 0.22, amp: 0.32, pan: 0.28 },
        { f: NOTE.Fs6 - 0.45, decay: 0.2, amp: 0.2, pan: -0.32 },
        { f: NOTE.Fs6 + 0.45, decay: 0.2, amp: 0.2, pan: 0.32 },
      ], 0.008);
      m.wet = 0.3;
      return m.done(PEAK.win);
    }
    case 'lose': {
      // Approved Stage 1: Minimal damped low ceramic resonance (single calm settling chord)
      const m = new Mix(sr, 1.15);
      tapBody(m, 0, [{ f: 280, q: 2.5, decay: 0.018, amp: 0.26 }], 113);
      modal(m, 0, [
        { f: NOTE.A3, decay: 0.26, amp: 0.65, pan: -0.1 },
        { f: NOTE.E4, decay: 0.22, amp: 0.42, pan: 0.1 },
        { f: NOTE.Gs4, decay: 0.15, amp: 0.2, pan: 0 },
      ], 0.005);
      m.wet = 0.16;
      return m.done(PEAK.lose);
    }
    case 'draw': {
      const m = new Mix(sr, 1.15);
      modal(m, 0, [
        { f: NOTE.E5, decay: 0.24, amp: 0.62, pan: -0.14 },
        { f: NOTE.B5, decay: 0.21, amp: 0.54, pan: 0.14 },
      ], 0.004);
      m.wet = 0.18;
      return m.done(PEAK.draw);
    }
    case 'boom': {
      // Self-destruct: calm melancholic ceramic power-down exhale (no startling transient)
      const m = new Mix(sr, 1.05);
      subDrop(m, 0.0, 104, 48, 0.11, 0.20, 0.48, 0.032);
      sculptedAir(m, 0.0, {
        dur: 0.46,
        env: x => arch(x, 0.28, 1.6),
        freq: x => glide(680, 175, x),
        q: 0.9, gain: 0.26, width: 0.75, low: 80, seed: 129,
      });
      modal(m, 0.015, [
        { f: NOTE.B3, decay: 0.22, amp: 0.46, pan: -0.14 },
        { f: NOTE.Fs4, decay: 0.18, amp: 0.32, pan: 0.14 },
      ], 0.016);
      modal(m, 0.16, [
        { f: NOTE.E3, decay: 0.26, amp: 0.48, pan: 0.12 },
        { f: NOTE.B3, decay: 0.22, amp: 0.36, pan: -0.12 },
        { f: NOTE.D4, decay: 0.16, amp: 0.24, pan: 0 },
      ], 0.018);
      m.wet = 0.22;
      return m.done(PEAK.boom);
    }
    case 'secret': {
      const m = new Mix(sr, 1.35);
      const notes: [number, number, number][] = [[0, NOTE.E6, -0.2], [0.07, NOTE.B6, 0.05], [0.14, NOTE.E7, 0.25]];
      for (const [at, f, pan] of notes) {
        impulse(m, at, 4200, 2.0, 0.18, pan);
        modal(m, at, [{ f, decay: 0.26, amp: 0.64, pan }], 0.0015);
      }
      m.wet = 0.26;
      return m.done(PEAK.secret);
    }
  }
}

/** Extra redesigned cues that sit alongside SfxSpec without breaking legacy sfx.ts tests. */
export function renderSfxExtra(id: ExtraSfxId, sr: number): Sfx {
  switch (id) {
    case 'winReveal':
      // Stage 2 of Victory Result: details & buttons unfold
      return renderWinRevealPad(sr);
    case 'loseReveal':
      // Stage 2 of Loss Result: details & buttons unfold (consecutive 2-note ceramic settle)
      return renderLoseReveal(sr);
    case 'warn5': {
      // Polished unified chronometer 5s alert: same escapement onset as 10s/4-1s + cool matte E5 -> C#5 (ミ -> ド♯)
      const m = new Mix(sr, 0.54);
      // Note 1: ミ (E5) with sleek chronometer escapement onset
      chronoPulse(m, 0, {
        fImp: 3050, fBody: 1380, fTone: NOTE.E6, toneDecay: 0.012, toneAmp: 0.16, gain: 0.52, pan: -0.13, seed: 75,
      });
      modal(m, 0.001, [
        { f: NOTE.E5, decay: 0.056, amp: 0.72, pan: -0.13 },
        { f: NOTE.E6, decay: 0.022, amp: 0.14, pan: -0.13 },
      ], 0.0015);
      // Note 2: ド♯ (C#5) with matching escapement settle
      chronoPulse(m, 0.118, {
        fImp: 2650, fBody: 1220, fTone: NOTE.Cs6, toneDecay: 0.014, toneAmp: 0.14, gain: 0.48, pan: 0.13, seed: 77,
      });
      modal(m, 0.119, [
        { f: NOTE.Cs5, decay: 0.095, amp: 0.76, pan: 0.13 },
        { f: NOTE.Cs6, decay: 0.028, amp: 0.12, pan: 0.13 },
      ], 0.0015);
      m.wet = 0.07;
      return m.done(PEAK.warn5);
    }
    case 'tick10': {
      // Polished unified chronometer 10s alert: sleek near-future "チク・タク" double escapement pulse
      const m = new Mix(sr, 0.24);
      chronoPulse(m, 0, {
        fImp: 3300, fBody: 1480, fTone: NOTE.E6, toneDecay: 0.013, toneAmp: 0.25, gain: 1.0, pan: -0.14, seed: 71,
      });
      chronoPulse(m, 0.132, {
        fImp: 2700, fBody: 1200, fTone: NOTE.B5, toneDecay: 0.015, toneAmp: 0.24, gain: 0.92, pan: 0.14, seed: 79,
      });
      m.wet = 0.04;
      return m.done(PEAK.tick10);
    }
  }
}
