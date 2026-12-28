// Your turn: clicks on the board, step ①, the cube move, and taking a step back.
import type { ControlEvent } from '../controls';
import { legalCubeMoves, movesEqual, completedLines, isMate } from '../../core/game';
import type { CubeMove, Player, Axis } from '../../core/types';
import { sound } from '../sound';
import { wait } from '../tween';
import { t } from '../i18n';
import type { LayerPick } from '../scene3d';
import { tcEndTurn, tcStart } from './clock';
import { countResult, finishGame, playOn, refresh, reviewBoard, startGame, startNextLevel } from './flow';
import { announceTurn, toast } from './notices';
import { showResult } from './result';
import { onlineAgain } from './room';
import { persist } from './saved';
import { clearCheck, flashCell, setBusy, showCubeMove, showMove, showPlace, ui, updatePreview } from './screen';
import {
  busy, canPlaceNow, cpuActing, gs, history, liftPiece, locked, log, match, oppActing, padSelectedSlice, peekLast,
  phase, playCubeMove, playStep1, pushHistory, putGame, reviewing, selectedFrom, selectedMove, setHoverLayer,
  setHoverMove, setPadMode, setPadOpenAxis, setPadSelectedSlice, setPeekLast, setSelectedMove, stepShown,
} from './session';
import { renderTitle } from '../titleScreen';

let lastBusyToast = 0;

export function onCellClick(i: number | null, raw: number | null): void {
  sound.unlock();
  if (!ui || gs.status !== 'playing') return;
  if (oppActing()) {
    if (raw !== null && performance.now() - lastBusyToast > 2500) {
      lastBusyToast = performance.now();
      sound.invalid();
      toast(match.mode === 'online' ? t().toast.oppTurn : t().toast.cpuTurn);
    }
    return;
  }
  if (busy) return;
  if (phase === 'step2') {
    if (raw !== null) {
      sound.invalid();
      toast(t().toast.pickCube, 'info');
    }
    return;
  }
  if (i === null) {
    if (raw !== null) explainInvalid(raw);
    return;
  }
  if (phase === 'step1') {
    if (canPlaceNow()) { void doPlace(i); return; }
    liftPiece(i);
    sound.select();
    refresh();
    return;
  }
  // step1-move-from
  if (i === selectedFrom) { deselectPiece(); return; }
  if (gs.board[i] === gs.current) {
    liftPiece(i);
    sound.select();
    refresh();
    return;
  }
  if (selectedFrom !== null && gs.board[i] === null) void doMove(selectedFrom, i);
}

export function deselectPiece(): void {
  if (phase !== 'step1-move-from') return;
  liftPiece(null);
  sound.deselect();
  refresh();
}

function explainInvalid(raw: number): void {
  sound.invalid();
  flashCell(raw);
  const m = gs.board[raw];
  const T = t().toast;
  if (canPlaceNow()) toast(m ? T.occupied : T.cantPlace, 'warn');
  else if (m && m !== gs.current) toast(T.notYours, 'warn');
  else if (!m && phase === 'step1') toast(T.pickOwn, 'warn');
  else toast(T.cantPick, 'warn');
}

export async function doPlace(i: number): Promise<void> {
  const u = ui;
  if (!u) return;
  const mark = gs.current;
  pushHistory();
  setBusy(true);
  sound.place(mark);
  playStep1({ kind: 'place', index: i });
  persist();
  await showPlace(i, mark);
  if (ui !== u) return;
  stepShown();
  noteOwnLine(mark);
  setBusy(false);
  refresh();
}

export async function doMove(from: number, to: number): Promise<void> {
  const u = ui;
  if (!u) return;
  const mark = gs.current;
  pushHistory();
  setBusy(true);
  sound.move(mark); // it lands with the place sound, timed to the animation's touchdown
  playStep1({ kind: 'move', from, to });
  persist();
  await showMove(from, to, mark);
  if (ui !== u) return;
  stepShown();
  noteOwnLine(mark);
  setBusy(false);
  refresh();
}

/** Step ① completed your own line: it only counts if it survives your cube move (then it is 王手). */
function noteOwnLine(mark: Player): void {
  if (gs.status !== 'playing' || cpuActing || completedLines(gs.board, mark).length === 0) return;
  toast(isMate(gs.board, mark) ? t().toast.unbreakable : t().toast.ownLine);
}

/** `fromRoom`: the move came from the online room, so it is not sent there again. */
export async function doCubeMove(move: CubeMove, fromRoom = false): Promise<void> {
  const u = ui;
  if (!u || busy || phase !== 'step2' || gs.status !== 'playing') return;
  if (!legalCubeMoves(gs).some(m => movesEqual(m, move))) { sound.invalid(); return; }
  const mover = gs.current;
  const plyBefore = gs.ply;
  tcEndTurn(gs.current); // the turn is over once the cube move is confirmed
  pushHistory();
  sound.confirm();
  setSelectedMove(null);
  setHoverMove(null);
  setPadSelectedSlice(null);
  setBusy(true);
  clearCheck(); // the pieces are about to move
  updatePreview();
  const next = playCubeMove(move);
  if (next.status !== 'playing') countResult(next);
  persist();
  // online: your turn goes to the room at once (your opponent's, being shown, came from it)
  const turn = log[log.length - 1];
  if (match.mode === 'online' && !fromRoom && mover === match.found.me && turn) {
    match.link.turn(plyBefore, { step1: turn.step1, cube: move });
  }

  await wait(110);
  if (ui !== u) return;
  if (move.kind === 'rotate') sound.rotate();
  else sound.slide();
  await showCubeMove(move, next.board);
  if (ui !== u) return;
  stepShown();
  if (gs.status !== 'playing') {
    await finishGame();
    return;
  }
  setBusy(false);
  refresh();
  announceTurn();
  tcStart();
}

// ── Choosing the cube move on the cube pad ─────────────────────────────────
/** 回転 or 繰越. */
export function choosePadMode(m: 'rotate' | 'slide'): void {
  sound.click();
  setPadMode(m);
  setHoverMove(null);
  setHoverLayer(null);
  refresh();
}

export function chooseAxis(ax: Axis): void {
  sound.click();
  setPadOpenAxis(ax);
  setPadSelectedSlice(selectedMove?.kind === 'rotate' && selectedMove.axis === ax
    ? { axis: ax, layer: selectedMove.layer }
    : null);
  setHoverLayer(null);
  refresh();
}

/** A layer. If a rotation of another layer on its axis is already chosen, the same turn of this layer takes its place. */
export function chooseSlice(lp: LayerPick | null): void {
  if (lp && selectedMove?.kind === 'rotate' && selectedMove.axis === lp.axis && selectedMove.layer !== lp.layer) {
    chooseMove({ ...selectedMove, layer: lp.layer });
    return;
  }
  sound.click();
  setPadSelectedSlice(lp);
  if (lp) setPadOpenAxis(lp.axis);
  refresh();
}

export function chooseMove(m: CubeMove): void {
  if (!selectedMove || !movesEqual(selectedMove, m)) sound.preview();
  setSelectedMove(m);
  setHoverMove(null);
  setPadOpenAxis(m.axis);
  if (m.kind === 'rotate') {
    setPadSelectedSlice({ axis: m.axis, layer: m.layer });
  }
  refresh();
}

// ── 取消 ──────────────────────────────────────────────────────────────────────
/**
 * 取消 (step ②): strictly undo ONE step at a time:
 *  1) If a cube move is selected -> deselect that move (stay in step ②)
 *  2) Else if a layer slice is selected -> deselect that slice (stay in step ②)
 *  3) Else -> take back this turn's step ① placement/move.
 */
export function handleStep2Cancel(): void {
  if (!ui || locked() || phase !== 'step2' || gs.status !== 'playing') return;
  if (!releaseSelection()) cancelStep1();
}

/** Lets go of the chosen cube move or, without one, of the chosen layer; false if nothing was chosen. */
export function releaseSelection(): boolean {
  if (selectedMove) {
    setSelectedMove(null);
    setHoverMove(null);
    sound.cancel();
  } else if (padSelectedSlice) {
    setPadSelectedSlice(null);
    setHoverLayer(null);
    sound.deselect();
  } else {
    return false;
  }
  refresh(); // (rebuilds the cube pad, so its buttons and layers lose the colour of the choice)
  return true;
}

/** 取消 (step ②): take back this turn's placement or move, to make it again. */
function cancelStep1(): void {
  if (!ui || locked() || phase !== 'step2' || gs.status !== 'playing') return;
  // the snapshot taken just before this turn's step ①
  const snap = history[history.length - 1];
  if (!snap || snap.gameState.ply !== gs.ply || snap.gameState.current !== gs.current) return;
  const kind = log[log.length - 1]?.step1.kind === 'move' ? 'move' : 'place';
  putGame({ ...snap, history: history.slice(0, -1) });
  // a move starts over from choosing the piece, not with it still lifted
  if (snap.phase === 'step1-move-from') liftPiece(null);
  sound.undo();
  toast(t().toast.undone(kind));
  refresh();
}

// ── The panel ───────────────────────────────────────────────────────────────
export function onControlEvent(e: ControlEvent): void {
  sound.unlock();
  // while the other side plays, only the result / navigation stay available
  if (oppActing() && e.type !== 'showResult' && e.type !== 'replay' && e.type !== 'title') return;
  switch (e.type) {
    case 'hoverMove':
      setHoverMove(e.move);
      updatePreview();
      break;
    case 'selectMove':
      if (!selectedMove || !movesEqual(selectedMove, e.move)) sound.preview();
      setSelectedMove(e.move);
      updatePreview();
      break;
    case 'confirm':
      if (selectedMove && !reviewing) void doCubeMove(selectedMove);
      break;
    case 'cancel':
      handleStep2Cancel();
      break;
    case 'peekLast':
      if (e.on && !peekLast) sound.preview();
      setPeekLast(e.on);
      updatePreview();
      break;
    case 'axisSwitch':
      sound.click();
      break;
    case 'toggleLog':
      sound.toggle(e.open);
      break;
    case 'showResult':
      showResult(true);
      break;
    case 'review':
      sound.click();
      reviewBoard();
      break;
    case 'playOn':
      sound.click();
      playOn();
      break;
    case 'nextLevel':
      sound.click();
      startNextLevel();
      break;
    case 'replay':
      sound.click();
      if (match.mode === 'online') onlineAgain();
      else startGame();
      break;
    case 'title':
      sound.click();
      renderTitle();
      break;
  }
}
