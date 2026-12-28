/*
 * The game on screen: its state, and what follows from it (whose turn it is, what may be clicked, what the result says).
 *
 * The other files read these variables where they need them (an imported `let` always shows its current value) and
 * change them only through the functions here. Nothing in this file touches the page.
 */
import type { LayerPick } from '../scene3d';
import {
  initialGameState, legalPlacements, winnerOf, movePermutation, completedLines, checkLines, isMate,
  applyStep1Place, applyStep1Move, resolveAfterCubeMove,
} from '../../core/game';
import type { LogEntry, MatchInfo, SavedPhase, Snapshot } from '../../core/save';
import type { Line } from '../../core/lines';
import type { Axis, CubeMove, GameState, Player, Step1Action } from '../../core/types';
import type { CpuLevel } from '../../core/ai';
import type { ClockInfo } from '../../core/clock';
import { settings } from '../settings';
import { t } from '../i18n';
import { PLAYER_COLORS, other } from '../theme';
import { loadProgress, openLevels } from '../cpuProfile';
import type { GameLink, MatchFound } from '../onlineApi';

type Phase = SavedPhase;

/** An online game. It is never saved on this device: the server keeps it. */
interface OnlineMatch {
  mode: 'online';
  found: MatchFound;
  clock: ClockInfo;
  undos: number;
  /** The connection to the game room. */
  link: GameLink;
}

export type GameMatch = MatchInfo | OnlineMatch;

// ── State ───────────────────────────────────────────────────────────────────
export let match: GameMatch = { mode: 'local', undos: 0 };

export let gs: GameState = initialGameState();
export let phase: Phase = 'step1';
export let selectedFrom: number | null = null;
export let lastMoved: number | null = null;
export let log: LogEntry[] = [];
export let history: Snapshot[] = [];
/**
 * A step counts as soon as it is played, but the game above takes it over only once it has been shown on the board.
 * Until then this is the game with the step made. It is what gets saved, so closing the page meanwhile undoes nothing.
 */
export let played: Snapshot | null = null;
export let busy = false;
/** The CPU's turn is in progress (thinking or showing its move): the human can only watch / take back. */
export let cpuActing = false;
/** 「盤面を確認する」: after 詰み the final board is open for previewing cube moves. */
export let reviewing = false;

/** Online, after you were mated: when your time to check the board ends (performance.now()); 0 = none. */
export let reviewUntil = 0;

// ── The cube move being chosen ──────────────────────────────────────────────
export let selectedMove: CubeMove | null = null;
export let hoverMove: CubeMove | null = null;
export let peekLast = false;
export let padMode: 'rotate' | 'slide' = 'rotate';
export let padOpenAxis: Axis | null = null;
export let padSelectedSlice: LayerPick | null = null;
export let hoverLayer: LayerPick | null = null;

// ── The steps of a game ─────────────────────────────────────────────────────
/** Shows a game as it stands: a new one, a saved one, the room's. No cube move is chosen in it yet. */
export function putGame(g: {
  gameState: GameState; phase?: Phase; selectedFrom?: number | null; lastMoved?: number | null; log?: LogEntry[]; history?: Snapshot[];
}): void {
  gs = g.gameState;
  phase = g.phase ?? 'step1';
  selectedFrom = g.selectedFrom ?? null;
  lastMoved = g.lastMoved ?? null;
  log = g.log ?? [];
  history = g.history ?? [];
  played = null;
  selectedMove = null;
  hoverMove = null;
  padSelectedSlice = null;
}

/** A new game screen: no cube move is being chosen (the cube pad stays on 回転 or 繰越, as it was). */
export function resetChoice(): void {
  selectedMove = null;
  hoverMove = null;
  peekLast = false;
  hoverLayer = null;
  padSelectedSlice = null;
  padOpenAxis = null;
}

/** Picks up one of your pieces to move it, or (null) puts it down again. */
export function liftPiece(from: number | null): void {
  selectedFrom = from;
  phase = from === null ? 'step1' : 'step1-move-from';
}

/** Step ① is played: it opens the turn's entry in the record of moves, and the cube move is next. */
export function playStep1(step1: Step1Action): void {
  const place = step1.kind === 'place';
  played = {
    gameState: place ? applyStep1Place(gs, step1.index) : applyStep1Move(gs, step1.from, step1.to),
    phase: 'step2', selectedFrom: null, lastMoved: place ? step1.index : step1.to,
    log: [...log, { ply: gs.ply + 1, player: gs.current, step1, cube: null }],
  };
}

/** The cube move is played: the next player's step ① follows, or the game is over. Returns the position it leads to. */
export function playCubeMove(move: CubeMove): GameState {
  const next = resolveAfterCubeMove(gs, move);
  const turn = log[log.length - 1];
  played = {
    gameState: next, phase: 'step1', selectedFrom: null,
    lastMoved: lastMoved !== null ? movePermutation(move)[lastMoved] : null,
    log: turn
      ? [...log.slice(0, -1), { ...turn, cube: turn.cube ?? move, ...(next.status !== 'playing' ? { result: next.status } : {}) }]
      : log,
  };
  return next;
}

/** The step has been shown on the board: the game goes on from there. */
export function stepShown(): void {
  if (played) putGame({ ...played, history });
}

/** The game is over as it stands, without another move. */
export function stopGame(status: GameState['status'], winReason: GameState['winReason']): void {
  gs = { ...gs, status, winReason };
  played = null;
  if (phase === 'step1-move-from') phase = 'step1';
  selectedFrom = null;
  selectedMove = null;
  hoverMove = null;
}

/** After 詰み the game goes on: the mated player is to move, and the result leaves the record of moves. */
export function reopenGame(): void {
  const next: GameState = { ...gs, status: 'playing' };
  delete next.winReason;
  gs = next;
  const last = log[log.length - 1];
  if (last?.result) {
    const entry: LogEntry = { ...last };
    delete entry.result;
    log = [...log.slice(0, -1), entry];
  }
  phase = 'step1';
  selectedFrom = null;
  endReview();
}

/** 「盤面を確認する」 is over: its time is up, the result is final, or play goes on. */
export function endReview(): void {
  reviewUntil = 0;
  reviewing = false;
  selectedMove = null;
}

/**
 * Positions kept to go back to, in memory and in the save. 取消 needs only the last one (just before this turn's
 * step ①); each carries the whole record of moves, so many of them made the save of a long game slow to write.
 */
export const HISTORY_MAX = 4;

export function snapshot(): Snapshot {
  return structuredClone({ gameState: gs, phase, selectedFrom, lastMoved, log });
}

export function pushHistory(): void {
  history = [...history, snapshot()].slice(-HISTORY_MAX);
}

// ── What follows from the state ─────────────────────────────────────────────
export function canPlaceNow(): boolean { return legalPlacements(gs).length > 0; }

/** Your side in CPU and online games; null when two people share this device. */
export function mySide(): Player | null {
  return match.mode === 'cpu' ? match.human : match.mode === 'online' ? match.found.me : null;
}

/** The CPU or the online opponent is to move. */
export function isOppTurn(): boolean {
  const me = mySide();
  return me !== null && gs.status === 'playing' && gs.current !== me;
}

/** "PLAYER 1" (〇) / "PLAYER 2" (×) for two people; "あなた" / "CPU" or the online opponent's name. */
export function nameOf(p: Player): string {
  if (match.mode === 'cpu') return p === match.human ? t().common.you : 'CPU';
  if (match.mode === 'online') return p === match.found.me ? t().common.you : match.found.opponent;
  return p === 'O' ? 'PLAYER 1' : 'PLAYER 2';
}

/**
 * The other side has the move: the CPU's turn, or an online opponent's (thinking, or its move being shown).
 * The CPU's begins as soon as it is to move, a moment before it starts to think: you could play for it otherwise.
 */
export function oppActing(): boolean { return cpuActing || (isOppTurn() && (match.mode === 'online' || !busy)); }

/** Human input is blocked during animations and while the other side plays its turn. */
export function locked(): boolean { return busy || oppActing(); }

export function canDirectOperate(): boolean {
  return ((phase === 'step2' && gs.status === 'playing' && !locked()) || (reviewing && !busy));
}

/** Label of step ① for the current turn ("配置" or "移動"). */
export function step1Label(): string {
  if (phase === 'step2') {
    const last = log[log.length - 1];
    return last && last.step1.kind === 'move' ? t().hud.move : t().hud.place;
  }
  return canPlaceNow() ? t().hud.place : t().hud.move;
}

export function targetsNow(): number[] {
  if (gs.status !== 'playing' || locked()) return [];
  if (phase === 'step1') {
    return canPlaceNow()
      ? legalPlacements(gs)
      : gs.board.map((m, i) => (m === gs.current ? i : -1)).filter(i => i >= 0);
  }
  if (phase === 'step1-move-from' && selectedFrom !== null) {
    return gs.board.map((m, i) => (m === null ? i : -1)).filter(i => i >= 0);
  }
  return [];
}

export function isPickable(i: number): boolean {
  if (locked() || gs.status !== 'playing') return false;
  if (phase === 'step1') return canPlaceNow() ? gs.board[i] === null : gs.board[i] === gs.current;
  if (phase === 'step1-move-from') return gs.board[i] === null || gs.board[i] === gs.current;
  return false;
}

export function winEntries(state: GameState): { line: Line; player: Player }[] {
  const p = winnerOf(state);
  return p ? completedLines(state.board, p).map(line => ({ line, player: p })) : [];
}

/** 王手: the opponent's lines that the player to move has to break this turn. */
export function checkEntries(): { line: Line; player: Player }[] {
  if (gs.status !== 'playing') return [];
  const by = other(gs.current);
  return checkLines(gs).map(line => ({ line, player: by }));
}

/**
 * 詰み ends the game before the loser moves. A person who lost that way may look at the
 * final board (「盤面を確認する」) and, if they think it was misjudged, still play that turn
 * (「誤審の訂正」): it ends like any other turn.
 */
export function canPlayOn(): boolean {
  const me = mySide();
  return gs.status === `win:${other(gs.current)}` && gs.winReason === 'mate'
    && (me === null || gs.current === me)
    // online, only within the 30 s to check the board
    && (match.mode !== 'online' || performance.now() < reviewUntil);
}

/** Only that turn can face the player to move with a line no cube move breaks (in normal play it would be over). */
function playingOn(): boolean {
  return gs.status === 'playing' && isMate(gs.board, other(gs.current));
}

/** Outcome hints: as set, and always on the turn played after 詰み, since that turn is for checking. */
export function hintsOn(): boolean {
  return settings.showHints || playingOn();
}

/** The next stronger CPU level (level 6 once unlocked), if there is one. */
export function nextLevelOf(): CpuLevel | null {
  if (match.mode !== 'cpu' || gs.status !== `win:${match.human}`) return null;
  const levels = openLevels(loadProgress());
  const i = levels.indexOf(match.level);
  return i >= 0 && i < levels.length - 1 ? levels[i + 1] : null;
}

/** "YOUR TURN" / "CPU TURN" / "OPPONENT TURN" / "PLAYER 1 TURN". */
export function turnName(p: Player): string {
  if (match.mode === 'cpu') return p === match.human ? 'YOUR TURN' : 'CPU TURN';
  if (match.mode === 'online') return p === match.found.me ? 'YOUR TURN' : 'OPPONENT TURN';
  return `${nameOf(p)} TURN`;
}

/** "YOU WIN" / "CPU WIN" / "YOU LOSE" / "PLAYER 1 WIN" / "DRAW", with a short note only for the unusual endings. */
export function resultText(state: GameState): { title: string; reason: string; color: string } {
  const w = winnerOf(state);
  if (w) {
    const title = match.mode === 'cpu' ? (w === match.human ? 'YOU WIN' : 'CPU WIN')
      : match.mode === 'online' ? (w === match.found.me ? 'YOU WIN' : 'YOU LOSE')
      : `${nameOf(w)} WIN`;
    const reason = state.winReason === 'timeout' ? t().result.timeout
      : state.winReason === 'selfDestruct' ? t().result.selfDestruct : '';
    return { title, reason, color: PLAYER_COLORS[w].css };
  }
  return { title: 'DRAW', reason: t().result.limit(state.settings.turnLimit), color: '#ffcc4d' };
}

// ── Changed only here ────────────────────────────────────────────────────────
export function setMatch(v: typeof match): void { match = v; }
export function markBusy(v: typeof busy): void { busy = v; }
export function setCpuActing(v: typeof cpuActing): void { cpuActing = v; }
export function setReviewing(v: typeof reviewing): void { reviewing = v; }
export function setReviewUntil(v: typeof reviewUntil): void { reviewUntil = v; }
export function setSelectedMove(v: typeof selectedMove): void { selectedMove = v; }
export function setHoverMove(v: typeof hoverMove): void { hoverMove = v; }
export function setPeekLast(v: typeof peekLast): void { peekLast = v; }
export function setPadMode(v: typeof padMode): void { padMode = v; }
export function setPadOpenAxis(v: typeof padOpenAxis): void { padOpenAxis = v; }
export function setPadSelectedSlice(v: typeof padSelectedSlice): void { padSelectedSlice = v; }
export function setHoverLayer(v: typeof hoverLayer): void { hoverLayer = v; }
