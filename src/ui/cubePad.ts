/**
 * Unified Step ② Cube Operation Pad:
 * - Rotate (`回転`): Left-side connected folder tabs (`Y / X / Z`) + live 60fps camera-linked
 *   3-slice cube (protruding selected layer + direct drag-to-rotate) + full-width bottom 2 turn buttons.
 * - Slide  (`繰越`): Right-side connected folder tabs (`Y / X / Z`) + live 60fps camera-linked
 *   3-slice cube (hybrid end-slice tap + leapfrog & through-center arrow preview) + bottom 2 buttons.
 * Bottom operation buttons share consistent placement and axis-tinted colour semantics across both modes.
 * On phones (`compact`) the layers are also keys beside the cube; where the parts go is in styles/phone-play.css.
 */
import type { Axis, CubeMove, GameState, Layer, Mark, Player } from '../core/types';
import { fromIndex } from '../core/board';
import { AXIS_INDEX, movesEqual } from '../core/cube';
import { layerHint } from '../core/notation';
import type { CameraBasis, LayerPick, Scene3D } from './scene3d';
import { getLang, t } from './i18n';

type RotateMove = Extract<CubeMove, { kind: 'rotate' }>;
type SlideMove = Extract<CubeMove, { kind: 'slide' }>;

const TAB_AXES: readonly Axis[] = ['Y', 'X', 'Z'];

/**
 * Choosing a layer with the keyboard is off for now: it will be designed together with the other keys.
 * The frame is in place: with this on, Tab reaches the layers of the cube, and what Enter / Space do on
 * one goes where "keyboard layers" is marked below.
 */
const KEYBOARD_LAYERS: boolean = false;
const LAYER_TAB_INDEX = KEYBOARD_LAYERS ? 0 : -1;

export function describeCubeMove(move: CubeMove): string {
  const C = t().controls;
  if (move.kind === 'rotate') {
    return C.moveRotateDesc(`${move.axis}${move.layer + 1}`, move.dir === 'CCW');
  }
  const endCode = move.dir === 'forward' ? `${move.axis}1` : `${move.axis}3`;
  const dirCode = move.dir === 'forward' ? `−${move.axis}` : `+${move.axis}`;
  return C.moveSlideDesc(endCode, dirCode);
}

// ═══════════════════════════════ Live 3D Camera-Linked SVG Engine ════════════

function project3D(
  x: number, y: number, z: number,
  b: CameraBasis, cx: number, cy: number, sc: number,
): [number, number] {
  return [
    cx + (x * b.rx + y * b.ry + z * b.rz) * sc,
    cy - (x * b.ux + y * b.uy + z * b.uz) * sc,
  ];
}

function depth3D(x: number, y: number, z: number, b: CameraBasis): number {
  return x * b.fx + y * b.fy + z * b.fz;
}

function rotPtAxis(x: number, y: number, z: number, axis: Axis, angle: number): [number, number, number] {
  const c = Math.cos(angle), s = Math.sin(angle);
  if (axis === 'X') return [x, y * c - z * s, y * s + z * c];
  if (axis === 'Y') return [x * c + z * s, y, -x * s + z * c];
  return [x * c - y * s, x * s + y * c, z];
}

interface BoxFaceSpec {
  n: [number, number, number];
  pts: (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => [number, number, number][];
  axis: Axis;
}

const BOX_FACES: readonly BoxFaceSpec[] = [
  { n: [1, 0, 0], axis: 'X', pts: (_x0, x1, y0, y1, z0, z1) => [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]] },
  { n: [-1, 0, 0], axis: 'X', pts: (x0, _x1, y0, y1, z0, z1) => [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]] },
  { n: [0, 1, 0], axis: 'Y', pts: (x0, x1, _y0, y1, z0, z1) => [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]] },
  { n: [0, -1, 0], axis: 'Y', pts: (x0, x1, y0, _y1, z0, z1) => [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]] },
  { n: [0, 0, 1], axis: 'Z', pts: (x0, x1, y0, y1, _z0, z1) => [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] },
  { n: [0, 0, -1], axis: 'Z', pts: (x0, x1, y0, y1, z0, _z1) => [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]] },
];

function shadeClassOf(n: [number, number, number], b: CameraBasis): 'f-top' | 'f-left' | 'f-right' {
  const nUp = n[0] * b.ux + n[1] * b.uy + n[2] * b.uz;
  const nRt = n[0] * b.rx + n[1] * b.ry + n[2] * b.rz;
  const lum = nUp * 0.68 - nRt * 0.34;
  if (lum > 0.22) return 'f-top';
  if (lum > -0.22) return 'f-left';
  return 'f-right';
}

/** How the pad draws its cube. On phones it has less room, so it fills its picture, with the layers further apart. */
interface PadCube { w: number; h: number; gap: number; expand: number; fill: number }
const PAD_CUBE: Readonly<Record<'rotate' | 'slide', { wide: PadCube; compact: PadCube }>> = {
  rotate: { wide: { w: 192, h: 154, gap: 0.26, expand: 0.22, fill: 1 }, compact: { w: 138, h: 150, gap: 0.34, expand: 0.2, fill: 1.26 } },
  slide: { wide: { w: 192, h: 154, gap: 0.27, expand: 0.19, fill: 1 }, compact: { w: 138, h: 150, gap: 0.3, expand: 0.17, fill: 1.09 } },
};
/** The middle of the cube in its picture, and the length of one cell, both in the picture's units. */
const cubePlace = (w: number, h: number, fill: number): { cx: number; cy: number; sc: number } =>
  ({ cx: w / 2, cy: h * 0.51, sc: Math.min(w, h) * 0.212 * fill });

/**
 * The layer nearest to a point of the picture (x, y: from the middle of the cube, y down), also beside the cube.
 * Seen along the axis the layers lie behind one another; then it is the one in front.
 */
export function nearestLayer(axis: Axis, b: CameraBasis, x: number, y: number, sc: number, gap: number): Layer {
  const ax = axis === 'X' ? b.rx : axis === 'Y' ? b.ry : b.rz;
  const ay = -(axis === 'X' ? b.ux : axis === 'Y' ? b.uy : b.uz);
  const long = ax * ax + ay * ay;
  if (long < 0.04) return (axis === 'X' ? b.fx : axis === 'Y' ? b.fy : b.fz) >= 0 ? 2 : 0;
  const step = (2 + gap * 2) / 3;
  const first = -1 - gap + (step - gap) / 2; // the middle of layer 1, in cells from the middle of the cube
  return Math.max(0, Math.min(2, Math.round(((x * ax + y * ay) / (long * sc) - first) / step))) as Layer;
}

interface LiveCubeOpts {
  axis: Axis;
  basis: CameraBasis;
  board: Mark[];
  selectedSlice: LayerPick | null;
  selectedMove: CubeMove | null;
  w?: number;
  h?: number;
  gap?: number;
  expand?: number;
  showGrid3x3?: boolean;
  showSubtlePieces?: boolean;
  axisThumb?: boolean;
  twistLayer?: Layer | null;
  twistAngle?: number;
  leapDir?: 'forward' | 'backward' | null;
  endPickupMode?: boolean;
  svgClass?: string;
  fill?: number;
}

function buildLiveCubeSvg(opts: LiveCubeOpts): string {
  const {
    axis, basis, board, selectedSlice, selectedMove,
    w = 192, h = 156, gap = 0.26, expand = 0.21,
    showGrid3x3 = true, showSubtlePieces = true, axisThumb = false,
    twistLayer = null, twistAngle = 0,
    leapDir = null, endPickupMode = false, svgClass = 'cp-live-svg', fill = 1,
  } = opts;
  const place = cubePlace(w, h, fill);
  const cx = place.cx, cy = leapDir ? h * 0.54 : place.cy;
  const sc = axisThumb || leapDir ? Math.min(w, h) * (axisThumb ? 0.275 : 0.198) * fill : place.sc;

  const proj = (x: number, y: number, z: number): [number, number] => project3D(x, y, z, basis, cx, cy, sc);
  const seg = (a: [number, number, number], b: [number, number, number]): string => {
    const [x1, y1] = proj(...a);
    const [x2, y2] = proj(...b);
    return `M${x1.toFixed(1)},${y1.toFixed(1)}L${x2.toFixed(1)},${y2.toFixed(1)}`;
  };

  const piecesByLayer = new Map<Layer, { wx: number; wy: number; wz: number; mark: Player }[]>();
  if (showSubtlePieces && !axisThumb) {
    for (let i = 0; i < 27; i++) {
      const m = board[i];
      if (!m) continue;
      const [x, y, z] = fromIndex(i);
      const lv = [x, y, z][AXIS_INDEX[axis]] as Layer;
      const arr = piecesByLayer.get(lv) ?? [];
      arr.push({ wx: x - 1, wy: y - 1, wz: z - 1, mark: m });
      piecesByLayer.set(lv, arr);
    }
  }

  const axDepth = axis === 'X' ? basis.fx : axis === 'Y' ? basis.fy : basis.fz;
  const layersBackToFront: Layer[] = axDepth >= 0 ? [0, 1, 2] : [2, 1, 0];

  const hasAnySelOnAx = !axisThumb && !!selectedSlice && selectedSlice.axis === axis;
  const leapExitLayer: Layer | null = leapDir ? (leapDir === 'forward' ? 0 : 2) : null;
  const step = (2 + gap * 2) / 3;
  const thick = step - gap;
  const C = t().controls;

  let out = '';
  let overlay = '';

  for (const layer of layersBackToFront) {
    const tierIdx = axis === 'Y' ? (2 - layer) : layer;
    const isEnd = layer === 0 || layer === 2;
    const endMove: SlideMove | null = endPickupMode && isEnd
      ? { kind: 'slide', axis, dir: layer === 0 ? 'forward' : 'backward' }
      : null;
    const endSel = !!endMove && !!selectedMove && movesEqual(selectedMove, endMove);

    const on = !axisThumb && (
      endSel
      || (!!selectedSlice && selectedSlice.axis === axis && selectedSlice.layer === layer)
      || (leapExitLayer !== null && layer === leapExitLayer)
    );
    const dim = (hasAnySelOnAx || leapExitLayer !== null || (endPickupMode && selectedMove?.kind === 'slide' && selectedMove.axis === axis)) && !on;

    let x0 = -1, x1 = 1, y0 = -1, y1 = 1, z0 = -1, z1 = 1;
    const lo = -1 - gap + layer * step;
    const hi = lo + thick;
    if (axis === 'X') { x0 = lo; x1 = hi; }
    else if (axis === 'Y') { y0 = lo; y1 = hi; }
    else { z0 = lo; z1 = hi; }

    const ex = on && !axisThumb ? (leapDir ? expand * 0.72 : expand) : 0;
    const thB = on && !axisThumb ? 0.04 : 0;
    if (ex > 0) {
      if (axis === 'X') { y0 -= ex; y1 += ex; z0 -= ex; z1 += ex; x0 -= thB; x1 += thB; }
      else if (axis === 'Y') { x0 -= ex; x1 += ex; z0 -= ex; z1 += ex; y0 -= thB; y1 += thB; }
      else { x0 -= ex; x1 += ex; y0 -= ex; y1 += ex; z0 -= thB; z1 += thB; }
    }

    let dx = 0, dy = 0, dz = 0;
    const activeDir = leapDir ?? (endSel && endMove ? endMove.dir : null);
    if (activeDir) {
      const sign = activeDir === 'backward' ? 1 : -1;
      const isLeaving = layer === (activeDir === 'forward' ? 0 : 2);
      if (isLeaving) {
        if (axis === 'Y') { dx += 0.48; dz -= 0.48; }
        else { dy += 0.58; }
      } else {
        const gOff = sign * 0.14;
        if (axis === 'X') dx += gOff;
        else if (axis === 'Y') dy += gOff;
        else dz += gOff;
      }
    }

    const angle = twistLayer === layer ? twistAngle : 0;
    const xform = (p: [number, number, number]): [number, number, number] => {
      const r = angle !== 0 ? rotPtAxis(p[0], p[1], p[2], axis, angle) : p;
      return [r[0] + dx, r[1] + dy, r[2] + dz];
    };

    let facesSvg = '';
    for (const f of BOX_FACES) {
      const rn = angle !== 0 ? rotPtAxis(f.n[0], f.n[1], f.n[2], axis, angle) : f.n;
      const facing = rn[0] * basis.fx + rn[1] * basis.fy + rn[2] * basis.fz;
      if (facing <= 0.005) continue;
      const pts = f.pts(x0, x1, y0, y1, z0, z1).map(xform);
      const polyStr = pts.map(p => {
        const [px, py] = proj(...p);
        return `${px.toFixed(1)},${py.toFixed(1)}`;
      }).join(' ');
      facesSvg += `<polygon points="${polyStr}" class="${shadeClassOf(rn, basis)}"/>`;

      if (showGrid3x3 && !axisThumb && f.axis === axis) {
        const gPaths: string[] = [];
        for (const k of [1 / 3, 2 / 3]) {
          const lerp3 = (a: [number, number, number], bPt: [number, number, number]): [number, number, number] => [
            a[0] + (bPt[0] - a[0]) * k,
            a[1] + (bPt[1] - a[1]) * k,
            a[2] + (bPt[2] - a[2]) * k,
          ];
          gPaths.push(seg(lerp3(pts[0], pts[1]), lerp3(pts[3], pts[2])));
          gPaths.push(seg(lerp3(pts[0], pts[3]), lerp3(pts[1], pts[2])));
        }
        facesSvg += `<path d="${gPaths.join('')}" class="cp-grid"/>`;
      }
    }

    let piecesSvg = '';
    if (showSubtlePieces && !axisThumb) {
      const list = (piecesByLayer.get(layer) ?? []).slice().sort((a, b) =>
        depth3D(a.wx, a.wy, a.wz, basis) - depth3D(b.wx, b.wy, b.wz, basis),
      );
      const rM = Math.max(2.3, sc * 0.115);
      for (const ob of list) {
        const px = axis === 'X' ? (x0 + x1) * 0.5 : x0 + (x1 - x0) * ((ob.wx + 1.5) / 3);
        const py = axis === 'Y' ? (y0 + y1) * 0.5 : y0 + (y1 - y0) * ((ob.wy + 1.5) / 3);
        const pz = axis === 'Z' ? (z0 + z1) * 0.5 : z0 + (z1 - z0) * ((ob.wz + 1.5) / 3);
        const [sx, sy] = proj(...xform([px, py, pz]));
        if (ob.mark === 'O') {
          piecesSvg += `<circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="${rM.toFixed(1)}" class="cp-pmark o"/>`;
        } else {
          const d = rM * 0.78;
          piecesSvg += `<path d="M${(sx - d).toFixed(1)},${(sy - d).toFixed(1)}L${(sx + d).toFixed(1)},${(sy + d).toFixed(1)}M${(sx + d).toFixed(1)},${(sy - d).toFixed(1)}L${(sx - d).toFixed(1)},${(sy + d).toFixed(1)}" class="cp-pmark x"/>`;
        }
      }
    }

    if (axisThumb) {
      out += `<g class="cp-thumb-slice tier-${tierIdx}">${facesSvg}</g>`;
    } else if (endPickupMode) {
      if (isEnd && endMove) {
        const dirAttr = `${axis}:${endMove.dir}`;
        out += `<g class="cp-slice cp-end-slice tier-${tierIdx}${on ? ' on' : ''}${dim ? ' dim' : ''}" data-end-slide="${dirAttr}" role="button" tabindex="${LAYER_TAB_INDEX}">
          <title>${C.endToBackTip(`${axis}${layer + 1}`)}</title>
          ${facesSvg}${piecesSvg}
        </g>`;
      } else {
        out += `<g class="cp-slice cp-mid-locked tier-${tierIdx}${dim ? ' dim' : ''}">${facesSvg}${piecesSvg}</g>`;
      }
    } else {
      out += `<g class="cp-slice tier-${tierIdx}${on ? ' on' : ''}${dim ? ' dim' : ''}" data-slice="${axis}:${layer}" role="button" tabindex="${LAYER_TAB_INDEX}">
        <title>${axis}${layer + 1}</title>
        ${facesSvg}${piecesSvg}
      </g>`;
    }

    if (!axisThumb && activeDir && layer === (activeDir === 'forward' ? 0 : 2)) {
      const sign = activeDir === 'backward' ? 1 : -1;
      const mkPt = (along: number, lift: number): [number, number] => {
        let px = 0, py = 0, pz = 0;
        if (axis === 'X') { px = along * sign; py = lift; }
        else if (axis === 'Z') { pz = along * sign; py = lift; }
        else { py = along * sign; px = lift * 0.72; pz = -lift * 0.72; }
        return proj(px, py, pz);
      };
      const [p0x, p0y] = mkPt(1.05, 0.96);
      const [pmx, pmy] = mkPt(0.0, 2.02);
      const [p1x, p1y] = mkPt(-1.08, 0.76);
      const ang = Math.atan2(p1y - pmy, p1x - pmx);
      const ah = 6.4;
      const hx1 = p1x - Math.cos(ang - 0.55) * ah, hy1 = p1y - Math.sin(ang - 0.55) * ah;
      const hx2 = p1x - Math.cos(ang + 0.55) * ah, hy2 = p1y - Math.sin(ang + 0.55) * ah;
      overlay += `
        <g class="cp-leap-arc" aria-hidden="true">
          <path d="M${p0x.toFixed(1)},${p0y.toFixed(1)} Q${pmx.toFixed(1)},${pmy.toFixed(1)} ${p1x.toFixed(1)},${p1y.toFixed(1)}" class="la-line"/>
          <path d="M${hx1.toFixed(1)},${hy1.toFixed(1)} L${p1x.toFixed(1)},${p1y.toFixed(1)} L${hx2.toFixed(1)},${hy2.toFixed(1)}" class="la-head"/>
        </g>`;
    }
  }

  // Subtle translucent through-center shift arrow matching the 3D battle screen (scene3d.ts)
  if (!axisThumb && endPickupMode) {
    const activeSlideDir: 'forward' | 'backward' | null =
      leapDir ?? (selectedMove?.kind === 'slide' && selectedMove.axis === axis ? selectedMove.dir : null);
    if (activeSlideDir) {
      const sign = activeSlideDir === 'backward' ? 1 : -1;
      const pt = (along: number): [number, number] =>
        proj(axis === 'X' ? along : 0, axis === 'Y' ? along : 0, axis === 'Z' ? along : 0);
      const [sx, sy] = pt(-0.92 * sign);
      const [nx, ny] = pt(0.56 * sign);
      const [tx, ty] = pt(0.98 * sign);
      const vx = tx - sx, vy = ty - sy;
      const len = Math.hypot(vx, vy);
      if (len > 8) {
        const ux = vx / len, uy = vy / len;
        const hw = 4.6;
        const b1x = nx - uy * hw, b1y = ny + ux * hw;
        const b2x = nx + uy * hw, b2y = ny - ux * hw;
        overlay = `
          <g class="cp-shift-through" aria-hidden="true">
            <line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" class="st-shaft"/>
            <polygon points="${tx.toFixed(1)},${ty.toFixed(1)} ${b1x.toFixed(1)},${b1y.toFixed(1)} ${b2x.toFixed(1)},${b2y.toFixed(1)}" class="st-head"/>
          </g>` + overlay;
      }
    }
  }

  return `<svg class="${svgClass}" viewBox="0 0 ${w} ${h}" aria-label="${C.axis(axis)}">${out}${overlay}</svg>`;
}

/** Live camera-linked 3D slab + bold 90° wrap-around arrow matching Three.js right-hand rule. */
function buildLiveRotTurnSvg(axis: Axis, dir: 'CCW' | 'CW', basis: CameraBasis): string {
  const w = 64, h = 36;
  const cx = w / 2, cy = h / 2;
  const sc = Math.min(w, h) * 0.34;
  const proj = (x: number, y: number, z: number): [number, number] => project3D(x, y, z, basis, cx, cy, sc);

  const th = 0.24;
  const x0 = axis === 'X' ? -th : -0.82, x1 = axis === 'X' ? th : 0.82;
  const y0 = axis === 'Y' ? -th : -0.82, y1 = axis === 'Y' ? th : 0.82;
  const z0 = axis === 'Z' ? -th : -0.82, z1 = axis === 'Z' ? th : 0.82;

  let slabSvg = '';
  for (const f of BOX_FACES) {
    const facing = f.n[0] * basis.fx + f.n[1] * basis.fy + f.n[2] * basis.fz;
    if (facing <= 0.005) continue;
    const pts = f.pts(x0, x1, y0, y1, z0, z1).map(p => {
      const [px, py] = proj(...p);
      return `${px.toFixed(1)},${py.toFixed(1)}`;
    }).join(' ');
    const cls = shadeClassOf(f.n, basis);
    slabSvg += `<polygon points="${pts}" class="${cls === 'f-top' ? 'rt-slab-top' : cls === 'f-left' ? 'rt-slab-left' : 'rt-slab-right'}"/>`;
  }

  const planePt = (theta: number, r = 1.24): [number, number, number] => {
    const c = Math.cos(theta) * r, s = Math.sin(theta) * r;
    if (axis === 'X') return [0, c, s];
    if (axis === 'Y') return [s, 0, c];
    return [c, s, 0];
  };

  let frontTheta = 0, bestD = -Infinity;
  for (let i = 0; i < 24; i++) {
    const thA = (i / 24) * Math.PI * 2;
    const p = planePt(thA, 1);
    const d = depth3D(p[0], p[1], p[2], basis);
    if (d > bestD) { bestD = d; frontTheta = thA; }
  }

  const sgn = dir === 'CCW' ? 1 : -1;
  const arcHalf = 1.24;
  const steps = 14;
  const frontPts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const k = -arcHalf + (2 * arcHalf * i) / steps;
    const p = planePt(frontTheta + sgn * k, 1.32);
    frontPts.push(proj(p[0], p[1], p[2]));
  }
  const backPts: [number, number][] = [];
  for (let i = 0; i <= 8; i++) {
    const k = Math.PI - 0.85 + (1.7 * i) / 8;
    const p = planePt(frontTheta + sgn * k, 1.24);
    backPts.push(proj(p[0], p[1], p[2]));
  }

  const pathOf = (arr: [number, number][]): string =>
    arr.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

  const tip = frontPts[frontPts.length - 1];
  const prev = frontPts[frontPts.length - 2];
  const ang = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]);
  const ah = 6.5;
  const h1x = tip[0] - Math.cos(ang - 0.58) * ah, h1y = tip[1] - Math.sin(ang - 0.58) * ah;
  const h2x = tip[0] - Math.cos(ang + 0.58) * ah, h2y = tip[1] - Math.sin(ang + 0.58) * ah;

  return `<svg class="cp-turn-svg" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <path d="${pathOf(backPts)}" class="rt-arc-back"/>
    ${slabSvg}
    <path d="${pathOf(frontPts)}" class="rt-arc"/>
    <path d="M${h1x.toFixed(1)},${h1y.toFixed(1)} L${tip[0].toFixed(1)},${tip[1].toFixed(1)} L${h2x.toFixed(1)},${h2y.toFixed(1)}" class="rt-head"/>
  </svg>`;
}

/** Camera-linked 2D vector arrow showing the exact screen direction of a Slide move. */
function slideDirArrowSvg(axis: Axis, dir: 'forward' | 'backward', b: CameraBasis): string {
  const sign = dir === 'backward' ? 1 : -1;
  const sdx = sign * (axis === 'X' ? b.rx : axis === 'Y' ? b.ry : b.rz);
  const sdy = -sign * (axis === 'X' ? b.ux : axis === 'Y' ? b.uy : b.uz);
  const deg = Math.hypot(sdx, sdy) > 0.08
    ? (Math.atan2(sdy, sdx) * 180) / Math.PI
    : (axis === 'Y' ? (dir === 'forward' ? 90 : -90) : (dir === 'forward' ? 180 : 0));
  return `<svg class="cp-dir-ico" viewBox="0 0 18 18" aria-hidden="true">
    <g transform="rotate(${deg.toFixed(1)} 9 9)">
      <line x1="2.5" y1="9" x2="14.5" y2="9" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
      <polyline points="10 4.5 14.8 9 10 13.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
  </svg>`;
}

/** Crisp 3-slab leapfrog ("lift & place behind") diagram SVG — vertical for Y, horizontal for X/Z. */
function leapfrogGlyphSvg(axis: Axis, dir: 'forward' | 'backward'): string {
  if (axis === 'Y') {
    const down = dir === 'forward';
    return `<svg class="cp-leap-ico" viewBox="0 0 56 44" aria-hidden="true">
      ${down
        ? `<rect x="6" y="4" width="24" height="7.5" rx="2" class="lf-slot"/>
           <rect x="6" y="14.5" width="24" height="7.5" rx="2" class="lf-stay-2"/>
           <rect x="6" y="25" width="24" height="7.5" rx="2" class="lf-stay-1"/>
           <rect x="17" y="34" width="22" height="7.5" rx="2" class="lf-lifted"/>
           <path d="M40 37 C50 31 50 11 33 7.5" class="lf-arc"/>
           <path d="M36.5 4.8 L32.2 7.5 L36.2 10.6" class="lf-head"/>`
        : `<rect x="17" y="2.5" width="22" height="7.5" rx="2" class="lf-lifted"/>
           <rect x="6" y="11.5" width="24" height="7.5" rx="2" class="lf-stay-1"/>
           <rect x="6" y="22" width="24" height="7.5" rx="2" class="lf-stay-2"/>
           <rect x="6" y="32.5" width="24" height="7.5" rx="2" class="lf-slot"/>
           <path d="M40 7 C50 13 50 33 33 36.5" class="lf-arc"/>
           <path d="M36.2 33.4 L32.2 36.5 L36.5 39.2" class="lf-head"/>`}
    </svg>`;
  }
  const leftToRight = dir === 'forward';
  return `<svg class="cp-leap-ico" viewBox="0 0 64 44" aria-hidden="true">
    ${leftToRight
      ? `<rect x="8" y="9" width="11" height="16" rx="2.4" class="lf-lifted"/>
         <rect x="24" y="21" width="11" height="16" rx="2.4" class="lf-stay-1"/>
         <rect x="38" y="21" width="11" height="16" rx="2.4" class="lf-stay-2"/>
         <rect x="50" y="21" width="9" height="16" rx="2.2" class="lf-slot"/>
         <path d="M13.5 8 C19 1 48 1 54 17" class="lf-arc"/>
         <path d="M50.5 14.2 L54.2 18 L57 13.5" class="lf-head"/>`
      : `<rect x="5" y="21" width="9" height="16" rx="2.2" class="lf-slot"/>
         <rect x="15" y="21" width="11" height="16" rx="2.4" class="lf-stay-2"/>
         <rect x="29" y="21" width="11" height="16" rx="2.4" class="lf-stay-1"/>
         <rect x="45" y="9" width="11" height="16" rx="2.4" class="lf-lifted"/>
         <path d="M50.5 8 C45 1 16 1 10 17" class="lf-arc"/>
         <path d="M13.5 14.2 L9.8 18 L7 13.5" class="lf-head"/>`}
  </svg>`;
}

function modeIconSvg(m: 'rotate' | 'slide'): string {
  if (m === 'rotate') {
    return `<svg class="cp-mode-ico" viewBox="0 0 24 24" aria-hidden="true">
      <polygon points="12,3 20,7 12,11 4,7" fill="currentColor" opacity=".88"/>
      <polygon points="4,11.5 12,15.5 20,11.5 20,16.5 12,20.5 4,16.5" fill="none" stroke="currentColor" stroke-width="1.35" opacity=".48"/>
      <path d="M18.5 6 C21.5 7.5 21.5 10.2 18 11.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
    </svg>`;
  }
  return `<svg class="cp-mode-ico" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3.5" y="7" width="4.2" height="10" rx="1.2" fill="currentColor" opacity=".35"/>
    <rect x="9.9" y="7" width="4.2" height="10" rx="1.2" fill="currentColor" opacity=".62"/>
    <rect x="16.3" y="7" width="4.2" height="10" rx="1.2" fill="currentColor" opacity=".92"/>
    <path d="M18.4 5.5 C18.4 2.5 5.6 2.5 5.6 5.5 M3.8 4.2 L5.6 5.8 L7.4 4.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

// ═══════════════════════════════ Main Panel Renderer ═════════════════════════

export interface CubePadCtx {
  gs: GameState;
  scene: Scene3D;
  selected: CubeMove | null;
  busy: boolean;
  basis: CameraBasis;
  mode: 'rotate' | 'slide';
  openAxis: Axis | null;
  selectedSlice: LayerPick | null;
  /** Phones: a smaller pad, with its layers as keys beside the cube. */
  compact: boolean;
  onMode: (m: 'rotate' | 'slide') => void;
  onOpenAxis: (ax: Axis) => void;
  onSelectSlice: (lp: LayerPick | null) => void;
  onHoverMove: (m: CubeMove | null) => void;
  onSelectMove: (m: CubeMove) => void;
  onHoverLayer: (lp: LayerPick | null) => void;
  /** A layer is being held or dragged (true) / was let go (false). */
  onLayerDrag: (on: boolean) => void;
}

export interface CubePadHandle {
  updateCamera?: (basis: CameraBasis) => void;
}

/** Phones: the layers of the axis as keys beside the cube, 3 at the top. `tip`: what a key does (null: it can't be used). */
function layerKeys(ax: Axis, on: Layer | null, tip: (l: Layer) => string | null, pick: (l: Layer) => void): HTMLElement {
  const box = document.createElement('div');
  box.className = 'cp-keys';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', t().controls.axis(ax));
  for (const l of [2, 1, 0] as const) {
    const b = document.createElement('button');
    const text = tip(l);
    b.type = 'button';
    b.className = `cp-key${on === l ? ' on' : ''}`;
    b.textContent = `${ax}${l + 1}`;
    b.disabled = text === null;
    if (text !== null) {
      b.title = text;
      b.setAttribute('aria-label', text);
    }
    b.setAttribute('aria-pressed', String(on === l));
    b.addEventListener('click', () => pick(l));
    box.appendChild(b);
  }
  return box;
}

export function renderCubePad(host: HTMLElement, ctx: CubePadCtx): CubePadHandle {
  host.innerHTML = '';
  const C = t().controls;

  let curBasis = ctx.basis;
  const camUpdaters: ((basis: CameraBasis) => void)[] = [];

  const basisSig = (b: CameraBasis): string =>
    `${Math.round(b.rx * 55)},${Math.round(b.ry * 55)},${Math.round(b.rz * 55)}|`
    + `${Math.round(b.ux * 55)},${Math.round(b.uy * 55)},${Math.round(b.uz * 55)}|`
    + `${Math.round(b.fx * 55)},${Math.round(b.fy * 55)},${Math.round(b.fz * 55)}`;

  let lastSig = basisSig(curBasis);
  const handle: CubePadHandle = {
    updateCamera: basis => {
      const next = basisSig(basis);
      if (next === lastSig) return;
      lastSig = next;
      curBasis = basis;
      for (const fn of camUpdaters) fn(basis);
    },
  };

  const ax: Axis =
    ctx.openAxis
      ?? (ctx.mode === 'slide' && ctx.selected?.kind === 'slide' ? ctx.selected.axis
        : ctx.selectedSlice ? ctx.selectedSlice.axis
        : 'Y');

  const cube = PAD_CUBE[ctx.mode][ctx.compact ? 'compact' : 'wide'];

  const makeMoveBtn = (m: CubeMove, inner: string, extraClass = ''): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `op-btn ${extraClass}`.trim();
    b.innerHTML = inner;
    const desc = describeCubeMove(m);
    b.title = desc;
    b.setAttribute('aria-label', desc);
    b.disabled = ctx.busy;
    const on = !!ctx.selected && movesEqual(ctx.selected, m);
    b.classList.toggle('selected', on);
    b.setAttribute('aria-pressed', String(on));
    b.addEventListener('pointerenter', e => { if (!ctx.busy && e.pointerType !== 'touch') ctx.onHoverMove(m); });
    b.addEventListener('pointerleave', () => ctx.onHoverMove(null));
    b.addEventListener('click', () => { if (!ctx.busy) ctx.onSelectMove(m); });
    return b;
  };

  const makeAwaitingBtn = (inner: string, extraClass = '', nudgeHost?: HTMLElement): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `op-btn is-awaiting ${extraClass}`.trim();
    b.innerHTML = inner;
    b.title = C.pickSliceFirst;
    b.setAttribute('aria-label', C.pickSliceFirst);
    b.addEventListener('click', () => {
      if (!nudgeHost) return;
      nudgeHost.classList.remove('nudge');
      void nudgeHost.offsetWidth;
      nudgeHost.classList.add('nudge');
    });
    return b;
  };

  // Mode switcher (Left = Rotate, Right = Slide — mirrors Left/Right folder tab sides!)
  const wrap = document.createElement('div');
  wrap.className = 'cp-col';

  const seg = document.createElement('div');
  seg.className = 'cp-seg';
  seg.setAttribute('role', 'tablist');
  seg.innerHTML = `
    <button type="button" role="tab" class="cp-seg-btn${ctx.mode === 'rotate' ? ' on' : ''}" data-m="rotate" aria-selected="${ctx.mode === 'rotate'}">${modeIconSvg('rotate')}<span>${C.modeRotate}</span></button>
    <button type="button" role="tab" class="cp-seg-btn${ctx.mode === 'slide' ? ' on' : ''}" data-m="slide" aria-selected="${ctx.mode === 'slide'}">${modeIconSvg('slide')}<span>${C.modeSlide}</span></button>`;
  seg.querySelectorAll<HTMLButtonElement>('[data-m]').forEach(b => {
    b.addEventListener('click', () => ctx.onMode(b.dataset['m'] as 'rotate' | 'slide'));
  });
  wrap.appendChild(seg);

  // Connected Folder-Tab Window: LEFT tabs for Rotate, RIGHT tabs for Slide!
  const tabPos: 'left' | 'right' = ctx.mode === 'rotate' ? 'left' : 'right';
  const shell = document.createElement('div');
  shell.className = `fwin pos-${tabPos} ax-${ax.toLowerCase()}`;

  const tabs = document.createElement('div');
  tabs.className = 'fwin-tabs';
  tabs.setAttribute('role', 'tablist');
  for (const a of TAB_AXES) {
    const on = a === ax;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'tab';
    btn.className = `fwin-tab ax-${a.toLowerCase()}${on ? ' on' : ''}`;
    btn.setAttribute('aria-selected', String(on));
    btn.title = C.axis(a);
    btn.setAttribute('aria-label', C.axis(a));
    const icoHost = document.createElement('span');
    icoHost.className = 'fwin-tab-ico';
    const sz = on ? 50 : 36;
    const drawThumb = (b: CameraBasis): void => {
      icoHost.innerHTML = buildLiveCubeSvg({
        axis: a, basis: b, board: ctx.gs.board, selectedSlice: null, selectedMove: null,
        w: sz, h: Math.round(sz * 0.92), gap: 0.28, expand: 0,
        showGrid3x3: false, showSubtlePieces: false, axisThumb: true, svgClass: 'cp-ax-thumb-svg',
      });
    };
    drawThumb(curBasis);
    camUpdaters.push(drawThumb);
    btn.appendChild(icoHost);
    const lbl = document.createElement('span');
    lbl.className = 'fwin-tab-lbl';
    lbl.textContent = a;
    btn.appendChild(lbl);
    btn.addEventListener('click', () => ctx.onOpenAxis(a));
    tabs.appendChild(btn);
  }

  const body = document.createElement('div');
  body.className = 'fwin-body';

  // ── ROTATE MODE (Left Folder Tabs + Bottom Turn Dock) ──
  if (ctx.mode === 'rotate') {
    const selLayer = ctx.selectedSlice?.axis === ax ? ctx.selectedSlice.layer : null;
    let liveLv: Layer | null = null;
    let liveAng = 0;

    const main = document.createElement('div');
    main.className = `fwin-main cp-stage can-drag${selLayer !== null ? ' has-sel' : ''}`;
    const svgBox = document.createElement('div');
    svgBox.className = 'cp-stage-svg';
    main.appendChild(svgBox);

    const badge = document.createElement('span');
    badge.className = `cp-stage-tag${selLayer !== null ? ' on' : ''}`;
    badge.textContent = selLayer !== null ? `${ax}${selLayer + 1}` : C.axis(ax);
    main.appendChild(badge);

    const renderCube = (b: CameraBasis): void => {
      svgBox.innerHTML = buildLiveCubeSvg({
        axis: ax, basis: b, board: ctx.gs.board,
        selectedSlice: ctx.selectedSlice, selectedMove: ctx.selected,
        ...cube,
        twistLayer: liveLv, twistAngle: liveAng, svgClass: 'cp-live-svg',
      });
    };
    renderCube(curBasis);
    camUpdaters.push(renderCube);

    /** A layer that is on already is let go. */
    const pickLayer = (layer: Layer): void => ctx.onSelectSlice(selLayer === layer ? null : { axis: ax, layer });
    if (ctx.compact) {
      main.prepend(layerKeys(ax, selLayer, l => C.cellTip(ax, l + 1, layerHint(ax, l, getLang())), l => { if (!ctx.busy) pickLayer(l); }));
    }
    /** The layer under a finger, or on phones the nearest one beside the cube. */
    const layerAt = (e: PointerEvent): Layer | null => {
      const slice = (e.target as Element | null)?.closest<SVGElement>('[data-slice]');
      if (slice) return Number((slice.dataset['slice'] ?? 'Y:1').split(':')[1]) as Layer;
      const svg = ctx.compact ? svgBox.querySelector('svg')?.getBoundingClientRect() : undefined;
      if (!svg) return null;
      const k = Math.min(svg.width / cube.w, svg.height / cube.h); // the picture's scale; it is in the middle of its box
      const { cx, cy, sc } = cubePlace(cube.w, cube.h, cube.fill);
      const x = (e.clientX - svg.x - svg.width / 2) / k + cube.w / 2 - cx;
      const y = (e.clientY - svg.y - svg.height / 2) / k + cube.h / 2 - cy;
      return nearestLayer(ax, curBasis, x, y, sc, cube.gap);
    };

    // (keyboard layers: a 'keydown' listener on svgBox goes here, calling ctx.onSelectSlice)
    // Event-delegated hover + click + live drag-to-rotate
    let lastHoverKey = '';
    svgBox.addEventListener('pointermove', e => {
      if (e.pointerType === 'touch') return;
      const slice = (e.target as Element | null)?.closest<SVGElement>('[data-slice]');
      const key = slice?.dataset['slice'] ?? '';
      if (key === lastHoverKey) return;
      lastHoverKey = key;
      if (!key) { ctx.onHoverLayer(null); return; }
      const [a, lv] = key.split(':');
      ctx.onHoverLayer({ axis: a as Axis, layer: Number(lv) as Layer });
    });
    svgBox.addEventListener('pointerleave', () => {
      if (lastHoverKey) { lastHoverKey = ''; ctx.onHoverLayer(null); }
    });
    let held = false; // one finger at a time
    svgBox.addEventListener('pointerdown', e => {
      if (ctx.busy || held) return;
      const lv = layerAt(e);
      if (lv === null) return;
      e.preventDefault();
      try { svgBox.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      held = true;
      ctx.onLayerDrag(true);
      const x0 = e.clientX;
      let dragged = false;
      let lastFrac = 0;
      const mPos: RotateMove = { kind: 'rotate', axis: ax, layer: lv, dir: 'CCW' };
      const mNeg: RotateMove = { kind: 'rotate', axis: ax, layer: lv, dir: 'CW' };
      const onMove = (ev: PointerEvent): void => {
        if (ev.pointerId !== e.pointerId) return;
        const dx = ev.clientX - x0;
        if (!dragged && Math.abs(dx) > 8) dragged = true;
        if (!dragged) return;
        lastFrac = Math.max(-1, Math.min(1, dx / 58));
        ctx.scene.setDragPreview(lastFrac >= 0 ? mPos : mNeg, Math.abs(lastFrac));
        liveLv = lv;
        liveAng = lastFrac * (Math.PI / 2);
        renderCube(curBasis);
      };
      const onUp = (ev: PointerEvent): void => {
        if (ev.pointerId !== e.pointerId) return;
        svgBox.removeEventListener('pointermove', onMove);
        svgBox.removeEventListener('pointerup', onUp);
        svgBox.removeEventListener('pointercancel', onUp);
        held = false;
        ctx.onLayerDrag(false);
        ctx.scene.setDragPreview(null, 0);
        liveLv = null;
        liveAng = 0;
        renderCube(curBasis);
        if (ev.type === 'pointercancel') return; // the system took the finger away (a call, a gesture): nothing is chosen
        if (!dragged) {
          pickLayer(lv);
        } else if (Math.abs(lastFrac) >= 0.25) {
          ctx.onSelectMove(lastFrac >= 0 ? mPos : mNeg);
        }
      };
      svgBox.addEventListener('pointermove', onMove);
      svgBox.addEventListener('pointerup', onUp);
      svgBox.addEventListener('pointercancel', onUp);
    });

    // Bottom 2 rotation buttons — camera-linked slab turn diagrams with axis-color styling
    const foot = document.createElement('div');
    foot.className = `fwin-foot fwin-act-bar ax-${ax.toLowerCase()}${selLayer !== null ? ' is-ready' : ''}`;
    for (const dir of ['CCW', 'CW'] as const) {
      const m: RotateMove = { kind: 'rotate', axis: ax, layer: (selLayer ?? 1) as Layer, dir };
      const btn = selLayer !== null
        ? makeMoveBtn(m, '', 'fwin-act-btn')
        : makeAwaitingBtn('', 'fwin-act-btn', main);
      const drawInner = (b: CameraBasis): void => {
        btn.innerHTML = `${buildLiveRotTurnSvg(ax, dir, b)}<span class="cp-rot-glyph">${dir === 'CCW' ? '↺' : '↻'}</span>`;
      };
      drawInner(curBasis);
      camUpdaters.push(drawInner);
      if (selLayer !== null) {
        btn.addEventListener('pointerenter', e => {
          if (e.pointerType !== 'touch') { liveLv = selLayer; liveAng = dir === 'CCW' ? 0.28 : -0.28; renderCube(curBasis); }
        });
        btn.addEventListener('pointerleave', () => { liveLv = null; liveAng = 0; renderCube(curBasis); });
      }
      foot.appendChild(btn);
    }

    body.append(main, foot);
    shell.append(tabs, body);
    wrap.appendChild(shell);
    wrap.insertAdjacentHTML('beforeend', `<div class="cp-cue"><small>${C.cueRotate}</small></div>`);
    host.appendChild(wrap);
    return handle;
  }

  // ── SLIDE MODE (Right Folder Tabs + Direct End-Slice Tap + Bottom Slide Dock) ──
  const curSlideDir: 'forward' | 'backward' | null =
    ctx.selected?.kind === 'slide' && ctx.selected.axis === ax ? ctx.selected.dir : null;
  let previewDir: 'forward' | 'backward' | null = curSlideDir;

  const main = document.createElement('div');
  main.className = `fwin-main cp-stage is-slide${previewDir ? ' has-sel' : ''}`;
  const svgBox = document.createElement('div');
  svgBox.className = 'cp-stage-svg';
  main.appendChild(svgBox);

  const badge = document.createElement('span');
  badge.className = `cp-stage-tag${previewDir ? ' on' : ''}`;
  const syncBadge = (): void => {
    badge.classList.toggle('on', !!previewDir);
    badge.textContent = previewDir === 'forward' ? C.endToBack(`${ax}1`)
      : previewDir === 'backward' ? C.endToBack(`${ax}3`)
      : C.pickEndSlice;
  };
  syncBadge();
  main.appendChild(badge);

  const renderCube = (b: CameraBasis): void => {
    svgBox.innerHTML = buildLiveCubeSvg({
      axis: ax, basis: b, board: ctx.gs.board, selectedSlice: null, selectedMove: ctx.selected,
      ...cube,
      leapDir: previewDir, endPickupMode: true, svgClass: 'cp-live-svg',
    });
  };
  renderCube(curBasis);
  camUpdaters.push(renderCube);

  if (ctx.compact) {
    const dirOf = (l: Layer): SlideMove['dir'] | null => (l === 0 ? 'forward' : l === 2 ? 'backward' : null);
    main.prepend(layerKeys(ax, curSlideDir === null ? null : curSlideDir === 'forward' ? 0 : 2,
      l => (dirOf(l) ? C.endToBackTip(`${ax}${l + 1}`) : null),
      l => { const dir = dirOf(l); if (dir && !ctx.busy) ctx.onSelectMove({ kind: 'slide', axis: ax, dir }); }));
  }

  // Hybrid direct end-slice hover & tap
  let lastEndKey = '';
  svgBox.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return;
    const g = (e.target as Element | null)?.closest<SVGElement>('[data-end-slide]');
    const key = g?.dataset['endSlide'] ?? '';
    if (key === lastEndKey) return;
    lastEndKey = key;
    if (!key) {
      previewDir = curSlideDir;
      ctx.onHoverMove(null);
    } else {
      const [a, d] = key.split(':');
      previewDir = d as 'forward' | 'backward';
      ctx.onHoverMove({ kind: 'slide', axis: a as Axis, dir: previewDir });
    }
    syncBadge();
    renderCube(curBasis);
  });
  svgBox.addEventListener('pointerleave', () => {
    if (!lastEndKey) return;
    lastEndKey = '';
    previewDir = curSlideDir;
    ctx.onHoverMove(null);
    syncBadge();
    renderCube(curBasis);
  });
  const endAt = (target: EventTarget | null): string =>
    (target as Element | null)?.closest?.<SVGElement>('[data-end-slide]')?.dataset['endSlide'] ?? '';
  const chooseEnd = (key: string): void => {
    if (!key || ctx.busy) return;
    const [a, d] = key.split(':');
    ctx.onSelectMove({ kind: 'slide', axis: a as Axis, dir: d as 'forward' | 'backward' });
  };
  svgBox.addEventListener('click', e => chooseEnd(endAt(e.target)));
  // While the view turns, the picture is drawn anew in every frame: the shape that was pressed is gone before the button
  // is let go, and the browser then makes no click. Such a press counts for the layer it began on, unless it was moved away.
  // (A finger needs no help: its press and click come together, once it is lifted.)
  svgBox.addEventListener('pointerdown', e => {
    const shape = e.target as Element, key = endAt(shape);
    if (!key || e.button !== 0 || e.pointerType === 'touch') return;
    const onUp = (ev: PointerEvent): void => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (ev.type !== 'pointerup' || shape.isConnected || !svgBox.isConnected) return;
      const stayed = Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) <= 8;
      if (stayed || endAt(ev.target) === key) chooseEnd(key);
    };
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });

  // Bottom 2 leapfrog buttons — camera-linked direction arrows + orientation-aware leapfrog icon!
  const foot = document.createElement('div');
  foot.className = `fwin-foot fwin-act-bar ax-${ax.toLowerCase()} is-ready`;
  for (const dir of ['forward', 'backward'] as const) {
    const m: SlideMove = { kind: 'slide', axis: ax, dir };
    const code = dir === 'forward' ? `−${ax}` : `+${ax}`;
    const btn = makeMoveBtn(m, '', 'fwin-act-btn');
    const drawInner = (b: CameraBasis): void => {
      btn.innerHTML = `${leapfrogGlyphSvg(ax, dir)}<span class="cp-sl-meta">${slideDirArrowSvg(ax, dir, b)}<span class="cp-sl-code">${code}</span></span>`;
    };
    drawInner(curBasis);
    camUpdaters.push(drawInner);
    btn.addEventListener('pointerenter', e => {
      if (e.pointerType !== 'touch') { previewDir = dir; syncBadge(); renderCube(curBasis); }
    });
    btn.addEventListener('pointerleave', () => { previewDir = curSlideDir; syncBadge(); renderCube(curBasis); });
    foot.appendChild(btn);
  }

  body.append(main, foot);
  shell.append(body, tabs);
  wrap.appendChild(shell);
  wrap.insertAdjacentHTML('beforeend', `<div class="cp-cue"><small>${C.cueSlide}</small></div>`);
  host.appendChild(wrap);
  return handle;
}
