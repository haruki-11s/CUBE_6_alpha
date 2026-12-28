// What the play screen shows (src/ui/play/view.ts). These tests run without a page, so they also make sure that
// working it out never needs one: the screen can be laid out anew and must still say the same.
import { beforeEach, describe, expect, it } from 'vitest';
import { applyFullTurn, applyStep1Place, initialGameState, legalCubeMoves } from '../src/core/game';
import { toIndex } from '../src/core/board';
import type { CpuLevel } from '../src/core/ai';
import { CLOCK_PRESETS, newClock, type ClockInfo } from '../src/core/clock';
import type { CubeMove, GameState, Mark, Player } from '../src/core/types';
import type { GameLink } from '../src/ui/onlineApi';
import { setLang, t } from '../src/ui/i18n';
import { changeSetting } from '../src/ui/settings';
import { PLAYER_COLORS } from '../src/ui/theme';
import { clockOff, resetPlayTime } from '../src/ui/play/clock';
import {
  canDirectOperate, endReview, isPickable, markBusy, putGame, reopenGame, resetChoice, setCpuActing, setHoverMove, setMatch, setPadSelectedSlice, setPeekLast,
  setReviewing, setReviewUntil, setSelectedMove, stopGame, type GameMatch,
} from '../src/ui/play/session';
import {
  bannerView, boardView, cancelTip, dockView, ghostAt, helpView, mapView, panelView, pcStep2, pillView, previewView,
  resultView, sideView, statusView,
} from '../src/ui/play/view';

type Cell = [number, number, number];
const cell = (c: Cell): number => toIndex(...c);
const cells = (list: Cell[]): number[] => list.map(cell).sort((a, b) => a - b);
const other = (p: Player): Player => (p === 'O' ? 'X' : 'O');
const rot = (axis: 'X' | 'Y' | 'Z', layer: 0 | 1 | 2, dir: 'CW' | 'CCW'): CubeMove => ({ kind: 'rotate', axis, layer, dir });
const slide = (axis: 'X' | 'Y' | 'Z', dir: 'forward' | 'backward'): CubeMove => ({ kind: 'slide', axis, dir });

// ── Positions: one turn before each ending, with the turn that ends it ───────
type Ending = 'mate' | 'notBroken' | 'self' | 'draw';
const POS: Record<Ending, { own: Cell[]; opp: Cell[]; place: Cell; cube: CubeMove }> = {
  // the centre column is completed, which no cube move breaks
  mate: { own: [[1, 0, 1], [1, 1, 1]], opp: [[0, 0, 0], [2, 2, 0]], place: [1, 2, 1], cube: rot('Y', 2, 'CW') },
  // the opponent has a line on the bottom edge, and the turn leaves it there
  notBroken: { own: [[0, 2, 0], [2, 1, 1], [0, 1, 2]], opp: [[0, 0, 0], [1, 0, 0], [2, 0, 0]], place: [1, 1, 1], cube: rot('Z', 2, 'CW') },
  // the cube move completes the opponent's line
  self: { own: [[2, 0, 1], [2, 2, 1], [0, 1, 0]], opp: [[1, 2, 2], [0, 1, 1], [0, 0, 1]], place: [1, 1, 1], cube: rot('Y', 2, 'CW') },
  // the move limit is reached
  draw: { own: [[1, 0, 1], [1, 1, 1]], opp: [[0, 0, 0], [2, 2, 0]], place: [0, 2, 2], cube: slide('Y', 'forward') },
};

function position(own: Cell[], opp: Cell[], mover: Player, ply = mover === 'O' ? 18 : 19): GameState {
  const board: Mark[] = Array(27).fill(null);
  own.forEach(c => { board[cell(c)] = mover; });
  opp.forEach(c => { board[cell(c)] = other(mover); });
  const hand = (p: Player): number => 6 - board.filter(m => m === p).length;
  return { ...initialGameState(), board, current: mover, hand: { O: hand('O'), X: hand('X') }, ply };
}
function before(e: Ending, mover: Player): GameState {
  const s = position(POS[e].own, POS[e].opp, mover);
  return e === 'draw' ? { ...s, settings: { turnLimit: s.ply + 1 } } : s;
}
const afterStep1 = (e: Ending, mover: Player): GameState => applyStep1Place(before(e, mover), cell(POS[e].place));
const ended = (e: Ending, mover: Player): GameState =>
  applyFullTurn(before(e, mover), { kind: 'place', index: cell(POS[e].place) }, POS[e].cube);
/** All 12 pieces are on the board, so step ① is a move. */
const movePhase = (): GameState => position(
  [[0, 0, 0], [2, 0, 0], [0, 2, 1], [1, 1, 2], [2, 2, 2], [0, 1, 0]],
  [[1, 0, 0], [2, 1, 0], [0, 0, 2], [1, 2, 0], [2, 0, 1], [0, 2, 2]], 'O');

// ── Who plays ────────────────────────────────────────────────────────────────
const OPP = 'PLAYER-12345';
const clock = (): ClockInfo => newClock(CLOCK_PRESETS['3m30s']);
const local: GameMatch = { mode: 'local', undos: 0 };
const cpu = (human: Player, level: CpuLevel = 4, c: ClockInfo | null = null): GameMatch => ({ mode: 'cpu', level, human, undos: 0, clock: c });
const online = (me: Player, c = clock()): GameMatch => ({
  mode: 'online', undos: 0, clock: c, link: {} as GameLink, found: { kind: 'random', opponent: OPP, me, code: null, room: 'test' },
});

/** Puts a game on the screen as it stands. */
function show(gameState: GameState, m: GameMatch, more: Omit<Parameters<typeof putGame>[0], 'gameState'> = {}): void {
  setMatch(m);
  markBusy(false);
  setCpuActing(false);
  endReview();
  resetChoice();
  putGame({ gameState, ...more });
}
const step2 = (e: Ending, mover: Player, m: GameMatch): void => show(afterStep1(e, mover), m, {
  phase: 'step2', lastMoved: cell(POS[e].place),
  log: [{ ply: 19, player: mover, step1: { kind: 'place', index: cell(POS[e].place) }, cube: null }],
});

beforeEach(() => {
  setLang('ja');
  changeSetting('showHints', true);
  changeSetting('showStep1Help', true);
  changeSetting('showStep2Help', true);
  clockOff();
  resetPlayTime(61_000);
});

describe('the board', () => {
  it('step ①: every empty cell can be clicked, and would get the piece of the player to move', () => {
    show(initialGameState(), local);
    expect(boardView()).toMatchObject({ turn: 'O', over: false, reviewing: false, oppTurn: false, lifted: null, check: [] });
    expect(boardView().targets).toHaveLength(27);
    expect(ghostAt(13)).toBe('O');
  });

  it('nothing can be clicked during an animation, in step ②, on the other side\'s turn or after the end', () => {
    show(initialGameState(), local);
    markBusy(true);
    expect(boardView().targets).toEqual([]);
    expect(ghostAt(13)).toBeNull();
    step2('mate', 'O', local);
    expect(boardView().targets).toEqual([]);
    show(initialGameState(), online('X'));
    expect(boardView()).toMatchObject({ targets: [], oppTurn: true });
    show(initialGameState(), cpu('X'));
    setCpuActing(true);
    expect(boardView()).toMatchObject({ targets: [], oppTurn: true });
    show(ended('mate', 'O'), local);
    expect(boardView()).toMatchObject({ targets: [], over: true });
  });

  it('the CPU\'s turn is closed to you from its first moment, before it starts to think', () => {
    show(initialGameState(), cpu('X'));
    expect(boardView()).toMatchObject({ targets: [], oppTurn: true });
    expect(isPickable(13)).toBe(false);
    expect([statusView().thinking, pillView()?.kind, helpView({ 1: false, 2: false })]).toEqual([true, 'opp', null]);
    step2('mate', 'X', cpu('O'));
    expect([canDirectOperate(), dockView().state, panelView().cpu?.acting]).toEqual([false, 'opp1', true]);
    // and it is over once its cube move turns: you are next
    markBusy(true);
    expect([boardView().oppTurn, panelView().cpu?.acting]).toEqual([false, false]);
  });

  it('with all pieces placed: your own pieces, then the empty cells for the piece picked up', () => {
    const s = movePhase(), own = s.board.flatMap((m, i) => (m === 'O' ? [i] : [])), empty = s.board.flatMap((m, i) => (m === null ? [i] : []));
    show(s, local);
    expect(boardView().targets).toEqual(own);
    expect(ghostAt(empty[0])).toBeNull();
    show(s, local, { phase: 'step1-move-from', selectedFrom: own[0] });
    expect(boardView()).toMatchObject({ lifted: own[0], targets: empty });
    expect(ghostAt(empty[0])).toBe('O');
  });

  it('王手: the line that has to be broken, in its owner\'s colour, until the game is over', () => {
    show(before('notBroken', 'X'), local);
    const [line, ...more] = boardView().check;
    expect(more).toEqual([]);
    expect(line.player).toBe('O');
    expect([...line.line].sort((a, b) => a - b)).toEqual(cells(POS.notBroken.opp));
    expect(mapView(previewView()).check).toEqual(line.line);
    show(ended('notBroken', 'X'), local);
    expect(boardView().check).toEqual([]);
  });

  it('the map marks the winning line, but not on the board after a cube move that is tried', () => {
    show(ended('mate', 'O'), cpu('X'));
    expect([...mapView(previewView()).win].sort((a, b) => a - b)).toEqual(cells([[1, 0, 1], [1, 1, 1], [1, 2, 1]]));
    setReviewing(true);
    setSelectedMove(rot('X', 0, 'CW'));
    const map = mapView(previewView());
    expect(map.win).toEqual([]);
    expect(map.preview?.move).toEqual(rot('X', 0, 'CW'));
  });
});

describe('a cube move that is pointed at or chosen', () => {
  const outcomeOf = (e: Ending, move: CubeMove): unknown => { step2(e, 'O', local); setSelectedMove(move); return previewView().outcome; };

  it('says what it leads to', () => {
    expect(outcomeOf('mate', POS.mate.cube)).toBe('mate');
    expect(outcomeOf('notBroken', POS.notBroken.cube)).toBe('notBroken');
    expect(outcomeOf('notBroken', rot('X', 0, 'CW'))).toBe('escape');
    expect(outcomeOf('self', POS.self.cube)).toBe('self');
    expect(outcomeOf('draw', POS.draw.cube)).toBe('limit');
    show(applyStep1Place(initialGameState(), 0), local, { phase: 'step2' });
    setSelectedMove(slide('X', 'forward'));
    expect(previewView()).toMatchObject({ outcome: null, lines: [] });
    // a line on the edge can be broken: 王手, not 詰み
    show(applyStep1Place(position([[0, 0, 0], [1, 0, 0]], [[0, 2, 2], [2, 2, 1]], 'O'), cell([2, 0, 0])), local, { phase: 'step2' });
    setSelectedMove(rot('Y', 2, 'CW'));
    const { outcome, lines: [line, ...more] } = previewView();
    expect(outcome).toBe('check');
    expect(more).toEqual([]);
    expect(line.player).toBe('O');
    expect([...line.line].sort((a, b) => a - b)).toEqual(cells([[0, 0, 0], [1, 0, 0], [2, 0, 0]]));
  });

  it('the one pointed at goes before the one chosen; the board after it is always shown', () => {
    step2('mate', 'O', local);
    expect(previewView()).toEqual({ move: null, candidate: false, after: null, lines: [], outcome: null });
    setSelectedMove(POS.mate.cube);
    setHoverMove(slide('X', 'forward'));
    expect(previewView()).toMatchObject({ move: slide('X', 'forward'), candidate: true });
    setHoverMove(null);
    changeSetting('showHints', false);
    const p = previewView();
    expect(p).toMatchObject({ move: POS.mate.cube, candidate: true, lines: [], outcome: null });
    expect(p.after).toEqual(ended('mate', 'O').board);
  });

  it('on the CPU\'s turn only its own choice shows, without a word on what it leads to', () => {
    step2('mate', 'X', cpu('O'));
    setCpuActing(true);
    setHoverMove(slide('X', 'forward'));
    expect(previewView().move).toBeNull();
    setSelectedMove(POS.mate.cube);
    expect(previewView()).toMatchObject({ move: POS.mate.cube, candidate: true, outcome: null });
  });

  it('「直前」 shows the last cube move played, not as one to choose from', () => {
    show({ ...before('draw', 'O'), lastCubeMove: slide('Z', 'backward') }, local);
    expect(previewView().move).toBeNull();
    setPeekLast(true);
    expect(previewView()).toEqual({ move: slide('Z', 'backward'), candidate: false, after: null, lines: [], outcome: null });
    expect(mapView(previewView())).toMatchObject({ preview: null, guide: slide('Z', 'backward') });
  });

  it('after 詰み every cube move can be tried, and leaves the line on the board', () => {
    changeSetting('showHints', false); // (while checking, the outcome is always shown)
    show(ended('mate', 'O'), cpu('X'));
    setReviewing(true);
    for (const m of legalCubeMoves({ ...ended('mate', 'O'), status: 'playing' })) {
      setSelectedMove(m);
      expect(previewView()).toMatchObject({ move: m, candidate: true, outcome: 'notBroken' });
    }
  });

  it('取消 says what it undoes', () => {
    step2('mate', 'O', local);
    expect(cancelTip()).toBe(t().controls.undoTip);
    setPadSelectedSlice({ axis: 'Y', layer: 2 });
    expect(cancelTip()).toBe(t().controls.undoSliceTip);
    setSelectedMove(POS.mate.cube);
    expect(cancelTip()).toBe(t().controls.undoMoveTip);
  });
});

describe('the top bar', () => {
  it('each player: name, level, pieces left, whose turn it is, and a clock if there is one', () => {
    show(before('mate', 'O'), local);
    expect(sideView('O')).toEqual({ name: 'PLAYER 1', level: null, hand: 4, turn: true, clock: false });
    expect(sideView('X')).toEqual({ name: 'PLAYER 2', level: null, hand: 4, turn: false, clock: false });
    show(before('mate', 'O'), cpu('X', 3, clock()));
    expect(sideView('O')).toEqual({ name: 'CPU', level: 'Lv.3', hand: 4, turn: true, clock: true });
    expect(sideView('X')).toEqual({ name: 'あなた', level: null, hand: 4, turn: false, clock: true });
    show(before('mate', 'O'), online('O'));
    expect([sideView('O').name, sideView('X').name, sideView('X').level]).toEqual(['あなた', OPP, null]);
    show(ended('mate', 'O'), local);
    expect([sideView('O').turn, sideView('X').turn]).toEqual([false, false]);
  });

  it('whose turn it is, with the step being played', () => {
    const step1 = { first: '配置', second: t().hud.cube, now: 1 };
    show(initialGameState(), local);
    expect(statusView()).toEqual({ kind: 'turn', text: 'PLAYER 1 TURN', thinking: false, mark: false, who: null, steps: step1, ply: '手数 0', note: null });
    show(initialGameState(), cpu('O'));
    expect(statusView()).toMatchObject({ kind: 'turn', text: 'YOUR TURN', thinking: false });
    show(movePhase(), cpu('O'));
    expect(statusView().steps).toEqual({ ...step1, first: '移動' });
    step2('mate', 'O', online('O'));
    expect(statusView()).toMatchObject({ text: 'YOUR TURN', steps: { ...step1, now: 2 } });
  });

  it('the other side: thinking until its step ① is on the board', () => {
    show(initialGameState(), cpu('X'));
    setCpuActing(true);
    expect(statusView()).toMatchObject({ kind: 'cpu', text: 'CPU TURN', thinking: true, mark: false });
    step2('mate', 'O', cpu('X'));
    setCpuActing(true);
    expect(statusView()).toMatchObject({ kind: 'cpu', thinking: false, steps: { now: 2 } });
    show(initialGameState(), online('X'));
    expect(statusView()).toMatchObject({ kind: 'turn', text: 'OPPONENT TURN', thinking: true });
  });

  it('only a 王手 against you is highlighted; your own is a small mark', () => {
    show(before('notBroken', 'X'), local);
    expect(statusView()).toMatchObject({ kind: 'check', text: '王手！', who: 'PLAYER 2', mark: false });
    show(before('notBroken', 'X'), cpu('X'));
    expect(statusView()).toMatchObject({ kind: 'check', text: '王手！', who: null, mark: false });
    show(before('notBroken', 'X'), cpu('O'));
    setCpuActing(true);
    expect(statusView()).toMatchObject({ kind: 'cpu', text: 'CPU TURN', mark: true });
    show(before('notBroken', 'X'), online('O'));
    expect(statusView()).toMatchObject({ kind: 'turn', text: 'OPPONENT TURN', mark: true });
  });

  it('after the end the result, and while the board is checked that nothing is played', () => {
    show(ended('mate', 'O'), cpu('X'));
    expect(statusView()).toMatchObject({ kind: 'over', text: 'CPU WIN', steps: null, ply: '手数 19' });
    setReviewing(true);
    expect(statusView()).toMatchObject({ kind: 'review', text: '盤面確認中', note: '対局は進みません', steps: null, ply: null });
  });

  it('the move limit is given with the number of moves', () => {
    show(before('draw', 'O'), local);
    expect(statusView().ply).toBe('手数 18 / 19');
  });
});

describe('the help window and the pill under the board', () => {
  const open = { 1: false, 2: false };

  it('step ①: place, or pick a piece and then its new cell', () => {
    show(initialGameState(), local);
    expect(helpView(open)).toEqual({ step: 1, title: '配置', lead: t().controls.leadPlace, check: null, escapes: null });
    show(movePhase(), local);
    expect(helpView(open)).toMatchObject({ step: 1, title: '移動', lead: t().controls.leadPickPiece });
    show(movePhase(), local, { phase: 'step1-move-from', selectedFrom: 0 });
    expect(helpView(open)?.lead).toBe(t().controls.leadPickTarget);
  });

  it('王手: whose line, and in step ② how many cube moves break it (with the hints on)', () => {
    show(before('notBroken', 'O'), cpu('O'));
    expect(helpView(open)).toMatchObject({ step: 1, check: t().controls.checkStep1('CPU'), escapes: null });
    step2('notBroken', 'O', cpu('O'));
    const v = helpView(open);
    expect(v).toMatchObject({ step: 2, title: 'キューブ操作', lead: t().controls.helpStep2Lead, check: t().controls.checkStep2('CPU') });
    expect(v?.escapes).toBeGreaterThan(0);
    changeSetting('showHints', false);
    expect(helpView(open)?.escapes).toBeNull();
  });

  it('is closed for this match, by the setting, on the other side\'s turn, during an animation and after the end', () => {
    show(initialGameState(), local);
    expect(helpView({ 1: true, 2: false })).toBeNull();
    markBusy(true);
    expect(helpView(open)).toBeNull();
    markBusy(false);
    changeSetting('showStep1Help', false);
    expect(helpView(open)).toBeNull();
    step2('mate', 'O', local);
    expect(helpView({ 1: true, 2: false })?.step).toBe(2);
    expect(helpView({ 1: false, 2: true })).toBeNull();
    changeSetting('showStep2Help', false);
    expect(helpView(open)).toBeNull();
    show(initialGameState(), online('X'));
    expect(helpView(open)).toBeNull();
    show(ended('mate', 'O'), cpu('X'));
    expect(helpView(open)).toBeNull();
    setReviewing(true);
    expect(helpView(open)).toBeNull();
  });

  it('the pill: who is thinking, or the piece picked up', () => {
    show(initialGameState(), local);
    expect(pillView()).toBeNull();
    show(initialGameState(), cpu('X', 2));
    setCpuActing(true);
    expect(pillView()).toEqual({ kind: 'opp', text: t().controls.cpuThinking, who: 'Lv.2' });
    show(initialGameState(), online('X'));
    expect(pillView()).toEqual({ kind: 'opp', text: t().online.oppThinking, who: OPP });
    markBusy(true);
    expect(pillView()).toBeNull();
    show(movePhase(), local, { phase: 'step1-move-from', selectedFrom: cell([0, 0, 0]) });
    expect(pillView()).toMatchObject({ kind: 'lifted' });
    step2('mate', 'X', cpu('O'));
    setCpuActing(true);
    expect(pillView()).toBeNull();
  });
});

describe('the announcement of a turn', () => {
  it('whose turn it is, with the pieces left, the move phase or 王手', () => {
    show(initialGameState(), cpu('O'));
    expect(bannerView()).toEqual({ side: 'O', text: 'YOUR TURN', sub: '手駒 残り6', check: false, spoken: 'あなたの番です。' });
    show(movePhase(), local);
    expect(bannerView()).toMatchObject({ text: 'PLAYER 1 TURN', sub: '移動フェーズ' });
    show(before('notBroken', 'X'), online('X'));
    expect(bannerView()).toEqual({ side: 'X', text: 'YOUR TURN', sub: '王手！ 列を崩せ', check: true, spoken: t().hud.liveCheck('あなた', OPP) });
  });
});

describe('what is in view at a time', () => {
  const both = (): [string, boolean] => [dockView().state, pcStep2()];

  it('phones: the dock changes with the step; PCs: the small map from step ② on and after the end', () => {
    show(initialGameState(), local);
    expect(both()).toEqual(['map', false]);
    step2('mate', 'O', local);
    expect(both()).toEqual(['ops', true]);
    setSelectedMove(POS.mate.cube);
    expect(both()).toEqual(['ops', true]);
    show(movePhase(), local, { phase: 'step1-move-from', selectedFrom: cell([0, 0, 0]) });
    expect(both()).toEqual(['map', false]);
    step2('mate', 'X', cpu('O'));
    setCpuActing(true);
    expect(both()).toEqual(['opp1', true]);
    step2('mate', 'X', online('O'));
    expect(both()).toEqual(['opp1', true]);
    show(ended('mate', 'O'), cpu('X'));
    expect(both()).toEqual(['over', true]);
    setReviewing(true);
    expect(both()).toEqual(['review', true]);
  });

  it('phones: your own turn and the end need no line over the map', () => {
    show(initialGameState(), cpu('O'));
    expect(dockView().note).toBeNull();
    step2('mate', 'O', cpu('O'));
    setSelectedMove(POS.mate.cube);
    expect(dockView()).toEqual({ state: 'ops', note: null });
    show(ended('mate', 'O'), cpu('X'));
    expect(dockView()).toEqual({ state: 'over', note: null });
  });

  it('phones: the line of the CPU\'s turn says that it thinks, then names its cube move', () => {
    show(initialGameState(), cpu('X', 2));
    const thinking = { state: 'opp1', note: { kind: 'thinking', text: t().controls.cpuThinking, who: 'Lv.2' } };
    expect(dockView()).toEqual(thinking); // from the first moment on
    setCpuActing(true);
    expect(dockView()).toEqual(thinking);
    step2('mate', 'X', cpu('O', 2));
    setCpuActing(true);
    expect(dockView()).toEqual({ state: 'opp1', note: { kind: 'thinking', text: t().controls.cpuChoosing, who: 'Lv.2' } });
    setSelectedMove(POS.mate.cube);
    expect(dockView()).toEqual({ state: 'opp2', note: { kind: 'move', who: t().controls.tagCpu, move: POS.mate.cube } });
  });

  it('phones: an online opponent is called by name, and its cube move is not the CPU\'s', () => {
    show(initialGameState(), online('X'));
    expect(dockView()).toEqual({ state: 'opp1', note: { kind: 'thinking', text: t().online.oppThinking, who: OPP } });
    step2('mate', 'X', online('O'));
    expect(dockView().note).toEqual({ kind: 'thinking', text: t().online.oppChoosing, who: OPP });
    setCpuActing(true);
    setSelectedMove(POS.mate.cube);
    expect(dockView()).toEqual({ state: 'opp2', note: { kind: 'move', who: t().online.opponent, move: POS.mate.cube } });
  });
});

describe('the panel', () => {
  it('names the players and the other side', () => {
    show(initialGameState(), local);
    expect(panelView()).toMatchObject({ names: { O: 'PLAYER 1', X: 'PLAYER 2' }, cpu: null, check: null, resultText: undefined, reviewLeft: null });
    show(initialGameState(), cpu('X', 5));
    setCpuActing(true);
    expect(panelView()).toMatchObject({ names: { O: 'CPU', X: 'あなた' }, cpu: { side: 'O', label: 'Lv.5', acting: true } });
    show(initialGameState(), online('O'));
    expect(panelView()).toMatchObject({ names: { O: 'あなた', X: OPP }, cpu: { side: 'X', label: OPP, acting: false, online: true } });
  });

  it('王手: who checks, and how many cube moves break it (with the hints on)', () => {
    show(before('notBroken', 'O'), local);
    expect(panelView().check).toMatchObject({ by: 'X' });
    expect(panelView().check?.escapes).toBeGreaterThan(0);
    changeSetting('showHints', false);
    expect(panelView().check).toEqual({ by: 'X', escapes: null });
  });

  it('on the turn played after 詰み (誤審の訂正), what a cube move leads to is always shown', () => {
    changeSetting('showHints', false);
    show(ended('mate', 'O'), cpu('X'));
    reopenGame();
    expect(statusView().kind).toBe('check');
    expect(panelView().check).toEqual({ by: 'O', escapes: 0 });
    const at = boardView().targets[0];
    show(applyStep1Place({ ...ended('mate', 'O'), status: 'playing' }, at), cpu('X'), { phase: 'step2' });
    setSelectedMove(slide('X', 'forward'));
    expect(previewView().outcome).toBe('notBroken');
  });

  it('online, the time left to check the board after you were mated', () => {
    show(ended('mate', 'O'), online('X'));
    setReviewUntil(performance.now() + 29_500);
    setReviewing(true);
    expect(panelView()).toMatchObject({ canReview: true, reviewing: true, reviewLeft: t().online.reviewLeft(30) });
    setReviewUntil(performance.now() - 1);
    expect(panelView().canReview).toBe(false);
  });
});

describe('the result', () => {
  type End = Ending | 'timeout' | 'resign' | 'disconnect';
  /** The game as it is after that ending, on `mover`'s turn. */
  function end(e: End, mover: Player, m: GameMatch): void {
    if (e === 'timeout' || e === 'resign' || e === 'disconnect') {
      show(before('draw', mover), m);
      stopGame(`win:${other(mover)}`, e);
    } else {
      show(ended(e, mover), m);
      // online, a mated player has 30 s to check the board
      if (e === 'mate' && m.mode === 'online' && m.found.me !== mover) setReviewUntil(performance.now() + 30_000);
    }
  }
  /** Whether that ending is won by the player who makes the last turn (null: by nobody). */
  const moverWins: Record<End, boolean | null> = {
    mate: true, notBroken: false, self: false, draw: null, timeout: false, resign: false, disconnect: false,
  };
  /** Only these say why (user's decision in Issue #4). */
  const reasons: Partial<Record<End, string>> = { timeout: '時間切れ', self: '自爆' };
  const games: { name: string; match: GameMatch; endings: End[]; title: Record<Player, string>; me: Player | null }[] = [
    { name: 'two people', match: local, endings: ['mate', 'notBroken', 'self', 'draw'], title: { O: 'PLAYER 1 WIN', X: 'PLAYER 2 WIN' }, me: null },
    ...(['O', 'X'] as const).flatMap(me => [
      {
        name: `CPU, you are ${me}`, match: cpu(me), me, endings: ['mate', 'notBroken', 'self', 'draw', 'timeout'] as End[],
        title: { [me]: 'YOU WIN', [other(me)]: 'CPU WIN' } as Record<Player, string>,
      },
      {
        name: `online, you are ${me}`, match: online(me), me, endings: ['mate', 'notBroken', 'self', 'timeout', 'resign', 'disconnect'] as End[],
        title: { [me]: 'YOU WIN', [other(me)]: 'YOU LOSE' } as Record<Player, string>,
      },
    ]),
  ];

  for (const g of games) for (const e of g.endings) for (const mover of ['O', 'X'] as const) {
    it(`${g.name}: ${e} on the turn of ${mover}`, () => {
      end(e, mover, g.match);
      const won = moverWins[e], winner = won === null ? null : won ? mover : other(mover);
      const v = resultView();
      expect(v.winner).toBe(winner);
      expect(v.title).toBe(winner ? g.title[winner] : 'DRAW');
      expect(v.reason).toBe(e === 'draw' ? `手数上限（${mover === 'O' ? 19 : 20}手）` : reasons[e] ?? '');
      expect(v.color).toBe(winner ? PLAYER_COLORS[winner].css : '#ffcc4d');
      // 「盤面を確認する」 is for a person who was mated; the next level for a win against the CPU
      expect(v.review).toBe(e === 'mate' && (g.me === null || g.me !== mover));
      expect(v.nextLevel).toBe(g.match.mode === 'cpu' && winner === g.me);
      // the panel and the top bar say the same
      expect(panelView()).toMatchObject({ resultText: v.title, canReview: v.review, nextLevel: v.nextLevel });
      expect(statusView()).toMatchObject({ kind: 'over', text: v.title });
    });
  }

  it('gives the moves, the pieces placed and moved, and the time played', () => {
    const place = (ply: number, player: Player): object => ({ ply, player, step1: { kind: 'place', index: 0 }, cube: slide('X', 'forward') });
    show(ended('mate', 'O'), local, { log: [place(17, 'O'), place(18, 'X'), { ply: 19, player: 'O', step1: { kind: 'move', from: 0, to: 1 }, cube: slide('X', 'forward') }] as never });
    expect(resultView()).toMatchObject({ moves: 19, placed: 2, moved: 1, elapsed: '1:01', timeLeft: null });
  });

  it('on a clock, your main time left: less the turn in which the game stopped, or 秒読み once it is used up', () => {
    const left = (O: number, X: number, used = 0): ClockInfo => ({ ...clock(), left: { O, X }, used });
    show(ended('mate', 'O'), cpu('O', 4, left(75_000, 30_000)));
    expect(resultView().timeLeft).toBe('1:15');
    end('resign', 'O', online('O', left(75_000, 30_000, 5_000)));
    expect(resultView().timeLeft).toBe('1:10');
    end('resign', 'X', online('O', left(75_000, 30_000, 5_000)));
    expect(resultView().timeLeft).toBe('1:15');
    show(ended('mate', 'O'), cpu('O', 4, left(0, 30_000)));
    expect(resultView().timeLeft).toBe('秒読み');
    end('timeout', 'O', cpu('O', 4, left(0, 30_000)));
    expect(resultView().timeLeft).toBe('0:00');
  });

  it('there is no next level after Lv.5 while the hidden one is locked', () => {
    show(ended('mate', 'O'), cpu('O', 5));
    expect(resultView().nextLevel).toBe(false);
  });
});

describe('in English', () => {
  it('says the same in English', () => {
    setLang('en');
    show(before('notBroken', 'X'), cpu('X'));
    expect([sideView('X').name, statusView().text, statusView().steps?.first]).toEqual([t().common.you, t().hud.check, t().hud.place]);
    expect(bannerView().spoken).toBe(t().hud.liveCheck(t().common.you, 'CPU'));
    show(ended('self', 'O'), cpu('O'));
    expect(resultView()).toMatchObject({ title: 'CPU WIN', reason: t().result.selfDestruct });
    expect(`${bannerView().spoken}${resultView().reason}`).not.toMatch(/[ぁ-んァ-ヶ一-龠]/);
  });
});
