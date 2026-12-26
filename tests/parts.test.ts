import { describe, it, expect } from 'vitest';
import { choiceButtons, levelMeter } from '../src/ui/parts';
import { HIDDEN_LEVEL, NORMAL_LEVELS, openLevels, type Progress } from '../src/ui/cpuProfile';

describe('CPU levels on offer', () => {
  const progress = (unlocked: boolean): Progress => ({ records: {} as Progress['records'], unlocked });

  it('says nothing of the hidden level until it is unlocked', () => {
    expect(openLevels(progress(false))).toEqual([1, 2, 3, 4, 5]);
    expect(openLevels(progress(true))).toEqual([...NORMAL_LEVELS, HIDDEN_LEVEL]);
  });
});

describe('shared screen parts', () => {
  it('fills the strength bar up to the level, out of six', () => {
    for (const l of [1, 4, 6] as const) {
      const bar = levelMeter(l);
      expect(bar.match(/<i class="on">/g)).toHaveLength(l);
      expect(bar.match(/<i /g)).toHaveLength(6);
    }
  });

  it('marks only the current choice as chosen', () => {
    const html = choiceButtons<'a' | 'b' | 'c'>([['a', 'A'], ['b', 'B'], ['c', 'C']], 'b');
    expect(html.match(/role="radio"/g)).toHaveLength(3);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(html).toContain('data-v="b" aria-checked="true">B<');
  });
});
