import type { Axis, CubeMove, Lang, Player, Step1Action } from './types';
import { fromIndex } from './board';

export function playerSymbol(p: Player): string {
  return p === 'O' ? '〇' : '×';
}

export function cellName(i: number): string {
  const [x, y, z] = fromIndex(i);
  return `(${x + 1},${y + 1},${z + 1})`;
}

const LAYER_HINT: Record<Lang, Record<Axis, readonly [string, string, string]>> = {
  ja: {
    X: ['x=1 側', 'x 中央', 'x=3 側'],
    Y: ['下層', '中層', '上層'],
    Z: ['z=1 側', 'z 中央', 'z=3 側'],
  },
  en: {
    X: ['x=1 side', 'x middle', 'x=3 side'],
    Y: ['bottom', 'middle', 'top'],
    Z: ['z=1 side', 'z middle', 'z=3 side'],
  },
};

export function layerHint(axis: Axis, layer: number, lang: Lang = 'ja'): string {
  return LAYER_HINT[lang][axis][layer] ?? '';
}

/** Long, human readable description (used in the panel and tooltips). */
export function describeMove(m: CubeMove, lang: Lang = 'ja'): string {
  const hint = m.kind === 'rotate' ? layerHint(m.axis, m.layer, lang) : '';
  const n = m.kind === 'rotate' ? m.layer + 1 : 0;
  if (lang === 'en') {
    if (m.kind === 'rotate') {
      return `Rotate ${m.axis} layer ${n} (${hint}) ${m.dir === 'CCW' ? '↺ counterclockwise' : '↻ clockwise'}`;
    }
    return `Slide along ${m.axis}, one cell in the ${m.dir === 'forward' ? '−' : '+'} direction`;
  }
  if (m.kind === 'rotate') {
    const d = m.dir === 'CCW' ? '↺ 左回り' : '↻ 右回り';
    return `回転 ${m.axis}軸・層${n}（${hint}）${d}`;
  }
  return `繰越 ${m.axis}軸 ${m.dir === 'forward' ? '−方向' : '＋方向'}へ1マス`;
}

/** Compact notation for the move log, e.g. "X2↺" or "Z+". */
export function shortMove(m: CubeMove): string {
  if (m.kind === 'rotate') return `${m.axis}${m.layer + 1}${m.dir === 'CCW' ? '↺' : '↻'}`;
  return `${m.axis}${m.dir === 'forward' ? '−' : '+'}`;
}

export function describeStep1(a: Step1Action, lang: Lang = 'ja'): string {
  const [place, move] = lang === 'en' ? ['Place', 'Move'] : ['配置', '移動'];
  return a.kind === 'place'
    ? `${place} ${cellName(a.index)}`
    : `${move} ${cellName(a.from)}→${cellName(a.to)}`;
}
