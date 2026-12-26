// The other side's turn, shown at a readable pace, and the CPU that plays it.
import type { CubeMove, Step1Action } from '../../core/types';
import { LEVEL_PARAMS, type CpuLevel } from '../../core/ai';
import { describeMove, describeStep1 } from '../../core/notation';
import { sound } from '../sound';
import { wait } from '../tween';
import { isModalOpen } from '../modal';
import { getLang, t } from '../i18n';
import { CpuClient } from '../cpu';
import { gameClock, setTcHold, tcPause, tcStart, tcUsed } from './clock';
import { refresh, ui, updatePreview, type GameUI } from './screen';
import { busy, cpuActing, gs, isOppTurn, match, phase, setCpuActing, setHoverMove, setSelectedMove } from './session';
import { doCubeMove, doMove, doPlace } from './turn';

/** How long each step of it stays on screen: its cell pointed at, its piece lifted, its cube move shown. */
interface Pace { place: number; lift: number; cube: number }
const CPU_PACE: Pace = { place: 380, lift: 520, cube: 1050 };
export const ONLINE_PACE: Pace = { place: 300, lift: 380, cube: 700 };

/** From here on the human can only watch. */
export function beginOppTurn(): void {
  setCpuActing(true);
  setSelectedMove(null);
  setHoverMove(null);
  refresh();
}

/**
 * Shows a turn of the CPU or of the online opponent at a readable pace: point at the cell (or lift the piece) →
 * place / move → show the chosen cube move, which the caller then plays. `step1` is null if it is on the board already.
 * False: the turn goes no further (the game was left, or it is over).
 */
export async function showOppTurn(
  u: GameUI, step1: Step1Action | null, cube: CubeMove, pace: Pace, say: (desc: string) => string, alive: () => boolean,
): Promise<boolean> {
  if (step1) {
    if (step1.kind === 'place') {
      u.scene.setHover(step1.index, gs.current);
      u.schematic.setHover(step1.index);
      await wait(pace.place);
      if (!alive()) return false;
      u.scene.setHover(null, null);
      u.schematic.setHover(null);
      u.live.textContent = say(describeStep1(step1, getLang()));
      await doPlace(step1.index);
    } else {
      u.scene.setSelected(step1.from);
      sound.select();
      await wait(pace.lift);
      if (!alive()) return false;
      u.live.textContent = say(describeStep1(step1, getLang()));
      await doMove(step1.from, step1.to);
    }
    if (!alive() || gs.status !== 'playing') return false; // e.g. the clock ran out meanwhile
  }
  setSelectedMove(cube);
  sound.preview();
  updatePreview();
  u.live.textContent = say(describeMove(cube, getLang()));
  await wait(pace.cube);
  return alive();
}

// ── The CPU ─────────────────────────────────────────────────────────────────
let cpu: CpuClient | null = null;
/** Bumped to abandon a CPU turn (待った, quitting, new game). */
let cpuToken = 0;

/** A new game: the CPU's engine, if it plays (online, the opponent's moves come from the room). */
export function readyCpu(): void {
  setCpuActing(false);
  cpuToken++;
  cpu = match.mode === 'cpu' ? new CpuClient() : null;
}

export function cancelCpu(): void {
  cpuToken++;
  cpu?.cancel();
  setCpuActing(false);
}

export function endCpu(): void {
  cancelCpu();
  cpu?.dispose();
  cpu = null;
}

export function maybeStartCpu(): void {
  if (!ui || !cpu || cpuActing || busy || !isOppTurn() || match.mode !== 'cpu') return;
  const token = cpuToken;
  setTimeout(() => { if (token === cpuToken) void runCpuTurn(); }, 30);
}

/**
 * On a clock the CPU must not lose on time: it keeps its search well inside the
 * time left (its turn also spends ~2 s showing the move). Undefined = the level's own budget.
 */
function cpuThinkBudget(level: CpuLevel): number | undefined {
  const c = gameClock();
  if (!c) return undefined;
  const own = LEVEL_PARAMS[level].timeMs;
  if (own <= 0) return undefined;
  const left = c.left[gs.current] - tcUsed(c);
  const cap = left > 0 ? Math.max(400, left / 12) : c.byoyomiMs - 4000;
  return Math.max(300, Math.min(own, cap));
}

async function untilNoModal(alive: () => boolean): Promise<void> {
  if (!isModalOpen()) return;
  // pause while the rules / settings are open so you don't miss the CPU's move
  // (that wait is yours, so the CPU's clock is held meanwhile)
  setTcHold(true);
  tcPause();
  while (alive() && isModalOpen()) await new Promise<void>(r => setTimeout(r, 200));
  setTcHold(false);
  if (alive()) tcStart();
}

/** The CPU's turn: think → show the turn → play its cube move. */
async function runCpuTurn(): Promise<void> {
  const u = ui, client = cpu;
  if (!u || !client || cpuActing || busy || !isOppTurn() || match.mode !== 'cpu') return;
  const level = match.level;
  const token = ++cpuToken;
  const alive = (): boolean => token === cpuToken && ui === u;
  /** The CPU waits for your dialogs. */
  const hold = (): Promise<void> => untilNoModal(alive);
  beginOppTurn();

  const step1Done = phase === 'step2';
  const [decision] = await Promise.all([
    client.think(gs, level, step1Done, cpuThinkBudget(level)),
    wait((step1Done ? 450 : 800) + Math.random() * 400),
  ]);
  if (!alive()) return;
  if (!decision) { setCpuActing(false); refresh(); return; }
  await hold();
  if (!alive()) return;
  if (!await showOppTurn(u, step1Done ? null : decision.step1, decision.cube, CPU_PACE, t().hud.liveCpu, alive)) return;
  await hold();
  if (!alive()) return;
  setCpuActing(false);
  await doCubeMove(decision.cube);
}
