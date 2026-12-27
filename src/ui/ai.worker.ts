// Runs the CPU search off the main thread so the 3D view stays smooth. It answers with the decision; during a long
// search, the best move so far is sent ahead (`best`).
import { chooseMove, type AiOptions, type CpuLevel } from '../core/ai';
import type { GameState } from '../core/types';

interface Request { id: number; state: GameState; level: CpuLevel; opts: AiOptions }

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<Request>) => void) | null;
  postMessage(message: unknown): void;
};

ctx.onmessage = e => {
  const { id, state, level, opts } = e.data;
  try {
    ctx.postMessage({ id, decision: chooseMove(state, level, { ...opts, onBest: best => ctx.postMessage({ id, best }) }) });
  } catch (err) {
    ctx.postMessage({ id, error: String(err) });
  }
};
