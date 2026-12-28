// The cube pad on phones: a touch beside the cube means the layer nearest to it.
import { describe, expect, it } from 'vitest';
import { nearestLayer } from '../src/ui/cubePad';
import type { CameraBasis } from '../src/ui/scene3d';
import type { Axis, Layer } from '../src/core/types';

const SC = 40, GAP = 0.34;

/** The camera around the board: theta to the side, phi down from straight above. */
function camera(theta: number, phi: number): CameraBasis {
  const [st, ct, sp, cp] = [Math.sin(theta), Math.cos(theta), Math.sin(phi), Math.cos(phi)];
  return { rx: ct, ry: 0, rz: -st, ux: -cp * st, uy: sp, uz: -cp * ct, fx: sp * st, fy: cp, fz: sp * ct };
}
/** Where a point on the axis (in cells from the middle of the cube) is in the picture. */
const at = (axis: Axis, b: CameraBasis, d: number): [number, number] =>
  axis === 'X' ? [b.rx * d * SC, -b.ux * d * SC] : axis === 'Y' ? [b.ry * d * SC, -b.uy * d * SC] : [b.rz * d * SC, -b.uz * d * SC];
/** The middle of a layer as the pad draws it: three layers of the same thickness, with gaps between them. */
const middle = (l: Layer): number => {
  const step = (2 + GAP * 2) / 3;
  return -1 - GAP + l * step + (step - GAP) / 2;
};

const LAYERS: readonly Layer[] = [0, 1, 2];
const AXES: readonly Axis[] = ['X', 'Y', 'Z'];
const iso = camera(Math.PI / 4, 1);

describe('the layer nearest to a touch', () => {
  it('is the layer that is touched', () => {
    for (const b of [iso, camera(-2.2, 1.2), camera(2.6, 0.7), camera(0.9, 2.3)]) {
      for (const axis of AXES) for (const l of LAYERS) expect(nearestLayer(axis, b, ...at(axis, b, middle(l)), SC, GAP)).toBe(l);
    }
  });

  it('is the one at the same height beside the cube, too', () => {
    for (const l of LAYERS) {
      const [x, y] = at('Y', iso, middle(l));
      for (const beside of [-90, -50, 50, 90]) expect(nearestLayer('Y', iso, x + beside, y, SC, GAP)).toBe(l);
    }
  });

  it('is the end layer above and below the cube', () => {
    expect(nearestLayer('Y', iso, 0, -200, SC, GAP)).toBe(2);
    expect(nearestLayer('Y', iso, 0, 200, SC, GAP)).toBe(0);
  });

  it('is the one in front when the layers lie behind one another', () => {
    for (const [x, y] of [[0, 0], [30, -40], [-25, 60]]) {
      expect(nearestLayer('Y', camera(0.4, 0.02), x, y, SC, GAP)).toBe(2); // from above
      expect(nearestLayer('Y', camera(0.4, 3.12), x, y, SC, GAP)).toBe(0); // from below
      expect(nearestLayer('Z', camera(0, Math.PI / 2), x, y, SC, GAP)).toBe(2);
    }
  });
});
