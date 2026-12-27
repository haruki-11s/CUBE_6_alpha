// The game on screen and its save on this device (src/ui/play/saved.ts), as the steps of a turn go by.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allCubeMoves, applyFullTurn, initialGameState, legalMoves, legalPlacements } from '../src/core/game';
import { toIndex } from '../src/core/board';
import type { SaveData } from '../src/core/save';
import type { CubeMove, GameState, Mark, Step1Action } from '../src/core/types';
import { persist, readSave } from '../src/ui/play/saved';
import {
  gs, history, playCubeMove, playStep1, pushHistory, putGame, setMatch, snapshot, stepShown,
} from '../src/ui/play/session';

const KEY = 'cube6-save';
const store = new Map<string, string>();
const raw = (): SaveData => JSON.parse(store.get(KEY) ?? 'null') as SaveData;
const last = <T>(list: T[] = []): T | undefined => list[list.length - 1];

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
  setMatch({ mode: 'local', undos: 0 });
  putGame({ gameState: { ...initialGameState(), current: 'O' } });
});
afterEach(() => { vi.unstubAllGlobals(); });

/** The first turn from here that does not end the game. */
function quietTurn(s: GameState): { step1: Step1Action; cube: CubeMove } {
  const step1s: Step1Action[] = legalPlacements(s).map(index => ({ kind: 'place', index }) as Step1Action);
  if (!step1s.length) for (const m of legalMoves(s)) step1s.push({ kind: 'move', from: m.from, to: m.to });
  for (const step1 of step1s) {
    for (const cube of allCubeMoves()) if (applyFullTurn(s, step1, cube).status === 'playing') return { step1, cube };
  }
  throw new Error('every turn ends the game');
}

/** A step from the click on: it is played and saved, then its animation runs. */
function start(step: Step1Action | CubeMove): void {
  pushHistory();
  if (step.kind === 'place' || step.kind === 'move') playStep1(step);
  else playCubeMove(step);
  persist();
}

/** The animation is over: the screen is drawn again and the game saved. */
function shown(): void {
  stepShown();
  persist();
}

function step1(a: Step1Action): void {
  start(a);
  shown();
}

function play(turns: number): void {
  for (let i = 0; i < turns; i++) {
    const turn = quietTurn(gs);
    step1(turn.step1);
    start(turn.cube);
    shown();
  }
}

describe('the saved game', () => {
  it('keeps only the last few positions to go back to, however long the game', () => {
    play(30);
    expect(raw().log).toHaveLength(30);
    expect(raw().history.length).toBeLessThanOrEqual(4);
    expect(history.length).toBeLessThanOrEqual(4);
    expect((store.get(KEY) ?? '').length).toBeLessThan(40_000);
  });

  it('in step ②, the last of them is the position before step ①, which 取消 goes back to', () => {
    play(30);
    const before = snapshot();
    step1(quietTurn(gs).step1);
    const save = readSave();
    expect(save?.phase).toBe('step2');
    expect(last(save?.history)).toEqual(before);
    expect(last(save?.history)?.gameState).toMatchObject({ ply: save?.gameState.ply, current: save?.gameState.current });
  });

  it('a save with many positions, from an earlier version, opens and becomes short', () => {
    play(3);
    const long = { ...raw(), history: Array.from({ length: 80 }, () => last(raw().history)) };
    store.set(KEY, JSON.stringify(long));
    const save = readSave();
    expect(save?.gameState).toEqual(gs);
    if (save) putGame(save);
    step1(quietTurn(gs).step1);
    expect(raw().history.length).toBeLessThanOrEqual(4);
    expect(last(raw().history)?.phase).toBe('step1');
  });
});

describe('the page closed while a step is being shown', () => {
  /** The page is opened again: only what was saved is left. Closing it saves once more. */
  const reopen = (): SaveData => {
    persist();
    const save = readSave();
    if (!save) throw new Error('nothing was saved');
    return save;
  };

  it('step ① is saved as made, and 取消 still goes back to the position before it', () => {
    play(2);
    const before = snapshot(), turn = quietTurn(gs);
    start(turn.step1);
    const closed = reopen();
    expect(closed).toMatchObject({ phase: 'step2', selectedFrom: null, lastMoved: (turn.step1 as { index: number }).index });
    expect(closed.log).toHaveLength(3);
    expect(last(closed.log)).toMatchObject({ ply: 3, step1: turn.step1, cube: null });
    expect(last(closed.history)).toEqual(before);
    // the same as if it had been shown to the end
    shown();
    expect({ ...reopen(), elapsed: 0 }).toEqual({ ...closed, elapsed: 0 });
  });

  it('a cube move is saved as made: it is the next player’s turn', () => {
    play(2);
    const before = gs, turn = quietTurn(gs);
    step1(turn.step1);
    start(turn.cube);
    const closed = reopen();
    expect(closed.gameState).toEqual(applyFullTurn(before, turn.step1, turn.cube));
    expect(closed.phase).toBe('step1');
    expect(closed.log).toHaveLength(3);
    expect(last(closed.log)).toMatchObject({ ply: 3, cube: turn.cube });
    shown();
    expect({ ...reopen(), elapsed: 0 }).toEqual({ ...closed, elapsed: 0 });
  });

  it('moving a piece is saved in the same way', () => {
    play(12);
    const turn = quietTurn(gs), move = turn.step1 as { kind: 'move'; from: number; to: number };
    expect(move.kind).toBe('move');
    const mover = gs.current;
    start(move);
    const closed = reopen();
    expect(closed.gameState.board[move.from]).toBeNull();
    expect(closed.gameState.board[move.to]).toBe(mover);
    expect(closed).toMatchObject({ phase: 'step2', lastMoved: move.to });
    expect(closed.log).toHaveLength(13);
  });

  it('the move that decides the game is saved with its result, which stays until it has been shown', () => {
    // 〇 completes the middle column, which no cube move breaks once the layer on top has turned: 詰み
    const board: Mark[] = Array<Mark>(27).fill(null);
    for (const [x, y, z] of [[1, 0, 1], [1, 1, 1]]) board[toIndex(x, y, z)] = 'O';
    for (const [x, y, z] of [[0, 0, 0], [2, 2, 0]]) board[toIndex(x, y, z)] = 'X';
    putGame({ gameState: { ...initialGameState(), board, current: 'O', hand: { O: 4, X: 4 }, ply: 4 } });
    step1({ kind: 'place', index: toIndex(1, 2, 1) });
    start({ kind: 'rotate', axis: 'Y', layer: 2, dir: 'CW' });
    expect(gs.status).toBe('playing'); // it is still being shown
    const closed = reopen();
    expect(closed.gameState).toMatchObject({ status: 'win:O', winReason: 'mate', ply: 5, current: 'X' });
    expect(last(closed.log)).toMatchObject({ cube: { kind: 'rotate', axis: 'Y' }, result: 'win:O' });
    shown();
    expect(gs.status).toBe('win:O');
    expect(readSave()).toEqual(closed);
  });
});
