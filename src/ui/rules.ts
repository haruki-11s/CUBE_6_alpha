// Tabbed "How to play" window — vertical flow timeline with volumetric piece-colored 3D cells
// inside a clean architectural 3×3×3 glass frame (fused Style B + Style F).
import { t } from './i18n';

type P3 = [number, number, number];
type P2 = [number, number];

/** Isometric 3D projection: x → down-right, z → down-left, y → straight up. */
function makeProj(cx: number, cy: number, ux: number, uy: number, vy: number): (p: P3) => P2 {
  return ([x, y, z]) => [
    +(cx + (x - z) * ux).toFixed(1),
    +(cy + (x + z) * uy - y * vy).toFixed(1),
  ];
}

const poly = (pts: P2[]): string => pts.map(([x, y]) => `${x},${y}`).join(' ');

function orbDefs(prefix: string): string {
  return `<radialGradient id="${prefix}-o" cx="34%" cy="28%" r="70%">
      <stop offset="0%" stop-color="#eff6ff"/><stop offset="52%" stop-color="#60a5fa"/><stop offset="100%" stop-color="#1d4ed8"/>
    </radialGradient>
    <radialGradient id="${prefix}-x" cx="34%" cy="28%" r="70%">
      <stop offset="0%" stop-color="#fff1f2"/><stop offset="52%" stop-color="#fb7185"/><stop offset="100%" stop-color="#be123c"/>
    </radialGradient>`;
}

// ── Connected, Unobstructed 01 → 02 → 03 Story ───────────────────────────────
// 01: Blue has (2,0,2) & (2,1,2) stacked at front; drops 3rd piece into top-left cell (0,2,2).
// 02: Rotates top 3×3 layer 90° CCW so (0,2,2) swings cleanly to front-top cell (2,2,2).
// 03: (2,0,2) — (2,1,2) — (2,2,2) stand straight vertically right in front → unmistakable Check!

interface VoxelPiece {
  x: number;
  y: number;
  z: number;
  kind: 'o' | 'x' | 'target' | 'ghost-o';
  win?: boolean;
}

type StepKind = 'place' | 'rotate' | 'check';

const STEP_PIECES: Record<StepKind, VoxelPiece[]> = {
  place: [
    { x: 2, y: 0, z: 2, kind: 'o' },
    { x: 2, y: 1, z: 2, kind: 'o' },
    { x: 0, y: 0, z: 2, kind: 'x' },
    { x: 2, y: 0, z: 0, kind: 'x' },
    { x: 0, y: 2, z: 2, kind: 'target' },
  ],
  rotate: [
    { x: 2, y: 0, z: 2, kind: 'o' },
    { x: 2, y: 1, z: 2, kind: 'o' },
    { x: 0, y: 0, z: 2, kind: 'x' },
    { x: 2, y: 0, z: 0, kind: 'x' },
    { x: 0, y: 2, z: 2, kind: 'ghost-o' },
    { x: 2, y: 2, z: 2, kind: 'o' },
  ],
  check: [
    { x: 2, y: 0, z: 2, kind: 'o', win: true },
    { x: 2, y: 1, z: 2, kind: 'o', win: true },
    { x: 2, y: 2, z: 2, kind: 'o', win: true },
    { x: 0, y: 0, z: 2, kind: 'x' },
    { x: 2, y: 0, z: 0, kind: 'x' },
  ],
};

function sortedCells(): Array<{ x: number; y: number; z: number }> {
  const cells: Array<{ x: number; y: number; z: number; key: number }> = [];
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) {
    cells.push({ x, y, z, key: x + y + z });
  }
  cells.sort((a, b) => a.key - b.key || a.y - b.y);
  return cells;
}

/**
 * Draws a single 3D piece-colored translucent glass cell with volumetric 3-tone shading
 * (top brightest, left medium, right deeper) wrapping cleanly around the glowing sphere inside.
 */
function drawTintedPieceCell(
  p: (q: P3) => P2,
  x: number,
  y: number,
  z: number,
  dy: number,
  gap: number,
  rOrb: number,
  prefix: string,
  pc: VoxelPiece,
): string {
  const x0 = x + gap, x1 = x + 1 - gap;
  const y0 = y + gap + dy, y1 = y + 1 - gap + dy;
  const z0 = z + gap, z1 = z + 1 - gap;
  const v000 = p([x0, y0, z0]), v100 = p([x1, y0, z0]), v010 = p([x0, y1, z0]), v110 = p([x1, y1, z0]);
  const v001 = p([x0, y0, z1]), v101 = p([x1, y0, z1]), v011 = p([x0, y1, z1]), v111 = p([x1, y1, z1]);

  const mul = 1.28;
  const a = (base: number): string => Math.min(0.62, +(base * mul).toFixed(2)).toString();

  let backTint: string, topTint: string, leftTint: string, rightTint: string, rim: string;
  let dash = '';
  let sw = 1.1;

  if (pc.kind === 'target') {
    backTint = `rgba(59,130,246,${a(0.24)})`;
    topTint = `rgba(147,197,253,${a(0.26)})`;
    leftTint = `rgba(96,165,250,${a(0.18)})`;
    rightTint = `rgba(59,130,246,${a(0.14)})`;
    rim = '#93c5fd';
    dash = ' stroke-dasharray="2.6 1.9"';
    sw = 1.25;
  } else if (pc.kind === 'ghost-o') {
    backTint = 'rgba(74,142,247,.12)';
    topTint = 'rgba(147,197,253,.11)';
    leftTint = 'rgba(96,165,250,.08)';
    rightTint = 'rgba(59,130,246,.06)';
    rim = 'rgba(147,197,253,.56)';
    dash = ' stroke-dasharray="2.4 2"';
    sw = 0.92;
  } else if (pc.kind === 'o') {
    const winBoost = pc.win ? 1.26 : 1;
    backTint = `rgba(37,99,235,${a(0.27 * winBoost)})`;
    topTint = `rgba(124,179,255,${a(0.28 * winBoost)})`;
    leftTint = `rgba(74,142,247,${a(0.20 * winBoost)})`;
    rightTint = `rgba(37,99,235,${a(0.16 * winBoost)})`;
    rim = pc.win ? '#e0f2fe' : 'rgba(147,197,253,.88)';
    sw = pc.win ? 1.35 : 1.05;
  } else {
    backTint = `rgba(190,18,60,${a(0.26)})`;
    topTint = `rgba(253,164,175,${a(0.26)})`;
    leftTint = `rgba(235,84,107,${a(0.19)})`;
    rightTint = `rgba(190,18,60,${a(0.15)})`;
    rim = 'rgba(253,164,175,.86)';
  }

  let s = '';
  // 1. Back tinted cavity (floor + two back walls) for strong volumetric 3D cell depth
  s += `<polygon points="${poly([v000, v100, v101, v001])}" fill="${backTint}" stroke="none"/>`;
  s += `<polygon points="${poly([v000, v010, v011, v001])}" fill="${backTint}" stroke="none"/>`;
  s += `<polygon points="${poly([v000, v100, v110, v010])}" fill="${backTint}" stroke="none"/>`;

  // 2. Luminous sphere centered cleanly inside the cell
  if (pc.kind !== 'target') {
    const [cx, cy] = p([x + 0.5, y + 0.5 + dy, z + 0.5]);
    if (pc.kind === 'ghost-o') {
      s += `<circle cx="${cx}" cy="${cy}" r="${rOrb}" fill="rgba(74,142,247,.20)" stroke="#93c5fd" stroke-width="0.95" stroke-dasharray="2.2 1.8"/>`;
    } else {
      const sc = pc.kind === 'o' ? '#eff6ff' : '#fff1f2';
      const haloColor = pc.kind === 'o'
        ? (pc.win ? 'rgba(96,165,250,.40)' : 'rgba(96,165,250,.20)')
        : 'rgba(251,113,133,.18)';
      const haloR = +(rOrb * (pc.win ? 1.52 : 1.28)).toFixed(1);
      s += `<circle cx="${cx}" cy="${cy}" r="${haloR}" fill="${haloColor}"/>`;
      s += `<circle cx="${cx}" cy="${cy}" r="${rOrb}" fill="url(#${prefix}-${pc.kind})" stroke="${sc}" stroke-width="${pc.win ? 1.25 : 0.95}"/>`;
    }
  }

  // 3. Soft 3-tone translucent colored glass faces wrapping over the sphere (no harsh white cross bars)
  s += `<polygon points="${poly([v011, v111, v101, v001])}" fill="${leftTint}" stroke="none"/>`;
  s += `<polygon points="${poly([v110, v111, v101, v100])}" fill="${rightTint}" stroke="none"/>`;
  s += `<polygon points="${poly([v010, v110, v111, v011])}" fill="${topTint}" stroke="none"/>`;

  // 4. Clean colored outer silhouette rim + subtle top-face rim
  const hex = poly([v010, v110, v111, v101, v001, v011]);
  s += `<polygon points="${hex}" fill="none" stroke="${rim}" stroke-width="${sw}"${dash} stroke-linejoin="round"/>`;
  const topRim = poly([v010, v110, v111, v011]);
  s += `<polygon points="${topRim}" fill="none" stroke="${rim}" stroke-width="${+(sw * 0.56).toFixed(2)}" stroke-opacity=".58"${dash} stroke-linejoin="round"/>`;
  return s;
}

function drawStepOverlay(step: StepKind, p: (q: P3) => P2, prefix: string): string {
  const R = t().rules;
  if (step === 'place') {
    const [tx, ty] = p([0.5, 2.5, 2.5]);
    return `<line x1="${tx}" y1="16" x2="${tx}" y2="${ty - 14}" stroke="#93c5fd" stroke-width="2.1" stroke-dasharray="3.2 2.2" marker-end="url(#${prefix}-ah)"/>`
      + `<circle cx="${tx}" cy="13" r="6.8" fill="url(#${prefix}-o)" stroke="#eff6ff" stroke-width="1.1"/>`
      + `<text x="176" y="144" fill="#8b9bb4" font-size="9.5" font-weight="700" text-anchor="end">3×3×3</text>`;
  }
  if (step === 'rotate') {
    const [fx, fy] = p([0.5, 2.84, 2.5]);
    const [tx, ty] = p([2.5, 2.84, 2.5]);
    const mx = +((fx + tx) / 2 - 4).toFixed(1);
    const my = +(Math.max(fy, ty) + 12).toFixed(1);
    return `<path d="M 136 29 A 50 15 0 0 0 48 29" fill="none" stroke="#f6ae72" stroke-width="2.2" stroke-linecap="round" marker-end="url(#${prefix}-ah)"/>`
      + `<path d="M ${+(fx + 5).toFixed(1)} ${+(fy + 4).toFixed(1)} Q ${mx} ${my} ${+(tx - 8).toFixed(1)} ${+(ty + 2).toFixed(1)}" fill="none" stroke="#93c5fd" stroke-width="2" stroke-linecap="round" marker-end="url(#${prefix}-mv)"/>`
      + `<text x="92" y="15" fill="#f6ae72" font-size="9.2" font-weight="800" text-anchor="middle">${R.quickRotLabel}</text>`;
  }
  // Unobstructed vertical straight 3-in-a-row line down the front-most column
  const [x1, y1] = p([2.5, 2.5, 2.5]);
  const [x2, y2] = p([2.5, 0.5, 2.5]);
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(251,191,36,.54)" stroke-width="9.5" stroke-linecap="round"/>`
    + `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#fef08a" stroke-width="2.6" stroke-linecap="round"/>`
    + `<rect x="59" y="6" width="66" height="19" rx="9.5" fill="rgba(245,158,11,.24)" stroke="#fbbf24" stroke-width="1.2"/>`
    + `<text x="92" y="19" fill="#fde68a" font-size="9.8" font-weight="800" text-anchor="middle">${R.quickCheckBadge}</text>`;
}

function markerDefs(step: StepKind, prefix: string): string {
  if (step === 'check') return '';
  if (step === 'place') {
    return `<marker id="${prefix}-ah" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5.2" markerHeight="5.2" orient="auto"><path d="M0,1 L9,5 L0,9 z" fill="#93c5fd"/></marker>`;
  }
  return `<marker id="${prefix}-ah" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5.2" markerHeight="5.2" orient="auto"><path d="M0,1 L9,5 L0,9 z" fill="#f6ae72"/></marker>`
    + `<marker id="${prefix}-mv" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4.8" markerHeight="4.8" orient="auto"><path d="M0,1 L9,5 L0,9 z" fill="#93c5fd"/></marker>`;
}

/**
 * Polished fused Style B + Style F diagram:
 * - Clean outer 3×3×3 architectural glass frame (base floor + back walls + outer silhouette, zero interior clutter)
 * - Rich volumetric 3-tone piece-colored cells enclosing glowing orbs in exact 3×3×3 coordinates
 * - Cohesive lifted 3D amber 3×3 slab for the rotating top layer in step 02
 */
function svgBasicDiagram(step: StepKind): string {
  const R = t().rules;
  const prefix = `bf-${step}`;
  const pieces = STEP_PIECES[step];
  const pieceMap = new Map<string, VoxelPiece>();
  for (const pc of pieces) pieceMap.set(`${pc.x},${pc.y},${pc.z}`, pc);
  const aria = step === 'place' ? R.quickStep1Aria : step === 'rotate' ? R.quickStep2Aria : R.quickStep3Aria;

  const isRot = step === 'rotate';
  const cx = 92;
  const cy = isRot ? 95 : 90;
  const ux = 15.8;
  const uy = isRot ? 7.5 : 8.0;
  const vy = isRot ? 15.5 : 16.4;
  const p = makeProj(cx, cy, ux, uy, vy);
  const rOrb = +(Math.min(ux, vy * 0.88) * 0.44).toFixed(1);
  const dyFn = (y: number): number => (isRot && y === 2 ? 0.34 : 0);

  const ln = (a: P3, b: P3, col: string, sw = 0.8): string => {
    const [x1, y1] = p(a), [x2, y2] = p(b);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${col}" stroke-width="${sw}"/>`;
  };

  let body = '';
  const topLim = isRot ? 2.0 : 3.0;

  // 1. Clean 3×3×3 base floor & back walls (unmistakable 3×3×3 divisions without internal fog)
  const basePoly = poly([p([0, 0, 0]), p([3, 0, 0]), p([3, 0, 3]), p([0, 0, 3])]);
  body += `<polygon points="${basePoly}" fill="rgba(22,31,47,.66)" stroke="rgba(132,158,198,.42)" stroke-width="0.95"/>`;
  for (let i = 1; i <= 2; i++) {
    body += ln([i, 0, 0], [i, 0, 3], 'rgba(126,150,188,.28)', 0.75);
    body += ln([0, 0, i], [3, 0, i], 'rgba(126,150,188,.28)', 0.75);
  }
  const bL = poly([p([0, 0, 0]), p([0, topLim, 0]), p([0, topLim, 3]), p([0, 0, 3])]);
  const bR = poly([p([0, 0, 0]), p([3, 0, 0]), p([3, topLim, 0]), p([0, topLim, 0])]);
  body += `<polygon points="${bL}" fill="rgba(19,27,42,.40)" stroke="rgba(124,148,186,.28)" stroke-width="0.82"/>`;
  body += `<polygon points="${bR}" fill="rgba(15,22,35,.46)" stroke="rgba(124,148,186,.28)" stroke-width="0.82"/>`;
  for (let i = 1; i <= 2; i++) {
    body += ln([0, 0, i], [0, topLim, i], 'rgba(124,148,186,.20)', 0.68);
    body += ln([i, 0, 0], [i, topLim, 0], 'rgba(124,148,186,.20)', 0.68);
    if (i < topLim) {
      body += ln([0, i, 0], [0, i, 3], 'rgba(124,148,186,.20)', 0.68);
      body += ln([0, i, 0], [3, i, 0], 'rgba(124,148,186,.20)', 0.68);
    }
  }

  // 2. For Step 02, draw the lifted 3×3×1 top slab back walls + amber 3×3 tray
  if (isRot) {
    const ty0 = 2.34, ty1 = 3.34;
    const tray = poly([p([0, ty0, 0]), p([3, ty0, 0]), p([3, ty0, 3]), p([0, ty0, 3])]);
    const tBackL = poly([p([0, ty0, 0]), p([0, ty1, 0]), p([0, ty1, 3]), p([0, ty0, 3])]);
    const tBackR = poly([p([0, ty0, 0]), p([3, ty0, 0]), p([3, ty1, 0]), p([0, ty1, 0])]);
    body += `<polygon points="${tray}" fill="rgba(229,149,90,.18)" stroke="rgba(246,174,114,.58)" stroke-width="1"/>`;
    body += `<polygon points="${tBackL}" fill="rgba(229,149,90,.09)" stroke="rgba(246,174,114,.28)" stroke-width="0.72"/>`;
    body += `<polygon points="${tBackR}" fill="rgba(229,149,90,.08)" stroke="rgba(246,174,114,.28)" stroke-width="0.72"/>`;
    for (let i = 1; i <= 2; i++) {
      body += ln([i, ty0, 0], [i, ty0, 3], 'rgba(246,174,114,.34)', 0.72);
      body += ln([0, ty0, i], [3, ty0, i], 'rgba(246,174,114,.34)', 0.72);
    }
  }

  // 3. Draw piece-colored volumetric glass cells back-to-front
  for (const { x, y, z } of sortedCells()) {
    const pc = pieceMap.get(`${x},${y},${z}`);
    if (!pc) continue;
    body += drawTintedPieceCell(p, x, y, z, dyFn(y), 0.08, rOrb, prefix, pc);
  }

  // 4. Clean outer architectural contour (plus lifted amber slab contour in Step 02)
  const frontRim = poly([p([0, topLim, 0]), p([3, topLim, 0]), p([3, 0, 0]), p([3, 0, 3]), p([0, 0, 3]), p([0, topLim, 3])]);
  body += `<polygon points="${frontRim}" fill="none" stroke="rgba(176,198,232,.44)" stroke-width="1" stroke-linejoin="round"/>`;
  if (isRot) {
    const ty0 = 2.34, ty1 = 3.34;
    const slabRim = poly([p([0, ty1, 0]), p([3, ty1, 0]), p([3, ty0, 0]), p([3, ty0, 3]), p([0, ty0, 3]), p([0, ty1, 3])]);
    const slabTop = poly([p([0, ty1, 0]), p([3, ty1, 0]), p([3, ty1, 3]), p([0, ty1, 3])]);
    body += `<polygon points="${slabRim}" fill="none" stroke="rgba(246,174,114,.62)" stroke-width="1" stroke-linejoin="round"/>`;
    body += `<polygon points="${slabTop}" fill="none" stroke="rgba(246,174,114,.42)" stroke-width="0.82" stroke-linejoin="round"/>`;
  }

  const ov = drawStepOverlay(step, p, prefix);
  return `<svg class="v2-svg roomy" viewBox="0 0 184 150" role="img" aria-label="${aria}">
    <defs>${orbDefs(prefix)}${markerDefs(step, prefix)}</defs>
    ${body}${ov}
  </svg>`;
}

// ── Detailed Tab SVGs ────────────────────────────────────────────────────────

function isoBox(
  p: (q: P3) => P2,
  [x0, y0, z0]: P3,
  [x1, y1, z1]: P3,
  topFill: string,
  leftFill: string,
  rightFill: string,
  stroke: string,
  sw = 1,
): string {
  const top = poly([p([x0, y1, z0]), p([x1, y1, z0]), p([x1, y1, z1]), p([x0, y1, z1])]);
  const left = poly([p([x0, y1, z1]), p([x1, y1, z1]), p([x1, y0, z1]), p([x0, y0, z1])]);
  const right = poly([p([x1, y1, z0]), p([x1, y1, z1]), p([x1, y0, z1]), p([x1, y0, z0])]);
  return `<polygon points="${left}" fill="${leftFill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`
    + `<polygon points="${right}" fill="${rightFill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`
    + `<polygon points="${top}" fill="${topFill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
}

function isoGridCube3(
  p: (q: P3) => P2,
  opts: {
    topFill?: string; leftFill?: string; rightFill?: string;
    gridStroke?: string; outerStroke?: string; backEdges?: boolean;
  } = {},
): string {
  const topFill = opts.topFill ?? 'rgba(42,54,76,.62)';
  const leftFill = opts.leftFill ?? 'rgba(30,39,56,.68)';
  const rightFill = opts.rightFill ?? 'rgba(22,29,43,.74)';
  const gridStroke = opts.gridStroke ?? 'rgba(176,194,222,.44)';
  const outerStroke = opts.outerStroke ?? 'rgba(210,224,244,.72)';
  let s = '';
  if (opts.backEdges) {
    for (const [a, b] of [[[0, 0, 0], [3, 0, 0]], [[0, 0, 0], [0, 3, 0]], [[0, 0, 0], [0, 0, 3]]] as [P3, P3][]) {
      const [x1, y1] = p(a), [x2, y2] = p(b);
      s += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(148,163,184,.28)" stroke-width="1" stroke-dasharray="2.5 2.5"/>`;
    }
  }
  s += isoBox(p, [0, 0, 0], [3, 3, 3], topFill, leftFill, rightFill, outerStroke, 1.35);
  const ln = (a: P3, b: P3): string => {
    const [x1, y1] = p(a), [x2, y2] = p(b);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${gridStroke}" stroke-width="1"/>`;
  };
  for (let i = 1; i <= 2; i++) {
    s += ln([i, 3, 0], [i, 3, 3]) + ln([0, 3, i], [3, 3, i]);
    s += ln([i, 0, 3], [i, 3, 3]) + ln([0, i, 3], [3, i, 3]);
    s += ln([3, 0, i], [3, 3, i]) + ln([3, i, 0], [3, i, 3]);
  }
  return s;
}

function isoHorizontalLayer(p: (q: P3) => P2, y0: number, y1: number, accent: boolean): string {
  const topFill = accent ? 'rgba(229,149,90,.36)' : 'rgba(42,54,76,.74)';
  const leftFill = accent ? 'rgba(229,149,90,.24)' : 'rgba(30,39,56,.8)';
  const rightFill = accent ? 'rgba(196,118,62,.24)' : 'rgba(22,29,43,.86)';
  const outer = accent ? '#f6ae72' : 'rgba(186,204,228,.58)';
  const grid = accent ? 'rgba(253,204,158,.62)' : 'rgba(156,176,206,.38)';
  let s = isoBox(p, [0, y0, 0], [3, y1, 3], topFill, leftFill, rightFill, outer, accent ? 1.4 : 1.1);
  const ln = (a: P3, b: P3): string => {
    const [x1, y1p] = p(a), [x2, y2p] = p(b);
    return `<line x1="${x1}" y1="${y1p}" x2="${x2}" y2="${y2p}" stroke="${grid}" stroke-width="1"/>`;
  };
  for (let i = 1; i <= 2; i++) {
    s += ln([i, y1, 0], [i, y1, 3]) + ln([0, y1, i], [3, y1, i]);
    s += ln([i, y0, 3], [i, y1, 3]) + ln([3, y0, i], [3, y1, i]);
  }
  return s;
}

function levelSlice3x3(
  cx: number, cy: number, accent: boolean, ghost = false,
  orb?: { r: number; c: number; kind: 'o' | 'x' },
): { svg: string; topX: number; topY: number; botX: number; botY: number } {
  const p = makeProj(cx, cy, 8.8, 3.9, 10.6);
  const x0 = 0, x1 = 0.72;
  const topFill = accent ? 'rgba(40,181,166,.38)' : 'rgba(44,56,78,.74)';
  const leftFill = accent ? 'rgba(40,181,166,.28)' : 'rgba(30,39,56,.8)';
  const rightFill = accent ? 'rgba(26,138,128,.34)' : 'rgba(22,30,45,.86)';
  const outer = accent ? '#5eead4' : 'rgba(186,204,228,.6)';
  const grid = accent ? 'rgba(153,246,228,.55)' : 'rgba(156,176,206,.38)';
  let s = `<g${ghost ? ' opacity=".48"' : ''}>`;
  s += isoBox(p, [x0, 0, 0], [x1, 3, 3], topFill, leftFill, rightFill, outer, accent ? 1.45 : 1.1);
  const ln = (a: P3, b: P3): string => {
    const [ax, ay] = p(a), [bx, by] = p(b);
    return `<line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="${grid}" stroke-width=".95"/>`;
  };
  for (let i = 1; i <= 2; i++) {
    s += ln([x1, 0, i], [x1, 3, i]) + ln([x1, i, 0], [x1, i, 3]);
    s += ln([x0, 3, i], [x1, 3, i]) + ln([x0, i, 3], [x1, i, 3]);
  }
  if (orb) {
    const [ox, oy] = p([x1, orb.r + 0.5, orb.c + 0.5]);
    s += `<circle cx="${ox}" cy="${oy}" r="4.5" fill="url(#sl-${orb.kind})" stroke="${orb.kind === 'o' ? '#dbeafe' : '#ffe4e6'}" stroke-width=".85"/>`;
  }
  s += '</g>';
  const [topX, topY] = p([0.36, 3, 1.5]);
  const [botX, botY] = p([0.36, 0, 1.5]);
  return { svg: s, topX, topY, botX, botY };
}

function svgRotate(): string {
  const pL = makeProj(56, 72, 10.6, 5.4, 11.0);
  const pR = makeProj(184, 72, 10.6, 5.4, 11.0);
  const [lOx, lOy] = pL([0.5, 2.95, 2.5]);
  const [lXx, lXy] = pL([1.5, 2.95, 1.5]);
  const [rOx, rOy] = pR([2.5, 2.95, 2.5]);
  const [rXx, rXy] = pR([1.5, 2.95, 1.5]);
  return `<svg class="dia" viewBox="0 0 240 124" role="img" aria-label="${t().rules.rotateAria}">
    <defs>
      ${orbDefs('rot')}
      <marker id="rr-ah" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto">
        <path d="M0,1 L9,5 L0,9 z" fill="#f6ae72"/>
      </marker>
    </defs>
    ${isoHorizontalLayer(pL, 0, 0.9, false)}
    ${isoHorizontalLayer(pL, 1.04, 1.94, false)}
    ${isoHorizontalLayer(pL, 2.14, 3.06, true)}
    <circle cx="${lOx}" cy="${lOy}" r="4.6" fill="url(#rot-o)" stroke="#dbeafe" stroke-width=".9"/>
    <circle cx="${lXx}" cy="${lXy}" r="4.6" fill="url(#rot-x)" stroke="#ffe4e6" stroke-width=".9"/>
    <path d="M 101 66 L 137 66" stroke="#94a3b8" stroke-width="2" marker-end="url(#rr-ah)"/>
    <text x="119" y="58" fill="#f6ae72" font-size="9.5" font-weight="700" text-anchor="middle">90°</text>
    ${isoHorizontalLayer(pR, 0, 0.9, false)}
    ${isoHorizontalLayer(pR, 1.04, 1.94, false)}
    ${isoHorizontalLayer(pR, 2.14, 3.06, true)}
    <circle cx="${rOx}" cy="${rOy}" r="4.6" fill="url(#rot-o)" stroke="#dbeafe" stroke-width=".9"/>
    <circle cx="${rXx}" cy="${rXy}" r="4.6" fill="url(#rot-x)" stroke="#ffe4e6" stroke-width=".9"/>
    <path d="M 214 26 A 33 14 0 0 0 154 26" fill="none" stroke="#f6ae72" stroke-width="2.2" stroke-linecap="round" marker-end="url(#rr-ah)"/>
    <text x="56" y="117" fill="#94a3b8" font-size="9.5" text-anchor="middle">${t().rules.rotateDiaFrom}</text>
    <text x="184" y="117" fill="#f6ae72" font-size="9.5" font-weight="600" text-anchor="middle">${t().rules.rotateDia}</text>
  </svg>`;
}

function svgSlide(): string {
  const s1 = levelSlice3x3(46, 78, true, true, { r: 2, c: 1, kind: 'o' });
  const s2 = levelSlice3x3(94, 78, false, false, { r: 1, c: 1, kind: 'x' });
  const s3 = levelSlice3x3(142, 78, false, false);
  const s4 = levelSlice3x3(198, 78, true, false, { r: 2, c: 1, kind: 'o' });
  return `<svg class="dia" viewBox="0 0 240 124" role="img" aria-label="${t().rules.slideAria}">
    <defs>
      ${orbDefs('sl')}
      <marker id="sl-ah" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto">
        <path d="M0,1 L9,5 L0,9 z" fill="#5eead4"/>
      </marker>
      <marker id="sl-sub" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto">
        <path d="M0,1 L9,5 L0,9 z" fill="#94a3b8"/>
      </marker>
    </defs>
    ${s1.svg}${s2.svg}${s3.svg}${s4.svg}
    <path d="M ${s1.topX} ${s1.topY - 3} C ${s1.topX + 4} 6, ${s4.topX - 4} 6, ${s4.topX} ${s4.topY - 5}" fill="none" stroke="#5eead4" stroke-width="2.4" stroke-linecap="round" marker-end="url(#sl-ah)"/>
    <path d="M ${s3.botX - 4} 95 L ${s2.botX + 10} 95" stroke="#94a3b8" stroke-width="1.6" marker-end="url(#sl-sub)"/>
    <path d="M ${s2.botX - 4} 95 L ${s1.botX + 10} 95" stroke="#94a3b8" stroke-width="1.6" marker-end="url(#sl-sub)"/>
    <text x="${s1.botX}" y="97" fill="#5eead4" font-size="8.5" font-weight="700" text-anchor="middle" opacity=".7">1</text>
    <text x="${s2.botX}" y="97" fill="#cbd5e1" font-size="8.5" font-weight="700" text-anchor="middle">2</text>
    <text x="${s3.botX}" y="97" fill="#cbd5e1" font-size="8.5" font-weight="700" text-anchor="middle">3</text>
    <text x="${s4.botX}" y="97" fill="#5eead4" font-size="8.5" font-weight="700" text-anchor="middle">1</text>
    <text x="120" y="110" fill="#5eead4" font-size="9.5" font-weight="600" text-anchor="middle">${t().rules.slideDia}</text>
    <text x="120" y="121" fill="#94a3b8" font-size="8.6" text-anchor="middle">${t().rules.slideDiaWrap}</text>
  </svg>`;
}

function svgLines(): string {
  const p = makeProj(86, 68, 13.8, 7.1, 14.4);
  const line = (a: P3, b: P3, color: string): string => {
    const mid: P3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const [x1, y1] = p(a), [xm, ym] = p(mid), [x2, y2] = p(b);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="3.2" stroke-linecap="round"/>`
      + [[x1, y1], [xm, ym], [x2, y2]].map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="4.8" fill="${color}" stroke="#f8fafc" stroke-width=".9"/>`).join('');
  };
  return `<svg class="dia" viewBox="0 0 172 122" role="img" aria-label="${t().rules.linesAria}">
    ${isoGridCube3(p, {
      topFill: 'rgba(38,49,70,.36)',
      leftFill: 'rgba(26,35,50,.4)',
      rightFill: 'rgba(20,26,39,.46)',
      gridStroke: 'rgba(156,176,206,.32)',
      outerStroke: 'rgba(194,210,234,.56)',
      backEdges: true,
    })}
    ${line([0.5, 2.5, 2.5], [2.5, 2.5, 2.5], '#4a8ef7')}
    ${line([2.5, 0.5, 2.5], [2.5, 2.5, 0.5], '#eb546b')}
    ${line([0.5, 2.5, 0.5], [2.5, 0.5, 2.5], '#a78bfa')}
  </svg>`;
}

// ── Rules Window ─────────────────────────────────────────────────────────────

export const RULE_TAB_IDS = ['quick', 'ops', 'win', 'modes', 'keys'] as const;
export type RuleTabId = (typeof RULE_TAB_IDS)[number];

const QUICK_STEPS_ORDER: readonly StepKind[] = ['place', 'rotate', 'check'];

export function rulesHTML(): string {
  const R = t().rules;
  const tabs = RULE_TAB_IDS.map((id, i) =>
    `<button type="button" class="rules-tab${i === 0 ? ' on' : ''}" role="tab" id="rtab-${id}" aria-selected="${i === 0}" aria-controls="rpanel-${id}" data-tab="${id}" tabindex="${i === 0 ? '0' : '-1'}">${R.tabs[i]}</button>`
  ).join('');

  const quickRows = R.quickSteps.map(([badge, title, body], i) => {
    const step = QUICK_STEPS_ORDER[i] ?? 'place';
    const isCheck = step === 'check';
    return `
      <li class="v2-item${isCheck ? ' check' : ''}">
        <div class="v2-rail"><span class="v2-dot">${badge}</span></div>
        <div class="v2-art roomy">${svgBasicDiagram(step)}</div>
        <div class="v2-txt"><b>${title}</b><p>${body}</p></div>
      </li>`;
  }).join('');

  const quickLinks = R.quickLinks.map(([to, label]) =>
    `<button type="button" class="qs-jump" data-jump="${to}"><span>${label}</span><span class="qs-arr" aria-hidden="true">→</span></button>`
  ).join('');

  const pointerRows = R.pointerRows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
  const keyRows = R.keyRows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');

  return `
  <div class="rules-shell">
    <div class="rules-tabs" role="tablist" aria-label="${R.tabAria}">${tabs}</div>
    <div class="rules-win">
      <section class="rules-panel" id="rpanel-quick" role="tabpanel" aria-labelledby="rtab-quick" data-panel="quick">
        <ol class="v2-tl roomy">${quickRows}</ol>
        <div class="qs-more">
          <div class="qs-more-lbl">${R.quickMore}</div>
          <div class="qs-jumps">${quickLinks}</div>
        </div>
      </section>

      <section class="rules-panel" id="rpanel-ops" role="tabpanel" aria-labelledby="rtab-ops" data-panel="ops" hidden>
        <p class="lead-p">${R.opsLead}</p>
        <div class="dia-row">
          <figure>
            <div class="dia-head">${R.rotateTitle}</div>
            ${svgRotate()}
            <figcaption>${R.rotateText}</figcaption>
          </figure>
          <figure>
            <div class="dia-head">${R.slideTitle}</div>
            ${svgSlide()}
            <figcaption>${R.slideText}</figcaption>
          </figure>
        </div>
        <div class="rules-callout">
          <p>${R.opsPreview}</p>
          <p>${R.opsCancel}</p>
        </div>
      </section>

      <section class="rules-panel" id="rpanel-win" role="tabpanel" aria-labelledby="rtab-win" data-panel="win" hidden>
        <div class="rule-split">
          <p class="lead-p">${R.winLead}</p>
          <figure>${svgLines()}<figcaption class="line-leg"><span><i style="color:#4a8ef7">■</i>${R.lineStraight}</span><span><i style="color:#eb546b">■</i>${R.lineFace}</span><span><i style="color:#a78bfa">■</i>${R.lineSpace}</span></figcaption></figure>
        </div>
        <ul class="cards3">
          <li class="c-check"><b>${R.cardCheck}</b>${R.cardCheckText}</li>
          <li class="c-win"><b>${R.cardWin}</b>${R.cardWinText}</li>
          <li class="c-lose"><b>${R.cardLose}</b>${R.cardLoseText}</li>
        </ul>
        <details class="rules-detail">
          <summary>${R.detailSummary}</summary>
          <div class="rules-detail-body">
            <p>${R.winNote}</p>
            <p>${R.mateNote}</p>
          </div>
        </details>
      </section>

      <section class="rules-panel" id="rpanel-modes" role="tabpanel" aria-labelledby="rtab-modes" data-panel="modes" hidden>
        <div class="rules-cards2">
          <article class="rules-card">
            <h3>${R.cpuTitle}</h3>
            <p>${R.cpuText}</p>
            <p class="note">${R.cpuNote}</p>
          </article>
          <article class="rules-card">
            <h3>${R.clockTitle}</h3>
            <p>${R.cpuClock}</p>
            <p class="note">${R.modesNote}</p>
          </article>
        </div>
      </section>

      <section class="rules-panel" id="rpanel-keys" role="tabpanel" aria-labelledby="rtab-keys" data-panel="keys" hidden>
        <div class="keys-groups">
          <div class="keys-card">
            <h3>${R.keysPointerTitle}</h3>
            <table class="keys">${pointerRows}</table>
          </div>
          <div class="keys-card">
            <h3>${R.keysKeyboardTitle}</h3>
            <table class="keys">${keyRows}</table>
          </div>
        </div>
      </section>
    </div>
  </div>`;
}
