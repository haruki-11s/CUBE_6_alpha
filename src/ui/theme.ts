import type { Axis, Player } from '../core/types';

export interface PlayerTheme {
  hex: number;       // main colour (3D)
  light: number;     // highlight / ghost colour (3D)
  glow: number;      // additive glow colour (3D)
  css: string;
  cssLight: string;
  label: string;     // 〇（青） / ×（赤）
  symbol: string;    // 〇 / ×
  glyph: string;     // ○ / × (drawn glyph)
}

export const PLAYER_COLORS: Readonly<Record<Player, PlayerTheme>> = {
  O: { hex: 0x3b82f6, light: 0x7cb3ff, glow: 0x2563eb, css: '#4a8ef7', cssLight: '#7cb3ff', label: '〇（青）', symbol: '〇', glyph: '○' },
  X: { hex: 0xe54861, light: 0xff8095, glow: 0xc82d47, css: '#eb546b', cssLight: '#ff8095', label: '×（赤）', symbol: '×', glyph: '×' },
};

/** Axis colours: calm architectural tones for a slate tabletop, distinct from O/X pieces and amber 王手. */
export const AXIS_COLORS: Readonly<Record<Axis, { hex: number; css: string }>> = {
  X: { hex: 0x28b5a6, css: '#28b5a6' }, // brushed verdigris teal
  Y: { hex: 0xe5955a, css: '#e5955a' }, // brushed warm copper-orange
  Z: { hex: 0x9e86f7, css: '#9e86f7' }, // muted twilight iris
};

export const other = (p: Player): Player => (p === 'O' ? 'X' : 'O');

export const APP_VERSION = '1.7.0';
