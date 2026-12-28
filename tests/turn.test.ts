// Choosing the cube move on the cube pad (src/ui/play/turn.ts). The pad itself draws what these functions leave behind.
import { beforeEach, describe, expect, it } from 'vitest';
import { applyStep1Place, initialGameState } from '../src/core/game';
import type { CubeMove } from '../src/core/types';
import { chooseAxis, chooseMove, choosePadMode, chooseSlice } from '../src/ui/play/turn';
import {
  padMode, padOpenAxis, padSelectedSlice, putGame, resetChoice, selectedMove, setMatch, setPadMode,
} from '../src/ui/play/session';

const rot = (axis: 'X' | 'Y' | 'Z', layer: 0 | 1 | 2, dir: 'CW' | 'CCW'): CubeMove => ({ kind: 'rotate', axis, layer, dir });
const slide: CubeMove = { kind: 'slide', axis: 'Y', dir: 'forward' };
/** The move that is chosen, and the layer that is lit. */
const chosen = (): unknown[] => [selectedMove, padSelectedSlice];

beforeEach(() => {
  setMatch({ mode: 'local', undos: 0 });
  putGame({ gameState: applyStep1Place(initialGameState(), 0), phase: 'step2' });
  resetChoice();
  setPadMode('rotate');
});

describe('a layer pressed on the cube pad', () => {
  it('is lit; no move is chosen by it', () => {
    chooseSlice({ axis: 'Y', layer: 2 });
    expect(chosen()).toEqual([null, { axis: 'Y', layer: 2 }]);
    chooseSlice({ axis: 'Y', layer: 0 });
    expect(chosen()).toEqual([null, { axis: 'Y', layer: 0 }]);
    chooseSlice(null);
    expect(chosen()).toEqual([null, null]);
  });

  it('takes over the turn chosen for another layer of its axis, in the same direction', () => {
    for (const axis of ['X', 'Y', 'Z'] as const) for (const dir of ['CW', 'CCW'] as const) {
      chooseMove(rot(axis, 2, dir));
      for (const layer of [0, 1, 2] as const) {
        chooseSlice({ axis, layer });
        expect(chosen()).toEqual([rot(axis, layer, dir), { axis, layer }]);
      }
    }
  });

  it('leaves a turn on another axis and a 繰越 as they are chosen', () => {
    chooseMove(rot('Y', 2, 'CCW'));
    chooseAxis('X');
    expect(chosen()).toEqual([rot('Y', 2, 'CCW'), null]);
    chooseSlice({ axis: 'X', layer: 1 });
    expect(chosen()).toEqual([rot('Y', 2, 'CCW'), { axis: 'X', layer: 1 }]);
    chooseAxis('Y'); // back on its own axis, the layer of the chosen turn is lit
    expect(chosen()).toEqual([rot('Y', 2, 'CCW'), { axis: 'Y', layer: 2 }]);

    chooseSlice(null);
    chooseMove(slide);
    choosePadMode('rotate');
    chooseSlice({ axis: 'Y', layer: 0 });
    expect(chosen()).toEqual([slide, { axis: 'Y', layer: 0 }]);
    expect([padMode, padOpenAxis]).toEqual(['rotate', 'Y']);
  });
});
