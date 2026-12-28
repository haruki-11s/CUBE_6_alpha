// Which windows get the phone layout is written in four places: the media queries of three stylesheets, and layout.ts.
// If one of them were changed alone, a window could get the parts of one layout with the styles of the other.
import { describe, expect, it } from 'vitest';
import pcCss from '../src/styles/pc.css?raw';
import landscapeCss from '../src/styles/phone-landscape.css?raw';
import playCss from '../src/styles/phone-play.css?raw';
import { PHONE } from '../src/ui/play/layout';

interface Win { w: number; h: number; dw: number; dh: number; pointer: 'coarse' | 'fine' | 'none' }

/** The media query of the first block of a stylesheet, as a list of its lines. */
const queryOf = (css: string): string[] => split(css.replace(/\/\*[\s\S]*?\*\//g, '').match(/@media([^{]+)\{/)?.[1] ?? '');
const split = (query: string): string[] => query.split(',').map(q => q.trim().replace(/\s+/g, ' '));

/** What a browser answers, for the few conditions these queries use. */
const matches = (query: string[], v: Win): boolean => query.some(line => line.split(' and ').every(c => {
  const m = c.match(/^\((min|max)-(device-)?(width|height): (\d+)px\)$/);
  if (m) {
    const have = m[2] ? (m[3] === 'width' ? v.dw : v.dh) : m[3] === 'width' ? v.w : v.h;
    return m[1] === 'min' ? have >= Number(m[4]) : have <= Number(m[4]);
  }
  const p = c.match(/^\(pointer: (coarse|fine|none)\)$/);
  if (!p) throw new Error(`condition not known here: ${c}`);
  return p[1] === v.pointer;
}));

const [upright, ...sideways] = split(PHONE);
const phone = (v: Win): boolean => matches(split(PHONE), v);

describe('the border between the phone and the PC layout', () => {
  it('is the same in the stylesheets and in layout.ts', () => {
    expect(upright).toBe('(max-width: 760px)');
    expect(sideways).toHaveLength(2);
    expect(queryOf(playCss)).toEqual([upright, ...sideways]);
    expect(queryOf(landscapeCss)).toEqual(sideways);
  });

  it('leaves no window without a layout, and gives none to both', () => {
    const pc = queryOf(pcCss);
    for (const w of [320, 500, 501, 667, 760, 761, 844, 1024, 1100, 1101, 1920]) {
      for (const h of [256, 340, 500, 501, 900]) {
        for (const [dw, dh] of [[w, h + 60], [h + 60, w], [w, 599], [w, 600], [599, w], [600, w], [1920, 1080]]) {
          for (const pointer of ['coarse', 'fine', 'none'] as const) {
            const v = { w, h, dw, dh, pointer };
            expect(matches(pc, v), JSON.stringify(v)).toBe(!phone(v));
          }
        }
      }
    }
  });

  it('has phones held sideways on the phone side, whichever way the device tells its size, and tablets and PCs on the other', () => {
    expect(phone({ w: 844, h: 340, dw: 390, dh: 844, pointer: 'coarse' })).toBe(true); // iPhone: the size as it is upright
    expect(phone({ w: 915, h: 360, dw: 915, dh: 412, pointer: 'coarse' })).toBe(true); // Android: the size as it is held
    expect(phone({ w: 1133, h: 640, dw: 744, dh: 1133, pointer: 'coarse' })).toBe(false); // iPad mini
    expect(phone({ w: 1024, h: 472, dw: 1024, dh: 600, pointer: 'coarse' })).toBe(false); // a small tablet
    expect(phone({ w: 900, h: 420, dw: 1920, dh: 1080, pointer: 'fine' })).toBe(false); // a low window on a PC
  });
});
