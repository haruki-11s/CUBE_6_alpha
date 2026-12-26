import type { GameState, Player } from '../core/types';
import type { CpuLevel } from '../core/ai';
import { autoName, newRoomCode, rankByWins, rankingPeriod, RANKING_SIZE, ROOM_CODE_TTL_MS, type RankingKind } from '../core/online';
import { Match, type Seat, type Send } from '../core/match';
import type { GameOut, Turn } from '../core/protocol';
import { CpuClient } from './cpu';
import {
  dispatch, NetError, sleep,
  type GameLink, type JoinResult, type LinkEvents, type MatchFound, type NetErrorCode, type OnlineProfile, type OnlineService,
  type RankingData,
} from './onlineApi';
import { storageKey } from './storage';
import { other } from './theme';

/*
 * Development builds only: a stand-in for the server. It runs the server's own rules in the page
 * (src/core/match.ts) with the CPU as the opponent, so the online screens can be tried without a
 * server. Released builds do not contain it.
 */

/** Knobs for trying the screens without a server (dev builds: `window.__cube6.net`). */
export const previewConfig = {
  /** How long a random match takes to find someone. */
  matchDelayMs: 3200,
  /** How long until someone enters a code you made. */
  joinDelayMs: 7000,
  /** false: nobody enters your code (to look at the waiting screen). */
  autoJoin: true,
  /** The next request fails like this (then it is cleared). */
  failNext: null as NetErrorCode | null,
  /** Your opponent has left: a rematch is refused. */
  opponentLeft: false,
  /** Your side in the next match (null: drawn at random, as on the server). */
  mySide: null as Player | null,
};

/** The strength the stand-in opponent plays at. */
const STAND_IN_LEVEL: CpuLevel = 3;
const PREVIEW_KEY = storageKey('cube6-online-preview');

/** A small seeded generator, so a stand-in ranking stays the same for the whole period. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

interface Stored {
  name: string;
  /** Ranked wins per period ("daily:<start>" / "weekly:<start>"). */
  wins: Record<string, number>;
}

/**
 * A game room in the page: the server's rules (Match), the CPU as the opponent, and a
 * little delay each way, as over a network. Dev hooks can drop either connection.
 */
export class PreviewLink implements GameLink {
  private h: Partial<LinkEvents> = {};
  private readonly m: Match;
  private readonly cpu = new CpuClient();
  private readonly timer: number;
  private thinking = false;
  /** You mated the stand-in: it looks at the board until then, and accepts. */
  private acceptAt = 0;
  private selfDown = false;
  private outbox: Array<(now: number) => Send[]> = [];
  private closed = false;

  constructor(private readonly svc: PreviewService, found: MatchFound) {
    const now = Date.now();
    const seats = { [found.me]: { id: 'me', name: svc.profile()?.name ?? '' }, [other(found.me)]: { id: 'opp', name: found.opponent } } as Record<Player, Seat>;
    this.m = Match.create({ room: found.room, kind: found.kind, code: found.code, seats, now });
    this.deliver(this.m.back(this.opp, now));
    this.deliver(this.m.back(this.me, now));
    this.timer = window.setInterval(() => this.tick(), 200);
  }

  /** Your side now (a rematch swaps them). */
  private get me(): Player { return this.m.sideOf('me') ?? 'O'; }
  private get opp(): Player { return other(this.me); }

  on(h: Partial<LinkEvents>): void {
    this.h = h;
    if (this.selfDown && !this.closed) h.connection?.(false);
  }
  turn(ply: number, t: Turn): void { this.act(now => this.m.turn(this.me, ply, t.step1, t.cube, now)); }
  resign(): void { this.act(now => this.m.resign(this.me, now)); }
  playOn(): void { this.act(now => this.m.playOn(this.me, now)); }
  accept(): void { this.act(now => this.m.accept(this.me, now)); }
  rematch(): void { this.act(now => this.m.rematch(this.me, now)); }
  withdraw(): void { this.act(() => this.m.withdraw(this.me)); }
  sync(): void { this.act(now => [{ to: this.me, msg: this.m.snapshot(this.me, now) }]); }

  leave(): void {
    if (this.closed) return;
    if (!this.selfDown) this.deliver(this.m.leave(this.me, Date.now()));
    this.close();
  }

  // ── dev hooks ──
  /** A connection drops (true) or comes back (false). */
  debugDrop(who: 'opp' | 'self', on: boolean): void {
    if (this.closed) return;
    const now = Date.now();
    if (who === 'opp') { this.deliver(on ? this.m.drop(this.opp, now) : this.m.back(this.opp, now)); return; }
    if (on === this.selfDown) return;
    if (on) {
      this.deliver(this.m.drop(this.me, now));
      this.selfDown = true;
      setTimeout(() => this.h.connection?.(false), 0);
      return;
    }
    this.selfDown = false;
    this.h.connection?.(true);
    this.deliver(this.m.back(this.me, now));
    const queued = this.outbox;
    this.outbox = [];
    for (const f of queued) this.act(f);
  }
  debugResign(): void { if (!this.closed) this.deliver(this.m.resign(this.opp, Date.now())); }
  /** Puts a position into the game (the page shows it itself). */
  debugLoad(state: GameState): void { this.m.d.state = state; this.m.d.turns = []; }

  /** What you send reaches the room a moment later (or after the connection comes back). */
  private act(f: (now: number) => Send[]): void {
    if (this.closed) return;
    if (this.selfDown) { this.outbox.push(f); return; }
    setTimeout(() => { if (!this.closed && !this.selfDown) this.deliver(f(Date.now())); }, 40);
  }

  private deliver(out: Send[]): void {
    for (const s of out) {
      if (s.to !== this.me) this.opponentHears(s.msg);
      if (s.to === this.opp || this.selfDown) continue;
      const msg = s.msg;
      setTimeout(() => { if (!this.closed) dispatch(this.h, msg); }, 40);
    }
    const r = this.m.takeReport();
    if (r?.winner && r.kind === 'random' && r.seats[r.winner].id === 'me') this.svc.addWin();
    this.m.takeJudgeReport();
  }

  private opponentHears(msg: GameOut): void {
    if (msg.t !== 'rematch') return;
    // you asked for a rematch: the stand-in agrees after a moment (or has left)
    setTimeout(() => {
      if (this.closed) return;
      const now = Date.now();
      this.deliver(previewConfig.opponentLeft ? this.m.leave(this.opp, now) : this.m.rematch(this.opp, now));
    }, 1800);
  }

  private tick(): void {
    if (this.closed) return;
    const now = Date.now();
    this.deliver(this.m.tick(now));
    const d = this.m.d;
    if (d.phase === 'play' && d.state.current === this.opp && !this.thinking && !d.dropUntil[this.opp] && now >= d.turnStart) {
      void this.play();
    }
    if (d.phase === 'review' && d.state.current === this.opp) {
      if (!this.acceptAt) this.acceptAt = now + 2500 + Math.random() * 3500;
      else if (now >= this.acceptAt) { this.acceptAt = 0; this.deliver(this.m.accept(this.opp, now)); }
    } else {
      this.acceptAt = 0;
    }
  }

  /** The stand-in's turn, at a person's pace. */
  private async play(): Promise<void> {
    this.thinking = true;
    const g = this.m.d.state;
    const [decision] = await Promise.all([
      this.cpu.think(g, STAND_IN_LEVEL, false),
      sleep(900 + Math.random() * 2200),
    ]);
    this.thinking = false;
    const d = this.m.d;
    // the game moved on meanwhile (降参, time, a dropped connection)
    if (this.closed || !decision?.step1 || d.phase !== 'play' || d.state !== g || d.dropUntil[this.opp]) return;
    this.deliver(this.m.turn(this.opp, g.ply, decision.step1, decision.cube, Date.now()));
  }

  private close(): void {
    this.closed = true;
    window.clearInterval(this.timer);
    this.cpu.dispose();
  }
}

export class PreviewService implements OnlineService {
  /** The room in play (for the dev hooks). */
  current: PreviewLink | null = null;

  available(): boolean { return true; }

  profile(): OnlineProfile | null {
    const s = this.load();
    return s ? { name: s.name } : null;
  }

  async register(): Promise<OnlineProfile> {
    await this.request(700);
    const s: Stored = { name: autoName(Math.floor(Math.random() * 100_000)), wins: {} };
    this.save(s);
    return { name: s.name };
  }

  async deleteData(): Promise<void> {
    await this.request(500);
    try { localStorage.removeItem(PREVIEW_KEY); } catch { /* ignore */ }
  }

  async ranking(kind: RankingKind): Promise<RankingData> {
    await this.request(450);
    const { start, end } = rankingPeriod(kind, Date.now());
    const rand = seeded(Math.floor(start / 60_000) + (kind === 'weekly' ? 7 : 1));
    const daily = kind === 'daily';
    const others = Array.from({ length: daily ? 46 : 160 }, () => ({
      name: autoName(Math.floor(rand() * 100_000)),
      wins: 1 + Math.floor(Math.pow(rand(), 2.2) * (daily ? 16 : 64)),
      me: false,
    }));
    const s = this.load();
    // made-up wins so far this period, plus the stand-in games you won
    const myWins = s ? (daily ? 11 : 2) + (s.wins[`${kind}:${start}`] ?? 0) : 0;
    const all = s && myWins > 0 ? [...others, { name: s.name, wins: myWins, me: true }] : others;
    const ranked = rankByWins(all);
    const mine = ranked.find(r => r.me);
    return {
      kind, start, end,
      rows: ranked.slice(0, RANKING_SIZE),
      mine: mine ? { rank: mine.rank, wins: mine.wins } : null,
    };
  }

  async findRandom(signal: AbortSignal): Promise<MatchFound> {
    await this.request(previewConfig.matchDelayMs, signal);
    return this.found('random', null);
  }

  async createRoom(signal: AbortSignal): Promise<{ code: string; expiresAt: number }> {
    await this.request(400, signal);
    return { code: newRoomCode(), expiresAt: Date.now() + ROOM_CODE_TTL_MS };
  }

  async waitRoom(code: string, expiresAt: number, signal: AbortSignal): Promise<MatchFound | null> {
    const left = expiresAt - Date.now();
    if (!previewConfig.autoJoin || previewConfig.joinDelayMs >= left) {
      await sleep(left, signal);
      return null;
    }
    await sleep(previewConfig.joinDelayMs, signal);
    return this.found('code', code);
  }

  async joinRoom(code: string, signal: AbortSignal): Promise<JoinResult> {
    await this.request(900, signal);
    return code === '000000' ? 'nocode' : this.found('code', code);
  }

  connect(found: MatchFound): GameLink {
    this.current = new PreviewLink(this, found);
    return this.current;
  }

  /** You won a random match against the stand-in: it counts in the made-up rankings. */
  addWin(): void {
    const s = this.load();
    if (!s) return;
    const now = Date.now();
    for (const kind of ['daily', 'weekly'] as const) {
      const k = `${kind}:${rankingPeriod(kind, now).start}`;
      s.wins[k] = (s.wins[k] ?? 0) + 1;
    }
    this.save(s);
  }

  private found(kind: MatchFound['kind'], code: string | null): MatchFound {
    const me: Player = previewConfig.mySide ?? (Math.random() < 0.5 ? 'O' : 'X');
    return { kind, opponent: autoName(Math.floor(Math.random() * 100_000)), me, code, room: `preview-${Date.now()}` };
  }

  /** A round trip to the "server", which can be told to fail once. */
  private async request(ms: number, signal?: AbortSignal): Promise<void> {
    const fail = previewConfig.failNext;
    if (fail) {
      previewConfig.failNext = null;
      await sleep(600, signal);
      throw new NetError(fail, fail === 'paused' ? rankingPeriod('daily', Date.now()).end : null);
    }
    await sleep(ms, signal);
  }

  private load(): Stored | null {
    try {
      const v = JSON.parse(localStorage.getItem(PREVIEW_KEY) ?? 'null') as Partial<Stored> | null;
      if (!v || typeof v.name !== 'string') return null;
      return { name: v.name, wins: typeof v.wins === 'object' && v.wins ? v.wins : {} };
    } catch {
      return null;
    }
  }

  private save(s: Stored): void {
    try { localStorage.setItem(PREVIEW_KEY, JSON.stringify(s)); } catch { /* quota / private mode */ }
  }
}
