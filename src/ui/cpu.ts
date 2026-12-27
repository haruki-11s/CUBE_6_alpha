import { chooseMove, type AiDecision, type CpuLevel } from '../core/ai';
import type { GameState } from '../core/types';

interface Pending {
  state: GameState;
  level: CpuLevel;
  step1Done: boolean;
  resolve: (d: AiDecision | null) => void;
  /** The best move so far of a search still going on. */
  best: AiDecision | null;
  /** No time is left: `best` will do, as soon as there is one. */
  hurried: boolean;
}

/**
 * Asks the CPU for a move. Uses a Web Worker when available (falls back to
 * the main thread). `cancel()` drops pending answers and stops a long search;
 * `hurry()` stops it as well, but takes the best move found so far.
 */
export class CpuClient {
  private worker: Worker | null = null;
  private broken = false;
  private seq = 0;
  private readonly pending = new Map<number, Pending>();

  think(state: GameState, level: CpuLevel, step1Done: boolean): Promise<AiDecision | null> {
    const id = ++this.seq;
    return new Promise(resolve => {
      const req: Pending = { state, level, step1Done, resolve, best: null, hurried: false };
      const w = this.getWorker();
      if (!w) {
        this.runLocal(id, req);
        return;
      }
      this.pending.set(id, req);
      w.postMessage({ id, state, level, opts: { step1Done } });
    });
  }

  /** The CPU's time is up: it answers now. (On the main thread a search cannot be interrupted: there it ends by itself.) */
  hurry(): void {
    for (const [id, p] of this.pending) {
      p.hurried = true;
      this.answerHurried(id, p);
    }
  }

  private answerHurried(id: number, p: Pending): void {
    if (!p.hurried || !p.best) return;
    this.pending.delete(id);
    this.stopWorker(); // it would go on searching
    p.resolve(p.best);
  }

  cancel(): void {
    this.seq++;
    const busy = this.pending.size > 0;
    for (const p of this.pending.values()) p.resolve(null);
    this.pending.clear();
    if (busy) this.stopWorker(); // a deep search could run for seconds
  }

  dispose(): void {
    this.cancel();
    this.stopWorker();
  }

  private stopWorker(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  private runLocal(id: number, req: Pending): void {
    // let the "thinking" UI paint first
    setTimeout(() => {
      if (id !== this.seq) { req.resolve(null); return; }
      try {
        req.resolve(chooseMove(req.state, req.level, { step1Done: req.step1Done }));
      } catch {
        req.resolve(null);
      }
    }, 30);
  }

  private getWorker(): Worker | null {
    if (this.broken || typeof Worker === 'undefined') return null;
    if (this.worker) return this.worker;
    try {
      const w = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<{ id: number; best?: AiDecision; decision?: AiDecision }>) => {
        const p = this.pending.get(e.data.id);
        if (!p) return;
        if (e.data.best) {
          p.best = e.data.best;
          this.answerHurried(e.data.id, p);
          return;
        }
        this.pending.delete(e.data.id);
        if (e.data.decision) p.resolve(e.data.decision);
        else this.runLocal(e.data.id, p);
      };
      w.onerror = ev => {
        ev.preventDefault();
        this.broken = true;
        w.terminate();
        this.worker = null;
        const waiting = [...this.pending.entries()];
        this.pending.clear();
        for (const [id, p] of waiting) this.runLocal(id, p);
      };
      this.worker = w;
      return w;
    } catch {
      this.broken = true;
      return null;
    }
  }
}
