// The CPU's answers as the game asks for them (src/ui/cpu.ts), and what is shown of its turn cut short (src/ui/tween.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiDecision } from '../src/core/ai';
import { initialGameState } from '../src/core/game';
import { CpuClient } from '../src/ui/cpu';
import { cancelCpu, hurryCpu } from '../src/ui/play/opponent';
import { setCpuActing } from '../src/ui/play/session';
import { isRushing, rush, wait } from '../src/ui/tween';

/** Stands in for the search's worker: the test says what it sends. */
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  asked: { id: number; opts: unknown }[] = [];
  stopped = false;
  constructor() { FakeWorker.all.push(this); }
  postMessage(m: { id: number; opts: unknown }): void { this.asked.push(m); }
  terminate(): void { this.stopped = true; }
  send(data: object): void { this.onmessage?.({ data: { id: this.asked[this.asked.length - 1].id, ...data } }); }
}
const move = (index: number): AiDecision => ({
  step1: { kind: 'place', index }, cube: { kind: 'slide', axis: 'X', dir: 'forward' }, info: { depth: 1, nodes: 0, ms: 0, score: 0 },
});
/** What a promise has come to so far. */
async function now<T>(p: Promise<T>): Promise<T | 'waiting'> {
  return Promise.race([p, new Promise<'waiting'>(r => setTimeout(() => r('waiting'), 0))]);
}

describe('CpuClient', () => {
  let cpu: CpuClient;
  const think = () => cpu.think(initialGameState(), 6, false);
  beforeEach(() => {
    FakeWorker.all = [];
    vi.stubGlobal('Worker', FakeWorker);
    cpu = new CpuClient();
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('waits for the decision, whatever it hears meanwhile', async () => {
    const answer = think(), [worker] = FakeWorker.all;
    worker.send({ best: move(1) });
    worker.send({ best: move(2) });
    expect(await now(answer)).toBe('waiting');
    worker.send({ decision: move(3) });
    expect(await now(answer)).toEqual(move(3));
    expect(worker.stopped).toBe(false);
  });

  it('asks for the level’s own strength, with no other limit', () => {
    void think();
    expect(FakeWorker.all[0].asked[0]).toMatchObject({ level: 6, opts: { step1Done: false } });
    expect(FakeWorker.all[0].asked[0].opts).toEqual({ step1Done: false });
  });

  it('hurried, answers with the best move so far and ends the search', async () => {
    const answer = think(), [worker] = FakeWorker.all;
    worker.send({ best: move(1) });
    worker.send({ best: move(2) });
    cpu.hurry();
    expect(await now(answer)).toEqual(move(2));
    expect(worker.stopped).toBe(true);
    // the next turn is thought through as usual
    const next = think();
    expect(FakeWorker.all).toHaveLength(2);
    FakeWorker.all[1].send({ best: move(4) });
    expect(await now(next)).toBe('waiting');
    FakeWorker.all[1].send({ decision: move(5) });
    expect(await now(next)).toEqual(move(5));
  });

  it('hurried before there is one, answers with the first that comes', async () => {
    const best = think();
    cpu.hurry();
    cpu.hurry();
    expect(await now(best)).toBe('waiting');
    FakeWorker.all[0].send({ best: move(1) });
    expect(await now(best)).toEqual(move(1));
    const decided = think();
    cpu.hurry();
    FakeWorker.all[1].send({ decision: move(2) });
    expect(await now(decided)).toEqual(move(2));
  });

  it('has nothing to hurry when it was not asked', () => {
    cpu.hurry();
    void think();
    expect(FakeWorker.all).toHaveLength(1);
    expect(FakeWorker.all[0].stopped).toBe(false);
  });
});

describe('rush', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { rush(false); vi.useRealTimers(); });

  it('ends the waits that are running, and lets those that follow take no time', async () => {
    const ended: string[] = [];
    void wait(5000).then(() => ended.push('running'));
    await vi.advanceTimersByTimeAsync(100);
    expect(ended).toEqual([]);
    rush(true);
    void wait(5000).then(() => ended.push('next'));
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).toEqual(['running', 'next']);
    rush(false);
    expect(isRushing()).toBe(false);
    void wait(5000).then(() => ended.push('later'));
    await vi.advanceTimersByTimeAsync(4900);
    expect(ended).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(200);
    expect(ended).toEqual(['running', 'next', 'later']);
  });

  it('is for the CPU’s turn only, and ends when that turn is given up', () => {
    hurryCpu();
    expect(isRushing()).toBe(false);
    setCpuActing(true);
    hurryCpu();
    expect(isRushing()).toBe(true);
    cancelCpu(); // (the game is left, for example)
    expect(isRushing()).toBe(false);
  });
});
