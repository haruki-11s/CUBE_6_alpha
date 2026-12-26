import type { CpuLevel } from '../core/ai';
import type { ClockPreset } from '../core/clock';
import { detectLang, isLang, type Lang } from './i18n';
import { storageKey } from './storage';

export type AnimSpeed = 'slow' | 'normal' | 'fast';
export type FirstPlayer = 'O' | 'X' | 'random';
/** CPU games: who moves first. */
export type CpuOrder = 'human' | 'cpu' | 'random';

export interface Settings {
  sound: boolean;
  volume: number;          // 0..1
  animSpeed: AnimSpeed;
  showSymbols: boolean;    // 刻印表示: ○/× on the 3D spheres
  showHints: boolean;      // outcome prediction + completed-line preview
  showStep1Help: boolean;  // Step ① placement/move floating help window
  showStep2Help: boolean;  // Step ② cube-move floating help window
  autoScroll: boolean;     // Step ②: scroll to 「確定」 once a cube move is chosen
  explode: boolean;        // spread the layers apart
  turnLimit: number | null;
  firstPlayer: FirstPlayer;
  cpuLevel: CpuLevel;      // last chosen CPU strength
  cpuOrder: CpuOrder;
  cpuClock: ClockPreset;   // CPU games: 持ち時間
  lang: Lang;              // display language (chosen on the title screen)
}

export const SPEED_MULT: Readonly<Record<AnimSpeed, number>> = { slow: 1.5, normal: 1, fast: 0.55 };
export const TURN_LIMITS: readonly (number | null)[] = [null, 20, 30, 50, 100];

const KEY = storageKey('cube6-settings');
const LEGACY_SYMBOLS_KEY = storageKey('cube6-symbols'); // pre-1.1 checkbox

function prefersReducedMotion(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

export function defaultSettings(): Settings {
  return {
    sound: true,
    volume: 0.7,
    animSpeed: prefersReducedMotion() ? 'fast' : 'normal',
    showSymbols: false,
    showHints: true,
    showStep1Help: true,
    showStep2Help: true,
    autoScroll: true,
    explode: false,
    turnLimit: null,
    firstPlayer: 'O',
    cpuLevel: 1,
    cpuOrder: 'human',
    cpuClock: '3m30s',
    lang: detectLang(),
  };
}

export function loadSettings(): Settings {
  const d = defaultSettings();
  try {
    const legacy = localStorage.getItem(LEGACY_SYMBOLS_KEY);
    if (legacy !== null) d.showSymbols = legacy === '1';
    const raw = localStorage.getItem(KEY);
    if (!raw) return d;
    const v = JSON.parse(raw) as Partial<Record<keyof Settings, unknown>>;
    const bool = (x: unknown, fb: boolean): boolean => (typeof x === 'boolean' ? x : fb);
    return {
      sound: bool(v.sound, d.sound),
      volume: typeof v.volume === 'number' && v.volume >= 0 && v.volume <= 1 ? v.volume : d.volume,
      animSpeed: v.animSpeed === 'slow' || v.animSpeed === 'normal' || v.animSpeed === 'fast' ? v.animSpeed : d.animSpeed,
      showSymbols: bool(v.showSymbols, d.showSymbols),
      showHints: bool(v.showHints, d.showHints),
      showStep1Help: bool(v.showStep1Help, d.showStep1Help),
      showStep2Help: bool(v.showStep2Help, d.showStep2Help),
      autoScroll: bool(v.autoScroll, d.autoScroll),
      explode: bool(v.explode, d.explode),
      turnLimit: v.turnLimit === null || (typeof v.turnLimit === 'number' && Number.isInteger(v.turnLimit) && v.turnLimit > 0)
        ? (v.turnLimit as number | null) : d.turnLimit,
      firstPlayer: v.firstPlayer === 'O' || v.firstPlayer === 'X' || v.firstPlayer === 'random' ? v.firstPlayer : d.firstPlayer,
      cpuLevel: typeof v.cpuLevel === 'number' && Number.isInteger(v.cpuLevel) && v.cpuLevel >= 1 && v.cpuLevel <= 6
        ? (v.cpuLevel as CpuLevel) : d.cpuLevel,
      cpuOrder: v.cpuOrder === 'human' || v.cpuOrder === 'cpu' || v.cpuOrder === 'random' ? v.cpuOrder : d.cpuOrder,
      cpuClock: v.cpuClock === 'off' || v.cpuClock === '3m10s' || v.cpuClock === '3m30s' ? v.cpuClock : d.cpuClock,
      lang: isLang(v.lang) ? v.lang : d.lang,
    };
  } catch {
    return d;
  }
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ }
}

/** The settings in use. */
export let settings: Settings = loadSettings();

/** Changes one of them and stores it; prefs.ts applies it to what is on screen. */
export function changeSetting<K extends keyof Settings>(k: K, v: Settings[K]): void {
  settings = { ...settings, [k]: v };
  saveSettings(settings);
}
