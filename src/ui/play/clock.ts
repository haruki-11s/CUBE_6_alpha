// The play time shown in the result, and 持ち時間: main time, then 秒読み for every turn.
import type { ClockFace } from '../controls';
import type { Player } from '../../core/types';
import { fmtClock, mainAfterTurn, turnTime, type ClockInfo } from '../../core/clock';
import { t } from '../i18n';
import type { ClockSync } from '../../core/protocol';
import { renderClocks, ui } from './screen';
import { gs, match } from './session';

// ── Play time (active time only) ────────────────────────────────────────────
let elapsed = 0;
let clockStart = 0;
let clockRunning = false;

export function clockOn(): void {
  if (!clockRunning && gs.status === 'playing') { clockStart = performance.now(); clockRunning = true; }
}

export function clockOff(): void {
  if (clockRunning) { elapsed += performance.now() - clockStart; clockRunning = false; }
}

export function currentElapsed(): number {
  return elapsed + (clockRunning ? performance.now() - clockStart : 0);
}

export function resetPlayTime(ms: number): void {
  elapsed = ms;
  clockRunning = false;
}

// ── 持ち時間 (CPU and online games) ─────────────────────────────────────────────
export let tcRunning = false;
let tcSince = 0;
/** The CPU's turn is waiting for a dialog to close: its clock is held. */
export let tcHold = false;
/** Last 秒読み second that was announced (tick sound). */
export let tcAnnounced = -1;
/** The "main time used up" alert was given this turn. */
export let tcByoShown = false;

export function gameClock(): ClockInfo | null {
  return match.mode === 'local' ? null : match.clock;
}

export function tcUsed(c: ClockInfo): number {
  return c.used + (tcRunning ? performance.now() - tcSince : 0);
}

/** Stopped, with nothing announced yet (the times themselves are in the match). */
export function resetClocks(): void {
  tcRunning = false;
  tcHold = false;
  tcAnnounced = -1;
  tcByoShown = false;
}

/** Start / resume the clock of the player to move. */
export function tcStart(): void {
  // online, the clock keeps running while the page is in the background
  if (!gameClock() || !ui || tcRunning || tcHold || gs.status !== 'playing' || (document.hidden && match.mode !== 'online')) return;
  tcSince = performance.now();
  tcRunning = true;
}

export function tcPause(): void {
  const c = gameClock();
  if (!c || !tcRunning) return;
  c.used += performance.now() - tcSince;
  tcRunning = false;
}

/** `p` confirmed its cube move: charge the turn to its main time. */
export function tcEndTurn(p: Player): void {
  const c = gameClock();
  if (!c) return;
  tcPause();
  c.left[p] = mainAfterTurn(c.left[p], c.used);
  c.used = 0;
  tcAnnounced = -1;
  tcByoShown = false;
}

/** The room keeps the time: its clocks replace this screen's. `at`: when its message arrived. */
export function syncClock(clock: ClockSync, at: number): void {
  if (match.mode !== 'online') return;
  const c = match.clock;
  c.left = { O: clock.left.O, X: clock.left.X };
  c.used = clock.used + (performance.now() - at);
  tcSince = performance.now();
  tcRunning = !!ui && gs.status === 'playing';
  tcHold = false;
  renderClocks();
}

export function clockFaces(): Record<Player, ClockFace> | null {
  const c = gameClock();
  if (!c) return null;
  // online, "used" is negative until the clock starts (the countdown, or the last move being shown)
  const used = Math.max(0, tcUsed(c));
  const face = (p: Player): ClockFace => {
    const active = gs.status === 'playing' && gs.current === p;
    const tt = turnTime(c, c.left[p], active ? used : 0);
    if (tt.phase === 'main') return { text: fmtClock(tt.ms), state: !active ? 'idle' : tt.ms <= 30_000 ? 'low' : 'run' };
    return { text: t().hud.byoyomi(Math.ceil(tt.ms / 1000)), state: active ? 'byo' : 'idle', sec: true };
  };
  return { O: face('O'), X: face('X') };
}

// ── Changed only here ────────────────────────────────────────────────────────
export function setTcHold(v: typeof tcHold): void { tcHold = v; }
export function setTcAnnounced(v: typeof tcAnnounced): void { tcAnnounced = v; }
export function setTcByoShown(v: typeof tcByoShown): void { tcByoShown = v; }
