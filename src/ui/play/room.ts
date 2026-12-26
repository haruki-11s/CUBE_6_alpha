// An online game: the room decides, and this screen shows what it says.
import { initialGameState, applyFullTurn, movesEqual } from '../../core/game';
import type { LogEntry } from '../../core/save';
import type { CubeMove, GameState, Player, Step1Action } from '../../core/types';
import { fmtClock } from '../../core/clock';
import { sound } from '../sound';
import { pause } from '../tween';
import { openModal, type ModalHandle } from '../modal';
import { icon } from '../icons';
import { t } from '../i18n';
import { thinkDots } from '../parts';
import { other } from '../theme';
import { MATE_REVIEW_MS, RECONNECT_MS } from '../../core/online';
import type { ClockSync, GameSnapshot, Turn } from '../../core/protocol';
import { NetError, type EndMsg, type GameLink, type MatchFound, type NetErrorCode, type TurnMsg } from '../onlineApi';
import { announceMatch, openMatching, showNetError } from '../onlineWindows';
import { syncClock, tcPause } from './clock';
import { endNow, resumeAfterMate } from './flow';
import { toast } from './notices';
import { beginOppTurn, cancelCpu, ONLINE_PACE, showOppTurn } from './opponent';
import { closeResult, resultModal, showResult, updateResultNote } from './result';
import { refresh, ui, type GameUI } from './screen';
import {
  busy, endReview, gs, log, match, mySide, phase, putGame, reviewUntil, setCpuActing, setReviewing, setReviewUntil,
  stopGame,
} from './session';
import { doCubeMove } from './turn';
import { renderTitle } from '../titleScreen';

/** What the room said, played in order between animations (performance.now() when it arrived). */
type NetEvent =
  | { k: 'turn'; turn: TurnMsg; at: number }
  | { k: 'playOn'; clock: ClockSync; at: number }
  | { k: 'end'; end: EndMsg; at: number }
  | { k: 'state'; state: GameSnapshot; at: number };

/** Your opponent's connection dropped: when they lose unless it comes back; 0 = connected. */
export let oppDropUntil = 0;
/** Your connection dropped: when you lose unless it comes back; 0 = connected. */
export let selfDropUntil = 0;
/** "Your opponent is checking the board", while it is shown. */
let waitModal: ModalHandle | null = null;
/** The room's messages, played one at a time between animations. */
let netQueue: NetEvent[] = [];
let netBusy = false;
/** The room's game arrived while the match was being announced (before the game screen). */
export let earlyState: GameSnapshot | null = null;
/** The room has said the result is final. */
export let netFinal = false;
/** You mated your opponent and wait while they check the board: how that ended. */
let reviewWait: ((how: 'final' | 'playOn' | 'gone') => void) | null = null;
/** You asked for a rematch and wait for the answer. */
let rematchWait: { found: (f: MatchFound) => void; left: () => void } | null = null;
/** Your opponent has left the room (no rematch). */
export let oppLeft = false;
/** Your opponent asks for a rematch (合言葉). */
export let oppWantsRematch = false;

/** Nothing is left of the online game before. */
export function resetRoom(): void {
  oppDropUntil = 0;
  selfDropUntil = 0;
  netQueue = [];
  netFinal = false;
  reviewWait = null;
  rematchWait = null;
  oppLeft = false;
  oppWantsRematch = false;
}

/** The game screen closes: nothing the room said is still waited for. */
export function stopWaiting(): void {
  netQueue = [];
  reviewWait?.('gone');
  reviewWait = null;
  waitModal?.close();
  waitModal = null;
}

// ── Playing again, and leaving ──────────────────────────────────────────────
/** もう一度 after an online game: a new random opponent, or a rematch with the same one (合言葉). */
export function onlineAgain(): void {
  if (match.mode !== 'online') return;
  const { found, link } = match;
  // the mated player who plays again is done checking the board
  if (reviewUntil) { link.accept(); setReviewUntil(0); }
  if (found.kind === 'random') { link.leave(); openMatching(); return; }
  requestRematch(found, link);
}

function requestRematch(prev: MatchFound, link: GameLink): void {
  const O = t().online;
  if (oppLeft) { showRematchLeft(); return; }
  const m = openModal({
    title: O.rematchTitle, subtitle: O.rematchTag, className: 'net-modal',
    content: `<div class="net-wait"><span class="cpu-orb" aria-hidden="true"></span><div><b>${O.rematchWaiting}</b>${thinkDots}<small>${prev.opponent}</small></div></div>`,
    actions: [{ label: O.stop, kind: 'ghost' }],
    // stopped waiting: the request is taken back
    onClose: () => { if (rematchWait) { rematchWait = null; link.withdraw(); } },
  });
  rematchWait = {
    found: f => { m.close(); announceMatch(f, link); },
    left: () => { m.close(); showRematchLeft(); },
  };
  link.rematch();
}

function showRematchLeft(): void {
  const O = t().online;
  openModal({
    title: O.rematchTitle, content: `<p>${O.rematchLeft}</p>`,
    actions: [
      { label: t().common.toTitle, kind: 'ghost', onClick: () => { renderTitle(); } },
      { label: t().common.close, kind: 'primary' },
    ],
  });
}

/** Leaving an online game's room for good (to the title). */
export function leaveRoom(): void {
  if (match.mode !== 'online') return;
  if (reviewUntil) match.link.accept();
  match.link.leave();
  rematchWait = null;
}

/** 降参: confirm, then the game is lost. */
export function confirmResign(): void {
  const O = t().online;
  openModal({
    title: O.resign, subtitle: O.resignTag,
    content: `<p>${O.resignAsk}</p>`,
    actions: [
      { label: O.keepPlaying, kind: 'primary', autofocus: true },
      {
        label: O.resignYes, kind: 'danger', onClick: () => {
          const me = mySide();
          if (!me || match.mode !== 'online') return;
          match.link.resign();
          setTimeout(() => endOnline(me, 'resign'), 0);
        },
      },
    ],
  });
}

/** An online game ends without a move: 降参, time, or a connection that did not come back. */
function endOnline(loser: Player | null, reason: 'resign' | 'disconnect' | 'timeout'): void {
  if (!ui || gs.status !== 'playing' || match.mode !== 'online') return;
  // an animation in progress finishes first: it would otherwise write over the result
  if (busy) { setTimeout(() => endOnline(loser, reason), 100); return; }
  cancelCpu();
  tcPause();
  oppDropUntil = 0;
  selfDropUntil = 0;
  renderNetState();
  endNow(loser ? `win:${other(loser)}` : 'draw', reason);
}

// ── Lost connections, and the time to check the board after 詰み ──────────────
/** A connection dropped (or came back). The clocks keep running; 60 s without it loses the game. */
function setDrop(who: 'opp' | 'self', on: boolean, ms = RECONNECT_MS): void {
  if (!ui || match.mode !== 'online') return;
  const prev = who === 'opp' ? oppDropUntil : selfDropUntil;
  const until = on && gs.status === 'playing' ? performance.now() + ms : 0;
  if (who === 'opp') oppDropUntil = until;
  else selfDropUntil = until;
  if (on && !prev && until) sound.byoyomi();
  renderNetState();
}

/** The banner (your opponent dropped) and the cover (you dropped), with their countdowns. */
function renderNetState(): void {
  if (!ui) return;
  const O = t().online;
  const now = performance.now();
  const banner = ui.el.querySelector<HTMLElement>('#net-banner');
  if (banner) {
    banner.hidden = !oppDropUntil;
    if (oppDropUntil) {
      const text = O.oppDropped(fmtClock(oppDropUntil - now));
      const span = banner.querySelector('span');
      if (!span) banner.innerHTML = `${icon('wifiOff')}<span>${text}</span>`;
      else if (span.textContent !== text) span.textContent = text;
    }
  }
  ui.el.classList.toggle('net-alert', !!oppDropUntil);
  const cover = ui.el.querySelector<HTMLElement>('#net-cover');
  if (cover) {
    cover.hidden = !selfDropUntil;
    if (selfDropUntil) {
      const text = O.reconnecting(fmtClock(selfDropUntil - now));
      const left = cover.querySelector<HTMLElement>('[data-left]');
      if (!left) {
        cover.innerHTML = `<div class="net-cover-card" role="alert"><span class="net-spin" aria-hidden="true"></span>
          <b>${icon('wifiOff')}${O.selfDropped}</b><span data-left>${text}</span></div>`;
      } else if (left.textContent !== text) left.textContent = text;
    }
  }
}

/** Online countdowns, called with the clocks: dropped connections, and the time to check the board after 詰み. */
export function onlineTick(): void {
  if (!ui || match.mode !== 'online') return;
  const now = performance.now();
  if (oppDropUntil || selfDropUntil) {
    renderNetState();
    // your own connection did not come back in time: the room has decided the same.
    // (Your opponent's: the room says so itself.)
    const me = mySide();
    if (me && gs.status === 'playing' && !busy && selfDropUntil && now >= selfDropUntil) endOnline(me, 'disconnect');
  }
  if (reviewUntil) {
    const text = reviewLeftText();
    document.querySelectorAll<HTMLElement>('[data-review-left]').forEach(el => { if (el.textContent !== text) el.textContent = text; });
    if (now >= reviewUntil && gs.status !== 'playing' && !busy) {
      // the time to check the board is over: the result is final
      endReview();
      showResult();
    }
  }
}

export function reviewLeftText(): string {
  return t().online.reviewLeft(Math.max(0, Math.ceil((reviewUntil - performance.now()) / 1000)));
}

/**
 * Online: you mated your opponent, who may check the board for up to 30 s. Resolves when the
 * room says the result is final, or that they challenged the call (the game goes on).
 */
export async function waitForOpponentReview(u: GameUI): Promise<'final' | 'playOn' | 'gone'> {
  const O = t().online;
  const until = performance.now() + MATE_REVIEW_MS;
  const st: { how: 'final' | 'playOn' | 'gone' | null } = { how: null };
  reviewWait = how => { st.how = how; };
  waitModal = openModal({
    content: `<div class="net-wait"><span class="cpu-orb" aria-hidden="true"></span><div><b>${O.oppReviewing}</b>${thinkDots}
      <small data-opp-review>${O.oppReviewLeft(fmtClock(MATE_REVIEW_MS))}</small></div></div>`,
    className: 'net-modal wait-modal', closable: false,
  });
  while (ui === u && st.how === null) {
    const el = waitModal?.el.querySelector<HTMLElement>('[data-opp-review]');
    if (el) el.textContent = O.oppReviewLeft(fmtClock(until - performance.now()));
    // the room has surely decided by now; if its word is lost, the result stands
    if (performance.now() > until + 8000) st.how = 'final';
    await pause(200);
  }
  reviewWait = null;
  waitModal?.close();
  waitModal = null;
  return st.how ?? 'gone';
}

// ── The room's messages ─────────────────────────────────────────────────────
/** The turn played from position `ply` on this screen, if it is in the record (a turn still in progress is not). */
function localTurnAt(ply: number): Turn | null {
  const e = log.find(x => x.ply === ply + 1 && x.cube !== null);
  return e ? { step1: e.step1, cube: e.cube as CubeMove } : null;
}

/** The turn from position `ply` is 〇's when ply is even (〇 always moves first). */
const moverAt = (ply: number): Player => (ply % 2 === 0 ? 'O' : 'X');

const sameStep1 = (a: Step1Action, b: Step1Action): boolean =>
  a.kind === 'place' ? b.kind === 'place' && a.index === b.index : b.kind === 'move' && a.from === b.from && a.to === b.to;

const sameTurn = (a: Turn, b: Turn): boolean => sameStep1(a.step1, b.step1) && movesEqual(a.cube, b.cube);

/** Listens to the room for the game on screen. */
export function attachLink(link: GameLink): void {
  link.on({
    state: s => queueNet({ k: 'state', state: s, at: performance.now() }),
    turn: tm => {
      // your own turn coming back: only the clocks change (even while its animation runs)
      const lt = match.mode === 'online' && tm.by === match.found.me ? localTurnAt(tm.ply) : null;
      if (lt && sameTurn(lt, tm)) { syncClock(tm.clock, performance.now()); return; }
      queueNet({ k: 'turn', turn: tm, at: performance.now() });
    },
    playOn: clock => queueNet({ k: 'playOn', clock, at: performance.now() }),
    end: e => queueNet({ k: 'end', end: e, at: performance.now() }),
    drop: (who, ms) => { if (who !== mySide()) setDrop('opp', true, ms); },
    back: who => { if (who !== mySide()) setDrop('opp', false); },
    rematchAsked: () => {
      oppWantsRematch = true;
      sound.select();
      if (rematchWait) return;
      // said in the result window when it is open (a toast would sit behind it)
      if (resultModal) updateResultNote();
      else toast(t().online.rematchAsked);
    },
    match: found => {
      const w = rematchWait;
      rematchWait = null;
      if (w) w.found(found);
      else announceMatch(found, link);
    },
    left: () => {
      oppLeft = true;
      const w = rematchWait;
      rematchWait = null;
      w?.left();
      updateResultNote();
    },
    connection: up => setDrop('self', !up),
    failed: code => onLinkFailed(code),
  });
}

export function queueNet(ev: NetEvent): void {
  netQueue.push(ev);
  void pumpNet();
}

/** Plays the room's messages in order, each after the animation in progress. */
async function pumpNet(): Promise<void> {
  if (netBusy) return;
  netBusy = true;
  try {
    while (netQueue.length && ui && match.mode === 'online') {
      if (busy) { await pause(60); continue; }
      const ev = netQueue.shift() as NetEvent;
      if (ev.k === 'turn') await applyServerTurn(ev.turn, ev.at);
      else if (ev.k === 'playOn') onServerPlayOn(ev.clock, ev.at);
      else if (ev.k === 'end') await onServerEnd(ev.end, ev.at);
      else await applyServerState(ev.state, ev.at);
    }
  } finally {
    netBusy = false;
  }
}

/** A turn from the room: your opponent's move is shown; your own is already on the board. */
async function applyServerTurn(tm: TurnMsg, at: number): Promise<void> {
  if (match.mode !== 'online') return;
  const link = match.link;
  const lt = localTurnAt(tm.ply);
  if (lt) {
    if (sameTurn(lt, tm)) syncClock(tm.clock, at);
    else link.sync(); // the two views differ: ask for the whole game
    return;
  }
  if (tm.ply < gs.ply) { syncClock(tm.clock, at); return; } // from before this screen's record
  if (tm.ply > gs.ply || gs.status !== 'playing' || gs.current !== tm.by) { link.sync(); return; }
  if (tm.by === match.found.me && phase !== 'step1') { link.sync(); return; }
  await showRemoteTurn(tm);
  syncClock(tm.clock, at);
}

/** A turn that comes from the room (your opponent's), shown and played. */
async function showRemoteTurn(tm: Turn): Promise<void> {
  const u = ui;
  if (!u) return;
  const alive = (): boolean => ui === u && match.mode === 'online';
  beginOppTurn();
  if (!await showOppTurn(u, tm.step1, tm.cube, ONLINE_PACE, t().hud.liveOpp, alive)) {
    if (alive()) setCpuActing(false); // the game is over
    return;
  }
  setCpuActing(false);
  await doCubeMove(tm.cube, true);
}

/** The room says the mated player challenged the call: play goes on. */
function onServerPlayOn(clock: ClockSync, at: number): void {
  if (match.mode !== 'online' || !ui) return;
  // your own challenge is already in play
  if (gs.status !== 'playing') {
    if (gs.winReason !== 'mate') { match.link.sync(); return; }
    const w = reviewWait;
    reviewWait = null;
    w?.('playOn');
    resumeAfterMate();
    toast(t().online.oppChallenged);
  }
  syncClock(clock, at);
}

/** The room's final word on the result. */
async function onServerEnd(e: EndMsg, at: number): Promise<void> {
  if (match.mode !== 'online' || !ui) return;
  netFinal = true;
  syncClock(e.clock, at);
  const status: GameState['status'] = e.winner ? `win:${e.winner}` : 'draw';
  if (gs.status === 'playing') {
    // it ended without a move on this screen: 降参, time, or a lost connection
    if (e.reason === 'resign' || e.reason === 'disconnect' || e.reason === 'timeout') {
      endOnline(e.winner ? other(e.winner) : null, e.reason);
    } else {
      match.link.sync();
    }
    return;
  }
  const w = reviewWait;
  reviewWait = null;
  if (gs.status !== status || gs.winReason !== e.reason) {
    // the room decided otherwise (e.g. your last move came too late): its result stands
    stopGame(status, e.reason);
    endReview();
    refresh();
    if (!w) showResult();
  }
  if (w) { w('final'); return; } // finishGame shows the result
  if (reviewUntil) {
    // your time to check the board is over
    endReview();
    showResult();
  }
}

/** The room's whole game (on joining, after coming back, or to correct this screen). */
async function applyServerState(s: GameSnapshot, at: number): Promise<void> {
  if (match.mode !== 'online' || !ui) return;
  // the room's turns are those from position `base` on (0 on the server)
  const base = s.ply - s.turns.length;
  let same = true;
  for (let i = 0; i < s.turns.length && same; i++) {
    const lt = localTurnAt(base + i);
    if (lt) same = sameTurn(lt, s.turns[i]);
  }
  const here = gs.ply;
  // your last turn may not have reached the room yet: it is sent again
  const pendingMine = same && here === s.ply + 1 && moverAt(s.ply) === match.found.me;
  if (same && s.ply > here && here >= base && phase !== 'step2') {
    // turns played while this screen was away: shown one by one
    for (const tm of s.turns.slice(here - base)) {
      if (gs.status !== 'playing') resumeAfterMate();
      await showRemoteTurn(tm);
      if (!ui || match.mode !== 'online') return;
    }
  } else if ((!same || (s.ply !== here && !pendingMine)) && base === 0) {
    rebuildFrom(s);
  }
  if (s.phase === 'over' && s.result) {
    if (gs.status === 'playing') {
      endOnline(s.result.winner ? other(s.result.winner) : null, s.result.reason === 'timeout' || s.result.reason === 'resign' ? s.result.reason : 'disconnect');
    }
    netFinal = true;
  } else if (s.phase === 'play' && gs.status !== 'playing' && !pendingMine) {
    resumeAfterMate();
  } else if (s.phase === 'review' && s.review !== null && gs.status !== 'playing' && gs.current === match.found.me) {
    setReviewUntil(performance.now() + s.review);
  }
  syncClock(s.clock, at);
  setDrop('opp', s.drop !== null, s.drop ?? 0);
  oppLeft = s.left;
}

/** This screen cannot follow the room: the game is rebuilt from the room's turns, without animation. */
function rebuildFrom(s: GameSnapshot): void {
  if (!ui) return;
  let state: GameState = { ...initialGameState(), current: 'O', settings: { turnLimit: null } };
  const entries: LogEntry[] = [];
  s.turns.forEach((tm, i) => {
    entries.push({ ply: state.ply + 1, player: state.current, step1: tm.step1, cube: tm.cube });
    let next = applyFullTurn(state, tm.step1, tm.cube);
    // a 詰み that more turns follow was challenged (誤審の訂正): play went on
    if (next.status !== 'playing' && next.winReason === 'mate' && i < s.turns.length - 1) {
      next = { ...next, status: 'playing' };
      delete next.winReason;
    }
    state = next;
  });
  if (s.phase === 'play' && state.status !== 'playing') {
    state = { ...state, status: 'playing' };
    delete state.winReason;
  }
  cancelCpu();
  closeResult();
  putGame({ gameState: state, log: entries });
  setReviewing(false);
  ui.scene.clearWin();
  refresh();
}

/** The room cannot be reached any more (or this page is out of date). */
function onLinkFailed(code: NetErrorCode): void {
  if (match.mode !== 'online' || !ui) return;
  oppLeft = true;
  const w = rematchWait;
  rematchWait = null;
  w?.left();
  reviewWait?.('gone');
  reviewWait = null;
  if (code === 'outdated') showNetError(new NetError('outdated'));
  const me = mySide();
  if (me && gs.status === 'playing') endOnline(me, 'disconnect');
}

// ── Changed only here ────────────────────────────────────────────────────────
export function setEarlyState(v: typeof earlyState): void { earlyState = v; }
