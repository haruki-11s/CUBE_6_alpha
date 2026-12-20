import { describe, expect, it } from 'vitest';
import { storageKey } from '../src/ui/storage';

describe('storageKey', () => {
  it('keeps the names players already have in the release build', () => {
    // the test run, like the release build, has no VITE_PREVIEW_PR
    expect(import.meta.env.VITE_PREVIEW_PR).toBeUndefined();
    expect(storageKey('cube6-save')).toBe('cube6-save');
    expect(storageKey('cube6-settings')).toBe('cube6-settings');
  });

  it('gives a pull request preview its own names', () => {
    expect(storageKey('cube6-save', '12')).toBe('pr12:cube6-save');
    expect(storageKey('cube6-cpu', '7')).toBe('pr7:cube6-cpu');
    expect(storageKey('cube6-save', '12')).not.toBe(storageKey('cube6-save', '13'));
  });
});
