import { describe, it, expect } from 'vitest';
import { describeMove, shortMove, cellName, describeStep1, layerHint } from '../src/core/notation';
import { toIndex } from '../src/core/board';

describe('notation', () => {
  it('cellName prints 1-based (x,y,z)', () => {
    expect(cellName(toIndex(1, 0, 2))).toBe('(2,1,3)');
  });

  it('shortMove is compact (1-based layers)', () => {
    expect(shortMove({ kind: 'rotate', axis: 'X', layer: 1, dir: 'CCW' })).toBe('X2↺');
    expect(shortMove({ kind: 'rotate', axis: 'Z', layer: 0, dir: 'CW' })).toBe('Z1↻');
    expect(shortMove({ kind: 'slide', axis: 'Y', dir: 'forward' })).toBe('Y−');
    expect(shortMove({ kind: 'slide', axis: 'Y', dir: 'backward' })).toBe('Y+');
  });

  it('describeMove mentions axis, 1-based layer and direction', () => {
    const d = describeMove({ kind: 'rotate', axis: 'Y', layer: 2, dir: 'CW' });
    expect(d).toContain('Y軸');
    expect(d).toContain('層3');
    expect(d).toContain('上層');
    expect(d).toContain('右回り');
    expect(describeMove({ kind: 'slide', axis: 'Z', dir: 'backward' })).toContain('＋方向');
  });

  it('describeStep1', () => {
    expect(describeStep1({ kind: 'place', index: 0 })).toBe('配置 (1,1,1)');
    expect(describeStep1({ kind: 'move', from: 0, to: 26 })).toBe('移動 (1,1,1)→(3,3,3)');
  });

  it('layerHint', () => {
    expect(layerHint('Y', 0)).toBe('下層');
    expect(layerHint('Y', 0, 'en')).toBe('bottom');
  });

  it('describes moves in English', () => {
    expect(describeMove({ kind: 'rotate', axis: 'Y', layer: 2, dir: 'CW' }, 'en')).toBe('Rotate Y layer 3 (top) ↻ clockwise');
    expect(describeMove({ kind: 'rotate', axis: 'X', layer: 0, dir: 'CCW' }, 'en')).toBe('Rotate X layer 1 (x=1 side) ↺ counterclockwise');
    expect(describeMove({ kind: 'slide', axis: 'Z', dir: 'backward' }, 'en')).toBe('Slide along Z, one cell in the + direction');
    expect(describeStep1({ kind: 'place', index: 0 }, 'en')).toBe('Place (1,1,1)');
    expect(describeStep1({ kind: 'move', from: 0, to: 26 }, 'en')).toBe('Move (1,1,1)→(3,3,3)');
  });
});
