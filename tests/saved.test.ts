// The game on screen and its save on this device (src/ui/play/saved.ts), as the steps of a turn go by.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allCubeMoves, applyFullTurn, applyStep1Move, applyStep1Place, initialGameState, legalMoves, legalPlacements } from '../src/core/game';
import type { SaveData } from '../src/core/save';
import type { CubeMove, GameState, Step1Action } from '../src/core/types';
import { persist, readSave } from '../src/ui/play/saved';
import {
  addToLog, gs, history, logStep1, pushHistory, putGame, setMatch, snapshot, toNextTurn, toStep2,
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

/** Step ①, as on the screen once its animation is over. */
function step1(a: Step1Action): void {
  pushHistory();
  const next = a.kind === 'place' ? applyStep1Place(gs, a.index) : applyStep1Move(gs, a.from, a.to);
  logStep1(a);
  toStep2(next, a.kind === 'place' ? a.index : a.to);
  persist();
}

/** The cube move of a turn that does not end the game. */
function cubeMove(before: GameState, a: Step1Action, move: CubeMove): void {
  pushHistory();
  addToLog({ cube: move });
  toNextTurn(applyFullTurn(before, a, move), move);
  persist();
}

function play(turns: number): void {
  for (let i = 0; i < turns; i++) {
    const before = gs, turn = quietTurn(gs);
    step1(turn.step1);
    cubeMove(before, turn.step1, turn.cube);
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
