import { RECONNECT_MS, type RankingKind } from '../core/online';
import { parseServerMessage, PROTOCOL, PROTOCOL_HEADER, WS_PROTOCOL, type GameOut, type Turn } from '../core/protocol';
import {
  abortError, dispatch, isAbort, NetError,
  type GameLink, type JoinResult, type LinkEvents, type MatchFound, type NetErrorCode, type OnlineProfile, type OnlineService,
  type RankingData,
} from './onlineApi';
import { PreviewService, type PreviewLink } from './onlineStandIn';
import { storageKey } from './storage';

/*
 * The game's side of online play.
 *
 * With a server address (VITE_CUBE6_SERVER at build time) the game talks to the server.
 * Without one, development builds use a stand-in (onlineStandIn.ts), and released builds show
 * online play as "coming soon".
 */

const PING = '{"t":"ping"}';

interface Credentials { id: string; key: string; name: string }
type Msg = { t: string } & Record<string, unknown>;

const CRED_KEY = storageKey('cube6-online');

function errorCode(code: unknown): NetErrorCode {
  return code === 'outdated' || code === 'paused' ? code : 'offline';
}

function toFound(m: Msg): MatchFound {
  return {
    kind: m.kind === 'code' ? 'code' : 'random',
    opponent: String(m.opponent),
    me: m.me === 'X' ? 'X' : 'O',
    code: typeof m.code === 'string' ? m.code : null,
    room: String(m.room),
  };
}

/** One connection to the lobby: messages wait in a queue until asked for. */
class LobbyConn {
  private readonly ws: WebSocket;
  private readonly queue: Msg[] = [];
  private waiter: { pick: (m: Msg) => boolean; res: (m: Msg) => void; rej: (e: unknown) => void } | null = null;
  private failure: NetError | null = null;
  private readonly ping: number;

  constructor(base: string, cred: Credentials, first: object) {
    this.ws = new WebSocket(`${base}/ws/lobby`, [WS_PROTOCOL, `k.${cred.id}.${cred.key}`]);
    this.ws.onopen = () => this.ws.send(JSON.stringify(first));
    this.ws.onmessage = ev => {
      const m = parseServerMessage(ev.data);
      if (!m || m.t === 'pong') return;
      if (this.waiter?.pick(m)) {
        const w = this.waiter;
        this.waiter = null;
        w.res(m);
      } else if (m.t === 'error') {
        this.fail(new NetError(errorCode(m.code)));
      } else {
        this.queue.push(m);
      }
    };
    this.ws.onclose = () => this.fail(new NetError('offline'));
    this.ping = window.setInterval(() => { if (this.ws.readyState === WebSocket.OPEN) this.ws.send(PING); }, 20_000);
  }

  /** The next message `pick` accepts. */
  next(pick: (m: Msg) => boolean, signal: AbortSignal): Promise<Msg> {
    const i = this.queue.findIndex(pick);
    if (i >= 0) return Promise.resolve(this.queue.splice(i, 1)[0]);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      if (signal.aborted) { reject(abortError()); return; }
      const onAbort = (): void => { this.waiter = null; reject(abortError()); };
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiter = {
        pick,
        res: m => { signal.removeEventListener('abort', onAbort); resolve(m); },
        rej: e => { signal.removeEventListener('abort', onAbort); reject(e); },
      };
    });
  }

  send(o: object): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(o));
  }

  close(): void {
    window.clearInterval(this.ping);
    this.ws.onclose = null;
    try { this.ws.close(); } catch { /* already closed */ }
  }

  private fail(e: NetError): void {
    if (this.failure) return;
    this.failure = e;
    window.clearInterval(this.ping);
    const w = this.waiter;
    this.waiter = null;
    w?.rej(e);
  }
}

/** The connection to a game room on the server. It comes back by itself after a drop (for up to 60 s). */
class WsLink implements GameLink {
  private h: Partial<LinkEvents> = {};
  private ws: WebSocket | null = null;
  /** Sent while the connection was down; goes once the room answers again. */
  private outbox: string[] = [];
  /** The room has answered since the last (re)connect. */
  private up = false;
  private downSince = 0;
  private attempt = 0;
  private retryTimer = 0;
  private pingTimer = 0;
  private lastHeard = 0;
  private closed = false;

  constructor(private readonly svc: ServerService, private readonly room: string) {
    this.open();
  }

  on(h: Partial<LinkEvents>): void {
    this.h = h;
    // new listeners hear at once that the connection is down (it may have dropped during the countdown)
    if (this.downSince && !this.closed) h.connection?.(false);
  }
  turn(ply: number, t: Turn): void { this.send({ t: 'turn', ply, step1: t.step1, cube: t.cube }); }
  resign(): void { this.send({ t: 'resign' }); }
  playOn(): void { this.send({ t: 'playOn' }); }
  accept(): void { this.send({ t: 'accept' }); }
  rematch(): void { this.send({ t: 'rematch' }); }
  withdraw(): void { this.send({ t: 'norematch' }); }
  sync(): void { this.send({ t: 'sync' }); }

  leave(): void {
    if (this.closed) return;
    if (this.up && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'leave' }));
    this.shut();
  }

  /** Development builds: the connection breaks (it comes back by itself). */
  debugBreak(): void {
    try { this.ws?.close(4999, 'test'); } catch { /* gone */ }
  }

  private send(o: object): void {
    if (this.closed) return;
    const text = JSON.stringify(o);
    if (this.up && this.ws?.readyState === WebSocket.OPEN) this.ws.send(text);
    else this.outbox.push(text);
  }

  private open(): void {
    const cred = this.svc.credentials();
    if (!cred) { this.fail('offline'); return; }
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${this.svc.wsBase}/ws/game/${this.room}`, [WS_PROTOCOL, `k.${cred.id}.${cred.key}`]);
    } catch {
      this.lost();
      return;
    }
    this.ws = ws;
    this.up = false;
    ws.onopen = () => { this.lastHeard = Date.now(); };
    ws.onmessage = ev => { if (this.ws === ws) this.receive(ev.data); };
    ws.onclose = ev => { if (this.ws === ws) this.closedBy(ev.code); };
  }

  private receive(data: unknown): void {
    this.lastHeard = Date.now();
    const m = parseServerMessage(data);
    if (!m || this.closed || m.t === 'pong') return;
    if (m.t === 'error') { this.fail(errorCode(m.code)); return; }
    if (m.t === 'state') {
      const wasDown = this.downSince > 0;
      this.up = true;
      this.downSince = 0;
      this.attempt = 0;
      this.startPing();
      if (wasDown) this.h.connection?.(true);
      dispatch(this.h, m as unknown as GameOut);
      const queued = this.outbox;
      this.outbox = [];
      for (const text of queued) this.ws?.send(text);
      return;
    }
    dispatch(this.h, m as unknown as GameOut);
  }

  private closedBy(code: number): void {
    this.stopPing();
    this.up = false;
    this.ws = null;
    if (this.closed) return;
    // another tab took this game over (4001), or the room has closed (1000): nothing to come back to
    if (code === 4001 || code === 1000) { this.fail('offline'); return; }
    this.lost();
  }

  /** The connection dropped: try again, more slowly each time, until the server has given up too. */
  private lost(): void {
    if (this.closed) return;
    if (!this.downSince) {
      this.downSince = Date.now();
      this.h.connection?.(false);
    }
    if (Date.now() - this.downSince > RECONNECT_MS + 5000) { this.fail('offline'); return; }
    const delay = Math.min(5000, 500 * 2 ** this.attempt++);
    this.retryTimer = window.setTimeout(() => this.open(), delay);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      // nothing heard for long: the connection is dead even if the browser has not noticed
      if (Date.now() - this.lastHeard > 45_000) {
        this.ws = null;
        this.up = false;
        this.stopPing();
        try { ws.close(); } catch { /* gone */ }
        this.lost();
        return;
      }
      ws.send(PING);
    }, 15_000);
  }

  private stopPing(): void {
    window.clearInterval(this.pingTimer);
    this.pingTimer = 0;
  }

  private fail(code: NetErrorCode): void {
    if (this.closed) return;
    this.shut();
    this.h.failed?.(code);
  }

  private shut(): void {
    this.closed = true;
    this.stopPing();
    window.clearTimeout(this.retryTimer);
    const ws = this.ws;
    this.ws = null;
    if (ws) { try { ws.close(1000); } catch { /* gone */ } }
  }
}

class ServerService implements OnlineService {
  readonly wsBase: string;
  private pending: { code: string; conn: LobbyConn } | null = null;

  constructor(private readonly base: string) {
    this.wsBase = base.replace(/^http/, 'ws');
  }

  available(): boolean { return true; }

  credentials(): Credentials | null {
    try {
      const v = JSON.parse(localStorage.getItem(CRED_KEY) ?? 'null') as Partial<Credentials> | null;
      return v && typeof v.id === 'string' && typeof v.key === 'string' && typeof v.name === 'string'
        ? { id: v.id, key: v.key, name: v.name } : null;
    } catch {
      return null;
    }
  }

  profile(): OnlineProfile | null {
    const c = this.credentials();
    return c ? { name: c.name } : null;
  }

  async register(): Promise<OnlineProfile> {
    const c = await this.http<Credentials>('POST', '/api/register', false);
    if (!c || typeof c.id !== 'string' || typeof c.key !== 'string' || typeof c.name !== 'string') throw new NetError('offline');
    try { localStorage.setItem(CRED_KEY, JSON.stringify({ id: c.id, key: c.key, name: c.name })); } catch { throw new NetError('offline'); }
    return { name: c.name };
  }

  async deleteData(): Promise<void> {
    try {
      await this.http('DELETE', '/api/me', true);
    } catch (e) {
      // the server no longer knows this key: there is nothing left to delete
      if (!(e instanceof NetError && e.code === 'offline' && !this.credentials())) throw e;
    }
    this.forget();
  }

  async ranking(kind: RankingKind): Promise<RankingData> {
    const d = await this.http<RankingData>('GET', `/api/ranking?kind=${kind}`, true);
    if (!d || !Array.isArray(d.rows)) throw new NetError('offline');
    return d;
  }

  async findRandom(signal: AbortSignal): Promise<MatchFound> {
    const c = this.lobby({ t: 'find' });
    try {
      return toFound(await c.next(m => m.t === 'match', signal));
    } catch (e) {
      if (isAbort(e)) c.send({ t: 'cancel' });
      throw e;
    } finally {
      c.close();
    }
  }

  async createRoom(signal: AbortSignal): Promise<{ code: string; expiresAt: number }> {
    const c = this.lobby({ t: 'create' });
    try {
      const m = await c.next(x => x.t === 'code', signal);
      const room = { code: String(m.code), expiresAt: Date.now() + Number(m.ttl) };
      this.dropPending();
      this.pending = { code: room.code, conn: c };
      signal.addEventListener('abort', () => this.dropPending(room.code), { once: true });
      return room;
    } catch (e) {
      c.close();
      throw e;
    }
  }

  async waitRoom(code: string, _expiresAt: number, signal: AbortSignal): Promise<MatchFound | null> {
    const p = this.pending;
    if (!p || p.code !== code) throw new NetError('offline');
    try {
      const m = await p.conn.next(x => x.t === 'match' || x.t === 'expired', signal);
      return m.t === 'match' ? toFound(m) : null;
    } catch (e) {
      if (isAbort(e)) p.conn.send({ t: 'cancel' });
      throw e;
    } finally {
      this.dropPending(code);
    }
  }

  async joinRoom(code: string, signal: AbortSignal): Promise<JoinResult> {
    const c = this.lobby({ t: 'join', code });
    try {
      const m = await c.next(x => x.t === 'match' || x.t === 'nocode' || (x.t === 'error' && x.code === 'limit'), signal);
      return m.t === 'match' ? toFound(m) : m.t === 'nocode' ? 'nocode' : 'limit';
    } finally {
      c.close();
    }
  }

  /** The room in play (for the development hooks). */
  current: WsLink | null = null;

  connect(found: MatchFound): GameLink {
    this.current = new WsLink(this, found.room);
    return this.current;
  }

  private lobby(first: object): LobbyConn {
    const cred = this.credentials();
    if (!cred) throw new NetError('offline');
    return new LobbyConn(this.wsBase, cred, first);
  }

  private dropPending(code?: string): void {
    if (!this.pending || (code !== undefined && this.pending.code !== code)) return;
    this.pending.conn.close();
    this.pending = null;
  }

  private forget(): void {
    try { localStorage.removeItem(CRED_KEY); } catch { /* ignore */ }
  }

  private async http<T>(method: string, path: string, auth: boolean): Promise<T | null> {
    const headers: Record<string, string> = { [PROTOCOL_HEADER]: String(PROTOCOL) };
    const cred = auth ? this.credentials() : null;
    if (cred) headers.Authorization = `Bearer ${cred.id}.${cred.key}`;
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, { method, headers });
    } catch {
      throw new NetError('offline');
    }
    if (res.status === 426) throw new NetError('outdated');
    if (res.status === 503) {
      const b = await res.json().catch(() => null) as { error?: string; resumeAt?: number } | null;
      if (b?.error === 'paused') throw new NetError('paused', typeof b.resumeAt === 'number' ? b.resumeAt : null);
    }
    // the server no longer knows this key (its data was deleted): start again from the welcome screen
    if (res.status === 401) this.forget();
    if (!res.ok) throw new NetError('offline');
    return res.status === 204 ? null : await res.json() as T;
  }
}

/** Released without a server: online play is not there yet, so nothing can be asked of it. */
const notYet = (): Promise<never> => Promise.reject(new NetError('offline'));
const COMING_SOON: OnlineService = {
  available: () => false,
  profile: () => null,
  register: notYet, deleteData: notYet, ranking: notYet, findRandom: notYet, createRoom: notYet, waitRoom: notYet, joinRoom: notYet,
  connect: () => { throw new NetError('offline'); },
};

const SERVER = (import.meta.env.VITE_CUBE6_SERVER ?? '').replace(/\/+$/, '');

export const online: OnlineService = SERVER ? new ServerService(SERVER)
  : import.meta.env.DEV ? new PreviewService() : COMING_SOON;

/** The stand-in's room in play (development builds without a server), for the dev hooks. */
export function previewRoom(): PreviewLink | null {
  return import.meta.env.DEV && online instanceof PreviewService ? online.current : null;
}

/** Development builds with a server: breaks the room's connection (it comes back by itself). */
export function breakServerLink(): void {
  if (online instanceof ServerService) online.current?.debugBreak();
}
