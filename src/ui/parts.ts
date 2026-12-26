import type { CpuLevel } from '../core/ai';

/*
 * Small pieces that several screens share, written once.
 */

/** Three moving dots: someone is thinking, or something is on its way. */
export const thinkDots = '<span class="think-dots" aria-hidden="true"><i></i><i></i><i></i></span>';

/** The six-part strength bar of a CPU level. */
export function levelMeter(level: CpuLevel): string {
  const bars = Array.from({ length: 6 }, (_, i) => `<i class="${i < level ? 'on' : ''}"></i>`).join('');
  return `<span class="lv-meter" aria-hidden="true">${bars}</span>`;
}

/** The buttons of a choice (they go in a `role="radiogroup"`). `cur` is the one chosen now. */
export function choiceButtons<T extends string>(options: readonly (readonly [value: T, label: string])[], cur: T): string {
  return options.map(([v, label]) =>
    `<button type="button" role="radio" data-v="${v}" aria-checked="${v === cur}">${label}</button>`).join('');
}

/** Makes a choice work: the pressed button becomes the chosen one, and `pick` hears its value. */
export function onChoice(group: Element, pick: (value: string) => void): void {
  const buttons = group.querySelectorAll<HTMLButtonElement>('[role="radio"]');
  buttons.forEach(b => b.addEventListener('click', () => {
    buttons.forEach(x => x.setAttribute('aria-checked', String(x === b)));
    pick(b.dataset['v'] ?? '');
  }));
}

/** A length of time as minutes and seconds ("3:05"). */
export function fmtTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
