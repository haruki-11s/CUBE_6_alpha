import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings, loadSettings, saveSettings } from '../src/ui/settings';

const KEY = 'cube6-settings';

describe('settings', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('starts with both help windows and auto-scroll on', () => {
    expect(defaultSettings()).toMatchObject({ showStep1Help: true, showStep2Help: true, autoScroll: true });
    expect(loadSettings()).toEqual(defaultSettings());
  });

  it('keeps the help windows ① and ② apart', () => {
    saveSettings({ ...defaultSettings(), showStep1Help: false });
    expect(loadSettings()).toMatchObject({ showStep1Help: false, showStep2Help: true });
    saveSettings({ ...defaultSettings(), showStep2Help: false });
    expect(loadSettings()).toMatchObject({ showStep1Help: true, showStep2Help: false });
  });

  it('remembers that auto-scroll was switched off', () => {
    saveSettings({ ...defaultSettings(), autoScroll: false });
    expect(loadSettings().autoScroll).toBe(false);
  });

  it('gives settings saved by an older version the new ones, and keeps the rest', () => {
    store.set(KEY, JSON.stringify({ sound: false, volume: 0.3, showHints: false, lang: 'en' }));
    expect(loadSettings()).toEqual({ ...defaultSettings(), sound: false, volume: 0.3, showHints: false, lang: 'en' });
  });

  it('ignores values of the wrong kind', () => {
    store.set(KEY, JSON.stringify({ autoScroll: 'no', showStep1Help: 0, showStep2Help: null }));
    expect(loadSettings()).toMatchObject({ autoScroll: true, showStep1Help: true, showStep2Help: true });
    store.set(KEY, '{broken');
    expect(loadSettings()).toEqual(defaultSettings());
  });
});
