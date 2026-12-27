// The records of games against the CPU: a decided game is counted once, also when the page is closed before its result is shown.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialGameState } from '../src/core/game';
import type { CpuLevel } from '../src/core/ai';
import type { GameState, Player } from '../src/core/types';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

/** The page is opened (again): the game's code starts afresh, with what is in the storage. */
async function openPage() {
  vi.resetModules();
  const { countResult } = await import('../src/ui/play/flow');
  const result = await import('../src/ui/play/result');
  const { setMatch } = await import('../src/ui/play/session');
  const { loadProgress } = await import('../src/ui/cpuProfile');
  return {
    countResult,
    against: (level: CpuLevel, human: Player = 'O', undos = 0): void => setMatch({ mode: 'cpu', level, human, undos, clock: null }),
    forTwo: (): void => setMatch({ mode: 'local', undos: 0 }),
    record: (level: CpuLevel) => loadProgress().records[level],
    unlocked: () => loadProgress().unlocked,
    /** The result will say that level 6 was unlocked. */
    tellsUnlock: () => result.justUnlocked,
  };
}
const over = (status: GameState['status']): GameState => ({ ...initialGameState(), status });

describe('the result of a game against the CPU', () => {
  it('is counted once: when the deciding move is played, not again when the game ends on the screen', async () => {
    const page = await openPage();
    page.against(3);
    page.countResult(over('win:O'));
    page.countResult(over('win:O'));
    expect(page.record(3)).toEqual({ w: 1, l: 0, d: 0 });
  });

  it('is a win, a loss or a draw from your side', async () => {
    for (const [human, status, r] of [['O', 'win:X', 'l'], ['X', 'win:X', 'w'], ['X', 'win:O', 'l'], ['O', 'draw', 'd']] as const) {
      store.clear();
      const page = await openPage();
      page.against(2, human);
      page.countResult(over(status));
      expect(page.record(2), `${human} ${status}`).toEqual({ w: 0, l: 0, d: 0, [r]: 1 });
    }
  });

  it('of two people is not counted', async () => {
    const page = await openPage();
    page.forTwo();
    page.countResult(over('win:O'));
    expect(store.size).toBe(0);
  });

  it('is not counted again after the page was closed before it was shown; an unlocked level is still told', async () => {
    let page = await openPage();
    page.against(5);
    page.countResult(over('win:O'));
    expect(page.tellsUnlock()).toBe(true);
    page = await openPage();
    page.against(5);
    page.countResult(over('win:O'), true);
    expect(page.record(5)).toEqual({ w: 1, l: 0, d: 0 });
    expect(page.unlocked()).toBe(true);
    expect(page.tellsUnlock()).toBe(true);
    // a later win at that level unlocks nothing
    page = await openPage();
    page.against(5);
    page.countResult(over('win:O'));
    expect(page.tellsUnlock()).toBe(false);
    page = await openPage();
    page.against(5);
    page.countResult(over('win:O'), true);
    expect(page.record(5).w).toBe(2);
    expect(page.tellsUnlock()).toBe(false);
  });
});
