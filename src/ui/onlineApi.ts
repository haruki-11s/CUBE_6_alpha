import type { Player } from '../core/types';
import type { RankingKind } from '../core/online';
import type { ClockSync, GameOut, GameSnapshot, MatchEnd, Turn } from '../core/protocol';

/*
 * What the game and an online service have to do with each other: what the game can ask of it
 * (OnlineService), and what it hears from a game room (LinkEvents). The service is the server
 * (online.ts), or its stand-in in development builds (onlineStandIn.ts).
 */

export interface OnlineProfile {
  /** The automatic name, e.g. PLAYER-48213. */
  name: string;
}

export interface MatchFound {
  kind: 'random' | 'code';
  /** The other player's automatic name. */
  opponent: string;
  /** Your side. 〇 always moves first, so this also says who starts. */
  me: Player;
  /** The 合言葉 of a code game. */
  code: string | null;
  /** The game room. */
  room: string;
}

export interface RankingRow {
  rank: number;
  name: string;
  wins: number;
  me: boolean;
}

export interface RankingData {
  kind: RankingKind;
  start: number;
  end: number;
  /** The top places (equal wins share a rank). */
  rows: RankingRow[];
  /** Your own place, also when it is below the list; null before your first win. */
  mine: { rank: number; wins: number } | null;
}

/** offline: the server cannot be reached · paused: online play is stopped for now · outdated: reload the page */
export type NetErrorCode = 'offline' | 'paused' | 'outdated';

export class NetError extends Error {
  constructor(readonly code: NetErrorCode, readonly resumeAt: number | null = null) {
    super(code);
    this.name = 'NetError';
  }
}

export const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

/** A turn as the room confirms it: yours (the echo) or your opponent's. */
export interface TurnMsg extends Turn {
  by: Player;
  ply: number;
  clock: ClockSync;
  /** 詰み: the mated player may check the board for this long. */
  review: number | null;
}
export interface EndMsg extends MatchEnd { clock: ClockSync }

/** What the game hears from its room. */
export interface LinkEvents {
  /** The whole game: on connecting, after coming back, and whenever the view must be corrected. */
  state(s: GameSnapshot): void;
  turn(t: TurnMsg): void;
  /** The mated player challenged the call (誤審の訂正): the game goes on. */
  playOn(clock: ClockSync): void;
  /** The result is final. */
  end(e: EndMsg): void;
  /** Your opponent's connection dropped: they lose in `ms` unless it comes back. */
  drop(who: Player, ms: number): void;
  back(who: Player): void;
  /** Your opponent asks for a rematch (合言葉). */
  rematchAsked(): void;
  /** A rematch starts. */
  match(found: MatchFound): void;
  /** Your opponent has left the room. */
  left(): void;
  /** This device's connection to the room dropped (false) or came back (true). */
  connection(up: boolean): void;
  /** The room cannot be reached any more. */
  failed(code: NetErrorCode): void;
}

/** The connection to one game room. */
export interface GameLink {
  /** Replaces the listeners. */
  on(h: Partial<LinkEvents>): void;
  /** Your turn: step ① and the cube move, from position `ply`. */
  turn(ply: number, t: Turn): void;
  resign(): void;
  playOn(): void;
  /** Done checking the board after 詰み. */
  accept(): void;
  rematch(): void;
  /** No longer waiting for a rematch. */
  withdraw(): void;
  /** Asks for the whole game again. */
  sync(): void;
  /** Leaves the room for good. */
  leave(): void;
}

export type JoinResult = MatchFound | 'nocode' | 'limit';

export interface OnlineService {
  /** Whether online play can be used in this build. */
  available(): boolean;
  profile(): OnlineProfile | null;
  /** First time: the player agreed to the terms and gets an automatic name. */
  register(): Promise<OnlineProfile>;
  /** Deletes the online data: the name and the ranking records. */
  deleteData(): Promise<void>;
  ranking(kind: RankingKind): Promise<RankingData>;
  findRandom(signal: AbortSignal): Promise<MatchFound>;
  createRoom(signal: AbortSignal): Promise<{ code: string; expiresAt: number }>;
  /** Waits until someone enters the code; null once it expires. */
  waitRoom(code: string, expiresAt: number, signal: AbortSignal): Promise<MatchFound | null>;
  /** 'nocode': no game is waiting under that code · 'limit': too many tries for now. */
  joinRoom(code: string, signal: AbortSignal): Promise<JoinResult>;
  /** Opens the room of a match just made. */
  connect(found: MatchFound): GameLink;
}

export const abortError = (): DOMException => new DOMException('Aborted', 'AbortError');

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const onAbort = (): void => { clearTimeout(id); reject(abortError()); };
    const id = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, Math.max(0, ms));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Hands a room's message to the game. */
export function dispatch(h: Partial<LinkEvents>, m: GameOut): void {
  switch (m.t) {
    case 'state': h.state?.(m); break;
    case 'turn': h.turn?.({ by: m.by, ply: m.ply, step1: m.step1, cube: m.cube, clock: m.clock, review: m.review }); break;
    case 'playOn': h.playOn?.(m.clock); break;
    case 'end': h.end?.({ winner: m.winner, reason: m.reason, clock: m.clock }); break;
    case 'drop': h.drop?.(m.who, m.ms); break;
    case 'back': h.back?.(m.who); break;
    case 'rematch': h.rematchAsked?.(); break;
    case 'match': h.match?.({ kind: m.kind, opponent: m.opponent, me: m.me, code: m.code, room: m.room }); break;
    case 'left': h.left?.(); break;
    default: break;
  }
}
