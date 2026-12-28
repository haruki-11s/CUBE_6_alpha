// Where the full-screen buttons are offered: phones and tablets whose browser can give a page the whole screen.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canGoFull } from '../src/ui/fullscreen';

/** A browser: what its document and its page can do, and whether a finger is the main pointer. */
function browser(doc: object, page: object, finger: boolean): void {
  vi.stubGlobal('document', { ...doc, documentElement: page });
  vi.stubGlobal('window', { matchMedia: (q: string) => ({ matches: q === '(pointer: coarse)' && finger }) });
}
const go = (): void => undefined;

describe('full screen', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is offered on Android and on iPads, old ones too', () => {
    browser({ fullscreenEnabled: true }, { requestFullscreen: go }, true);
    expect(canGoFull()).toBe(true);
    browser({ webkitFullscreenEnabled: true }, { webkitRequestFullscreen: go }, true);
    expect(canGoFull()).toBe(true);
  });

  it('is not offered on iPhones, where a page can not be full screen', () => {
    browser({}, {}, true);
    expect(canGoFull()).toBe(false);
  });

  it('is not offered inside an app that does not allow it', () => {
    browser({ fullscreenEnabled: false }, { requestFullscreen: go }, true);
    expect(canGoFull()).toBe(false);
  });

  it('is not offered on a PC with a mouse', () => {
    browser({ fullscreenEnabled: true }, { requestFullscreen: go }, false);
    expect(canGoFull()).toBe(false);
  });
});
