/**
 * What every sound effect shares: the list of effects, the animation timings they are cut to, the
 * building blocks they are made of, and the room they play in. The sounds themselves are in sfxNew.ts.
 *
 * Every effect is rendered once into a dry stereo buffer by pure functions (no Web Audio needed, so
 * tests and tools can render them too); sound.ts plays the buffers and sends each through one shared
 * room (a convolution reverb whose impulse is made here too).
 */

export type Side = 'O' | 'X';

/** Everything the game can play. `speed` is the animation-duration multiplier (tween.ts). */
export type SfxSpec =
  | { id: 'click' } | { id: 'hover' } | { id: 'toggle'; on: boolean }
  | { id: 'open' } | { id: 'close' } | { id: 'whoosh' } | { id: 'invalid' }
  | { id: 'tick'; urgent: boolean } | { id: 'byoyomi' } | { id: 'start' }
  | { id: 'select' } | { id: 'deselect' } | { id: 'preview' } | { id: 'confirm' } | { id: 'cancel' }
  | { id: 'place'; side: Side } | { id: 'move'; speed: number }
  | { id: 'rotate'; speed: number } | { id: 'slide'; speed: number }
  | { id: 'turn'; side: Side } | { id: 'check' } | { id: 'undo' }
  | { id: 'win' } | { id: 'lose' } | { id: 'draw' } | { id: 'boom' } | { id: 'secret' };

export type Samples = Float32Array<ArrayBuffer>;
export interface Stereo { l: Samples; r: Samples }
/** A rendered effect: the dry sound, and how much of it goes to the shared room. */
export interface Sfx extends Stereo { wet: number }

/** Animation timings the sounds are cut to (ms at normal speed; scene3d.ts). */
export const ANIM = {
  /** a piece's flight; it lands (shockwave) at the end */
  moveFlight: 560,
  /** a layer turn: eases to 103.5 % over the first 80 %, then settles back */
  rotate: 600,
  /** a layer slide, ease-in-out over the whole time */
  slide: 600,
} as const;

/** When a moving piece touches down (s after its flight starts): sound.ts plays the place sound there. */
export function moveLanding(speed: number): number {
  return ANIM.moveFlight / 1000 * roundSpeed(speed);
}

export function sfxKey(s: SfxSpec): string {
  switch (s.id) {
    case 'toggle': return `toggle:${s.on ? 1 : 0}`;
    case 'tick': return `tick:${s.urgent ? 1 : 0}`;
    case 'place': case 'turn': return `${s.id}:${s.side}`;
    case 'move': case 'rotate': case 'slide': return `${s.id}:${roundSpeed(s.speed)}`;
    default: return s.id;
  }
}

export function roundSpeed(speed: number): number {
  return Math.round(Math.min(3, Math.max(0.1, speed)) * 100) / 100;
}

// ═══════════════════════════════ Building blocks ═══════════════════════════

/** Small deterministic PRNG (mulberry32): the same sound every time a buffer is rendered. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 0 → 1 → 0 over x ∈ [0, 1], peaking at `peak`; `tail` > 1 makes the fall quicker at first. */
export function arch(x: number, peak: number, tail = 1): number {
  if (x <= 0 || x >= 1) return 0;
  if (x < peak) return 0.5 - 0.5 * Math.cos(Math.PI * x / peak);
  return Math.pow(0.5 + 0.5 * Math.cos(Math.PI * (x - peak) / (1 - peak)), tail);
}

/** Speed of an ease-in-out-cubic motion (tween.ts) at progress u, scaled to 1 at its fastest. */
export function cubicSpeed(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  const m = Math.min(u, 1 - u);
  return 4 * m * m;
}

/** Exponential glide from a to b as x goes 0 → 1. */
export const glide = (a: number, b: number, x: number): number => a * Math.pow(b / a, Math.min(1, Math.max(0, x)));

/** Raised-cosine fade over the last 12 % of a voice, so nothing is cut off with a click. */
export function tailFade(i: number, n: number): number {
  const s = n * 0.88;
  return i < s ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * (i - s) / (n - s));
}

export interface Coef { k: number; a1: number; a2: number; a3: number }
export function coef(fc: number, q: number, sr: number): Coef {
  const g = Math.tan(Math.PI * Math.min(fc, sr * 0.45) / sr), k = 1 / q, a1 = 1 / (1 + g * (g + k));
  return { k, a1, a2: g * a1, a3: g * g * a1 };
}

/** Topology-preserving state-variable filter (Simper / Zavalishin): stays clean under fast sweeps. */
export class Svf {
  private s1 = 0;
  private s2 = 0;
  lp = 0;
  /** band-pass with unity gain at the centre */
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

/**
 * The room every sound shares (a convolution reverb in sound.ts): 10 ms of pre-delay, then a
 * smooth noise tail that falls 60 dB over `rt60` seconds and darkens as it goes. The two sides
 * are independent (width); each has unit energy, so a send level of x returns a steady sound at
 * about x of its level.
 */
export function roomImpulse(sr: number, rt60 = 0.8): Stereo {
  const pre = Math.round(0.01 * sr), n = pre + Math.round(rt60 * 1.1 * sr);
  const side = (seed: number): Samples => {
    const h = new Float32Array(n), rnd = rng(seed);
    const lp = new Svf(), hp = new Svf(), hc = coef(220, 0.7, sr);
    const step = Math.pow(10, -3 / (rt60 * sr)); // −60 dB over rt60
    let c = hc, energy = 0, env = 1;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / sr;
      if ((i - pre) % 32 === 0) c = coef(glide(11000, 2400, t / rt60), 0.6, sr);
      lp.tick(rnd() * 2 - 1, c);
      hp.tick(lp.lp, hc);
      h[i] = hp.hp * env * Math.min(1, t / 0.004) * tailFade(i - pre, n - pre);
      env *= step;
      energy += h[i] * h[i];
    }
    const k = 1 / Math.sqrt(energy);
    for (let i = pre; i < n; i++) h[i] *= k;
    return h;
  };
  return { l: side(101), r: side(202) };
}

/** One of each sound (all speeds and sides), for tests and previews. */
export const ALL_SFX: readonly SfxSpec[] = [
  { id: 'click' }, { id: 'hover' }, { id: 'toggle', on: true }, { id: 'toggle', on: false },
  { id: 'open' }, { id: 'close' }, { id: 'whoosh' }, { id: 'invalid' },
  { id: 'tick', urgent: false }, { id: 'tick', urgent: true }, { id: 'byoyomi' }, { id: 'start' },
  { id: 'select' }, { id: 'deselect' }, { id: 'preview' }, { id: 'confirm' }, { id: 'cancel' },
  { id: 'place', side: 'O' }, { id: 'place', side: 'X' },
  ...[0.55, 1, 1.5].flatMap(speed => [
    { id: 'move', speed } as const, { id: 'rotate', speed } as const, { id: 'slide', speed } as const,
  ]),
  { id: 'turn', side: 'O' }, { id: 'turn', side: 'X' }, { id: 'check' }, { id: 'undo' },
  { id: 'win' }, { id: 'lose' }, { id: 'draw' }, { id: 'boom' }, { id: 'secret' },
];
