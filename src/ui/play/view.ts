/*
 * What the play screen shows, worked out from the game on it. Nothing here touches the page: screen.ts, help.ts,
 * notices.ts, layout.ts and result.ts draw what these functions say. So the screen can be laid out anew without
 * changing what it says, and the tests read it without a page.
 */
import type { ControlsView, Outcome } from '../controls';
import type { SchematicState } from '../schematic';
import { breakingMoves, completedLines, inCheck, resolveAfterCubeMove, winnerOf } from '../../core/game';
import type { Line } from '../../core/lines';
import type { CubeMove, GameState, Mark, Player } from '../../core/types';
import { fmtClock } from '../../core/clock';
import { cellName } from '../../core/notation';
import { settings } from '../settings';
import { t } from '../i18n';
import { fmtTime } from '../parts';
import { other } from '../theme';
import { levelLabel } from '../cpuProfile';
import { currentElapsed, gameClock } from './clock';
import {
  busy, canPlaceNow, canPlayOn, checkEntries, cpuActing, gs, hintsOn, hoverMove, isOppTurn, lastMoved, locked, log,
  match, mySide, nameOf, nextLevelOf, oppActing, padSelectedSlice, peekLast, phase, resultText, reviewing, reviewUntil,
  selectedFrom, selectedMove, step1Label, targetsNow, turnName, winEntries,
} from './session';

/** A completed line, and whose it is. */
export interface OwnLine { line: Line; player: Player }

// ── The board ──────────────────────────────────────────────────────────────
export interface BoardView {
  turn: Player;
  over: boolean;
  /** 「盤面を確認する」 is open. */
  reviewing: boolean;
  oppTurn: boolean;
  board: Mark[];
  lastMoved: number | null;
  /** The piece picked up to be moved. */
  lifted: number | null;
  /** The cells that can be clicked. */
  targets: number[];
  /** 王手: the opponent's lines that have to be broken this turn. */
  check: OwnLine[];
}

export function boardView(): BoardView {
  return {
    turn: gs.current,
    over: gs.status !== 'playing',
    reviewing,
    oppTurn: oppActing(),
    board: gs.board,
    lastMoved,
    lifted: phase === 'step1-move-from' ? selectedFrom : null,
    targets: targetsNow(),
    check: checkEntries(),
  };
}

/** Whose piece would go to that cell with a click now, if any. */
export function ghostAt(i: number): Player | null {
  const free = !busy && gs.status === 'playing' && gs.board[i] === null;
  return free && ((phase === 'step1' && canPlaceNow()) || (phase === 'step1-move-from' && selectedFrom !== null)) ? gs.current : null;
}

export interface PreviewView {
  /** The cube move drawn on the board: the one pointed at or chosen, or the last one played (「直前」). */
  move: CubeMove | null;
  /** It is one to choose from, so the board after it is shown as well. */
  candidate: boolean;
  after: Mark[] | null;
  /** The lines on the board after it, and what it leads to (both only with the hints on). */
  lines: OwnLine[];
  outcome: Outcome | null;
}

export function previewView(): PreviewView {
  let move: CubeMove | null = null;
  let candidate = false;
  if (phase === 'step2' && gs.status === 'playing' && !busy) {
    // during the CPU's turn only its own choice is shown
    move = cpuActing ? selectedMove : (hoverMove ?? selectedMove);
    candidate = move !== null;
  } else if (reviewing && !busy) {
    move = hoverMove ?? selectedMove;
    candidate = move !== null;
  } else if (peekLast && gs.lastCubeMove && gs.status === 'playing' && !locked()) {
    move = gs.lastCubeMove;
  }

  let outcome: Outcome | null = null;
  let lines: OwnLine[] = [];
  let after: Mark[] | null = null;
  if (candidate && move) {
    // reviewing: the finished game is tried as if the mated player were still to move
    const base: GameState = reviewing ? { ...gs, status: 'playing' } : gs;
    const res = resolveAfterCubeMove(base, move);
    after = res.board;
    if (hintsOn() || reviewing) {
      // the outcome text speaks to the mover, so it is only shown for your own moves
      if (!cpuActing) outcome = outcomeOf(res, base.current, inCheck(base));
      lines = completedLines(res.board).map(line => ({ line, player: res.board[line[0]] as Player }));
    }
  }
  return { move, candidate, after, lines, outcome };
}

function outcomeOf(res: GameState, mover: Player, checked: boolean): Outcome | null {
  if (res.status === `win:${mover}`) return 'mate';
  if (res.status === 'win:O' || res.status === 'win:X') return res.winReason === 'notBroken' ? 'notBroken' : 'self';
  if (res.status === 'draw') return 'limit';
  if (completedLines(res.board, mover).length > 0) return 'check';
  return checked ? 'escape' : null;
}

/** The board map: the board as it is, or as it would be after the cube move in `p`. */
export function mapView(p: PreviewView): SchematicState {
  const preview = p.candidate && p.move && p.after ? { move: p.move, after: p.after } : null;
  // a preview shows another board, where the winning cells are elsewhere
  const win = gs.status !== 'playing' && !preview ? [...new Set(winEntries(gs).flatMap(e => e.line))] : [];
  return {
    board: gs.board,
    targets: targetsNow(),
    selected: phase === 'step1-move-from' ? selectedFrom : null,
    lastMoved,
    win,
    check: checkEntries().flatMap(e => e.line),
    preview,
    guide: p.move,
  };
}

// ── The panel (beside the board on PCs, in the dock below it on phones) ────
/** All but the cube pad, which screen.ts draws in it. */
export function panelView(): Omit<ControlsView, 'customOpBody'> {
  const checked = gs.status === 'playing' && inCheck(gs);
  return {
    state: gs, phase, selectedFrom, canPlace: canPlaceNow(), step1Label: step1Label(), log,
    resultText: gs.status !== 'playing' ? resultText(gs).title : undefined,
    canReview: canPlayOn(),
    reviewing,
    nextLevel: nextLevelOf() !== null,
    names: { O: nameOf('O'), X: nameOf('X') },
    cpu: match.mode === 'cpu' ? { side: other(match.human), label: levelLabel(match.level), acting: oppActing() }
      : match.mode === 'online' ? { side: other(match.found.me), label: match.found.opponent, acting: oppActing(), online: true }
      : null,
    reviewLeft: reviewing && match.mode === 'online' && reviewUntil ? reviewLeftText() : null,
    check: checked
      ? { by: other(gs.current), escapes: hintsOn() ? breakingMoves(gs.board, other(gs.current)).length : null }
      : null,
  };
}

/** What 取消 would undo now. */
export function cancelTip(): string {
  return selectedMove ? t().controls.undoMoveTip
    : padSelectedSlice ? t().controls.undoSliceTip
    : t().controls.undoTip;
}

/** Online: the seconds left to check the board after you were mated. */
export function reviewLeftText(): string {
  return t().online.reviewLeft(Math.max(0, Math.ceil((reviewUntil - performance.now()) / 1000)));
}

// ── The top bar ────────────────────────────────────────────────────────────
export interface SideView {
  name: string;
  /** The CPU's level. */
  level: string | null;
  hand: number;
  /** It is this player's turn. */
  turn: boolean;
  clock: boolean;
}

export function sideView(p: Player): SideView {
  return {
    name: nameOf(p),
    level: match.mode === 'cpu' && p !== match.human ? levelLabel(match.level) : null,
    hand: gs.hand[p],
    turn: gs.status === 'playing' && !reviewing && gs.current === p,
    clock: gameClock() !== null,
  };
}

/** Between the two players: whose turn it is and how far, 王手, or the result. */
export interface StatusView {
  kind: 'turn' | 'cpu' | 'check' | 'over' | 'review';
  text: string;
  /** The other side is thinking. */
  thinking: boolean;
  /** The other side is in check, which is your 王手: a small mark, not the highlight. */
  mark: boolean;
  /** Under it: who is in check (two people), the two steps with the one being played, the number of moves; or a note. */
  who: string | null;
  steps: { first: string; second: string; now: 1 | 2 } | null;
  ply: string | null;
  note: string | null;
}

export function statusView(): StatusView {
  const H = t().hud;
  const none = { thinking: false, mark: false, who: null, steps: null, ply: null, note: null };
  if (reviewing) return { ...none, kind: 'review', text: H.reviewing, note: H.reviewingSub };
  const ply = H.ply(gs.ply, gs.settings.turnLimit);
  if (gs.status !== 'playing') return { ...none, kind: 'over', text: resultText(gs).title, ply };
  const now = phase === 'step2' ? 2 : 1;
  const turn = { ...none, text: turnName(gs.current), steps: { first: step1Label(), second: H.cube, now } as const, ply };
  const checked = inCheck(gs);
  if (isOppTurn()) {
    // the CPU is always × (red); an online opponent may be either colour
    return { ...turn, kind: match.mode === 'online' ? 'turn' : 'cpu', thinking: oppActing() && now === 1, mark: checked };
  }
  if (checked) return { ...turn, kind: 'check', text: H.check, who: match.mode === 'local' ? nameOf(gs.current) : null };
  return { ...turn, kind: 'turn' };
}

// ── The help windows, and the pill under the board ─────────────────────────
export interface HelpView {
  step: 1 | 2;
  title: string;
  lead: string;
  /** 王手, and what to do about it. */
  check: string | null;
  /** How many cube moves break the line (step ②, with the hints on). */
  escapes: number | null;
}

/** The help window of the step being played. `hidden`: closed for this match. */
export function helpView(hidden: Readonly<Record<1 | 2, boolean>>): HelpView | null {
  if (oppActing() || busy || gs.status !== 'playing') return null;
  const C = t().controls;
  const step = phase === 'step2' ? 2 : 1;
  if (hidden[step] || !(step === 1 ? settings.showStep1Help : settings.showStep2Help) || (step === 2 && reviewing)) return null;
  const checked = inCheck(gs);
  const by = nameOf(other(gs.current));
  return {
    step,
    title: step === 1 ? step1Label() : C.cubeTitle,
    lead: step === 2 ? C.helpStep2Lead : canPlaceNow() ? C.leadPlace : selectedFrom === null ? C.leadPickPiece : C.leadPickTarget,
    check: !checked ? null : step === 1 ? C.checkStep1(by) : C.checkStep2(by),
    escapes: step === 2 && checked && hintsOn() ? breakingMoves(gs.board, other(gs.current)).length : null,
  };
}

/** The other side is thinking (about its cube move from its step ② on), and who it is. */
function thinkingText(): { text: string; who: string } {
  const cube = phase === 'step2';
  return match.mode === 'online'
    ? { text: cube ? t().online.oppChoosing : t().online.oppThinking, who: match.found.opponent }
    : { text: cube ? t().controls.cpuChoosing : t().controls.cpuThinking, who: match.mode === 'cpu' ? levelLabel(match.level) : '' };
}

/** Who is thinking, or the piece picked up to be moved. */
export type PillView = { kind: 'opp'; text: string; who: string } | { kind: 'lifted'; cell: string };

export function pillView(): PillView | null {
  if (gs.status !== 'playing' || phase === 'step2' || busy) return null;
  if (oppActing()) return { kind: 'opp', ...thinkingText() };
  return phase === 'step1-move-from' && selectedFrom !== null ? { kind: 'lifted', cell: cellName(selectedFrom) } : null;
}

// ── The turn's announcement ────────────────────────────────────────────────
export interface BannerView { side: Player; text: string; sub: string; check: boolean; spoken: string }

export function bannerView(): BannerView {
  const H = t().hud;
  const check = inCheck(gs);
  return {
    side: gs.current,
    text: turnName(gs.current),
    sub: check ? H.bannerCheck : canPlaceNow() ? H.bannerHand(gs.hand[gs.current]) : H.movePhase,
    check,
    spoken: check ? H.liveCheck(nameOf(gs.current), nameOf(other(gs.current))) : H.liveTurn(nameOf(gs.current)),
  };
}

// ── What is in view at a time (layout.ts says where) ───────────────────────
/**
 * Phones: what the dock under the board holds. It is one place of one size, so the board never moves.
 * - map: the board map, in your step ①
 * - ops: the cube pad with 「取消」 and 「確定」, in your step ②
 * - opp1 / opp2: the map, while the other side thinks / once its cube move is chosen
 * - review: the cube pad, while the board is checked after 詰み
 * - over: the buttons after the end
 */
export type DockState = 'map' | 'ops' | 'opp1' | 'opp2' | 'review' | 'over';

export interface DockView {
  state: DockState;
  /** The line over the map in the other side's turn: that it is thinking, or its cube move. */
  note: { kind: 'thinking'; text: string; who: string } | { kind: 'move'; who: string; move: CubeMove } | null;
}

export function dockView(): DockView {
  if (reviewing) return { state: 'review', note: null };
  if (gs.status !== 'playing') return { state: 'over', note: null };
  if (!oppActing() && !isOppTurn()) return { state: phase === 'step2' ? 'ops' : 'map', note: null };
  return phase === 'step2' && selectedMove
    ? { state: 'opp2', note: { kind: 'move', who: match.mode === 'online' ? t().online.opponent : t().controls.tagCpu, move: selectedMove } }
    : { state: 'opp1', note: { kind: 'thinking', ...thinkingText() } };
}

/** PCs: from step ② on, and after the end, the map is small and the panel has its place. */
export function pcStep2(): boolean {
  return phase === 'step2' || reviewing || gs.status !== 'playing';
}

// ── The result ─────────────────────────────────────────────────────────────
export interface ResultView {
  title: string;
  /** Only for 時間切れ, 自爆 and the move limit. */
  reason: string;
  color: string;
  winner: Player | null;
  moves: number;
  /** Your main time left (秒読み once it is used up); null without a clock. */
  timeLeft: string | null;
  placed: number;
  moved: number;
  elapsed: string;
  /** 「盤面を確認する」 is offered. */
  review: boolean;
  nextLevel: boolean;
}

export function resultView(): ResultView {
  const placed = log.filter(e => e.step1.kind === 'place').length;
  const me = mySide();
  const clock = gameClock();
  // a game that ended during your turn (降参, a lost connection) also spent that turn's time
  const left = clock && me ? Math.max(0, clock.left[me] - (gs.current === me ? clock.used : 0)) : 0;
  return {
    ...resultText(gs),
    winner: winnerOf(gs),
    moves: gs.ply,
    timeLeft: !clock || !me ? null : left > 0 || gs.winReason === 'timeout' ? fmtClock(left) : t().result.byoyomi,
    placed,
    moved: log.length - placed,
    elapsed: fmtTime(currentElapsed()),
    review: canPlayOn(),
    nextLevel: nextLevelOf() !== null,
  };
}
