// The course of a game: start, resume, time, the end, checking the board after 詰み and playing on, the next level.
import { initialGameState } from '../../core/game';
import type { GameState, Player } from '../../core/types';
import type { CpuLevel } from '../../core/ai';
import { newClock, turnTime } from '../../core/clock';
import { sound } from '../sound';
import { settings } from '../settings';
import { closeModals } from '../modal';
import { pause, wait } from '../tween';
import { t } from '../i18n';
import { other } from '../theme';
import { recordResult, unlockedByWin, type GameResult } from '../cpuProfile';
import { MATE_REVIEW_MS } from '../../core/online';
import {
  clockOff, clockOn, gameClock, resetPlayTime, setTcAnnounced, setTcByoShown, tcAnnounced, tcByoShown, tcPause,
  tcRunning, tcStart, tcUsed,
} from './clock';
import { resetHelp } from './help';
import { announceTurn, playStartIntro, speak, toast } from './notices';
import { cancelCpu, hurryCpu, maybeStartCpu } from './opponent';
import { closeResult, justUnlocked, resultModal, revealResult, setJustUnlocked, showResult } from './result';
import {
  attachLink, earlyState, netFinal, onlineTick, queueNet, resetRoom, setEarlyState, waitForOpponentReview,
} from './room';
import { clearSave, persist, readSave, saveGame } from './saved';
import { draw, renderClocks, renderGame, setBusy, showWinLines, ui } from './screen';
import {
  busy, canPlayOn, endReview, gs, match, mySide, nextLevelOf, putGame, reopenGame, resultText, setCpuActing,
  setHoverMove, setMatch, setReviewing, setReviewUntil, setSelectedMove, stopGame, type GameMatch,
} from './session';
import { setSetting } from '../prefs';

/** The finished game's result as counted in the records (reverted by 誤審の訂正). */
let recorded: { level: CpuLevel; result: GameResult } | null = null;

/**
 * A game against the CPU is decided: its result goes into the records, once, and as soon as the deciding move is played.
 * `before`: it was counted before the page was closed.
 */
export function countResult(over: GameState, before = false): void {
  if (match.mode !== 'cpu' || recorded) return;
  const { level, undos } = match;
  const result: GameResult = over.status === 'draw' ? 'd' : over.status === `win:${match.human}` ? 'w' : 'l';
  recorded = { level, result };
  setJustUnlocked(before ? unlockedByWin(level, result, undos) : recordResult(level, result, { undos }));
}

/** After every change: the screen is drawn again, the game is saved, and the CPU starts if it is to move. */
export function refresh(): void {
  if (!ui) return;
  draw();
  persist();
  maybeStartCpu();
}

export function startGame(m: GameMatch = match): void {
  closeModals();
  tcPause(); // (charges nothing: the old game's clock is already stopped)
  // a rematch keeps the time control but starts from full clocks
  if (m.mode === 'online') setMatch({ ...m, undos: 0, clock: newClock(m.clock) });
  else setMatch(m.mode === 'cpu' ? { ...m, undos: 0, clock: m.clock ? newClock(m.clock) : null } : { mode: 'local', undos: 0 });
  let first: Player;
  if (match.mode === 'cpu') {
    const o = settings.cpuOrder;
    const humanFirst = o === 'human' || (o === 'random' && Math.random() < 0.5);
    first = humanFirst ? match.human : other(match.human);
  } else if (match.mode === 'online') {
    first = 'O'; // online, 〇 always moves first (who plays 〇 is drawn when the match is made)
  } else {
    first = settings.firstPlayer === 'random' ? (Math.random() < 0.5 ? 'O' : 'X') : settings.firstPlayer;
  }
  // online games share one rule set, so this device's move limit does not apply
  putGame({ gameState: { ...initialGameState(), current: first, settings: { turnLimit: match.mode === 'online' ? null : settings.turnLimit } } });
  resetMatch();
  if (match.mode !== 'online') clearSave();
  if (!renderGame(match.mode !== 'online')) return;
  const u = ui;
  if (match.mode === 'online') {
    clockOn();
    tcStart();
    attachLink(match.link);
    // the room's word from the countdown: its clocks (and anything already played)
    if (earlyState) queueNet({ k: 'state', state: earlyState, at: performance.now() });
    setEarlyState(null);
    if (u) void playStartIntro(u);
    setTimeout(() => { if (ui === u) announceTurn(); }, 1850);
    return;
  }
  if (u) void playStartIntro(u).then(shown => { if (shown) firstTurn(); });
}

/** After GAME START the first player may move, and the time runs. */
function firstTurn(): void {
  clockOn();
  setBusy(false);
  refresh();
  announceTurn();
  tcStart();
}

export function resumeGame(): void {
  tcPause();
  const s = readSave();
  if (!s) { startGame({ mode: 'local', undos: 0 }); return; }
  setMatch(s.match);
  putGame(s);
  resetMatch(s.elapsed);
  if (!renderGame()) return;
  if (gs.status !== 'playing') { // the page was closed before the result was shown
    countResult(gs, true);
    void finishGame();
    return;
  }
  clockOn();
  tcStart();
  setTimeout(() => announceTurn(), 250);
}

/** Everything that belongs to one match only starts afresh. `played`: its play time so far. */
function resetMatch(played = 0): void {
  resetPlayTime(played);
  recorded = null;
  setJustUnlocked(false);
  endReview();
  resetHelp();
  resetRoom();
}

// ── Time ────────────────────────────────────────────────────────────────────
export function tcTick(): void {
  const c = gameClock();
  if (!c || !ui) return;
  renderClocks();
  onlineTick();
  if (!tcRunning || gs.status !== 'playing' || match.mode === 'local') return;
  const p = gs.current;
  const tt = turnTime(c, c.left[p], tcUsed(c));
  if (tt.phase === 'out') {
    // the CPU plays at once. For you, an animation in progress finishes first; online, the room decides (its word comes as "end")
    if (match.mode === 'cpu' && p !== match.human) hurryCpu();
    else if (!busy && match.mode !== 'online') timeOut(p);
    return;
  }
  if (tt.phase !== 'byoyomi' || p !== mySide()) return;
  if (!tcByoShown) {
    setTcByoShown(true);
    if (c.left[p] > 0) {
      sound.byoyomi();
      toast(t().toast.byoyomi(c.byoyomiMs / 1000), 'warn');
    }
  }
  const sec = Math.ceil(tt.ms / 1000);
  if (sec !== tcAnnounced) {
    setTcAnnounced(sec);
    if (sec === 5) sound.warn5();
    else if (sec <= 4 && sec >= 1) sound.tick(true, sec % 2 === 1);
    else if (sec === 10 && sec * 1000 < c.byoyomiMs) sound.tick10();
    else if (sec % 10 === 0 && sec * 1000 < c.byoyomiMs) sound.tick(false);
  }
}

function timeOut(p: Player): void {
  if (!ui || gs.status !== 'playing') return;
  cancelCpu();
  tcPause();
  const c = gameClock();
  if (c) { c.left[p] = 0; c.used = 0; }
  endNow(`win:${other(p)}`, 'timeout');
}

// ── The end ─────────────────────────────────────────────────────────────────
/** The game ends without a move: time, 降参 or a lost connection. */
export function endNow(status: GameState['status'], winReason: GameState['winReason']): void {
  stopGame(status, winReason);
  void finishGame();
}

export async function finishGame(): Promise<void> {
  const u = ui;
  if (!u) return;
  closeModals(); // (settings, rules or PAUSE, still open when the time ran out for example)
  setCpuActing(false);
  clockOff();
  tcPause();
  countResult(gs);
  saveGame(); // (kept until the result is shown)
  const me = mySide();
  // online, the player who was mated has 30 s to check the board (and may challenge the call)
  setReviewUntil(match.mode === 'online' && gs.winReason === 'mate' && gs.current === me ? performance.now() + MATE_REVIEW_MS : 0);
  setBusy(true);
  refresh();
  showWinLines();
  // against the CPU or online the jingle is from your side: the other side's win sounds like a loss
  const happy = me === null || gs.status === `win:${me}`;
  const waitForOnlineReview = match.mode === 'online' && gs.winReason === 'mate' && happy && !netFinal;
  const stagedResult = gs.status !== 'draw' && !waitForOnlineReview;
  speak(`${resultText(gs).title} ${resultText(gs).reason}`);

  if (stagedResult) {
    if (gs.winReason === 'selfDestruct') {
      sound.boom();
      await wait(660);
    } else {
      await wait(420);
    }
    if (ui !== u) return;
    setBusy(false);
    refresh();
    // Stage 1: Show frameless WIN/LOSE hero centered over blurred backdrop
    if (happy) sound.win();
    else sound.lose();
    showResult(false, true);
    const modalRef = resultModal;
    await pause(1250);
    if (ui !== u || !modalRef || resultModal !== modalRef) return;
    // Stage 2: Keep backdrop steady; materialize result card window + stats, buttons & aside
    if (happy) sound.winReveal();
    else sound.loseReveal();
    revealResult();
    if (justUnlocked) {
      sound.secret(0.75);
      setJustUnlocked(false);
    }
    return;
  }

  if (gs.status === 'draw') sound.draw();
  else if (gs.winReason === 'selfDestruct') sound.selfDestruct(happy);
  else if (happy) sound.win();
  else sound.lose();
  await wait(gs.winReason === 'selfDestruct' ? 1500 : 1100);
  if (ui !== u) return;
  setBusy(false);
  refresh();
  // online: you mated your opponent, who may check the board before the result is final
  // (the room keeps the result; nothing is recorded on this device)
  if (waitForOnlineReview) {
    const how = await waitForOpponentReview(u);
    if (ui !== u || how === 'playOn') return; // they challenged the call: the game goes on
  }
  showResult(false, false);
}

// ── After it ────────────────────────────────────────────────────────────────
/**
 * 「盤面を確認する」 (after 詰み): the result closes and every cube move can be previewed on
 * the final board, without playing it. 「誤審の訂正」 there plays on (see playOn).
 */
export function reviewBoard(): void {
  if (!ui || busy || !canPlayOn()) return;
  closeResult();
  setReviewing(true);
  setSelectedMove(null);
  setHoverMove(null);
  refresh();
}

/**
 * 「誤審の訂正」: the game goes on from the 詰み position with the mated player to move.
 * That turn ends like any other: if the opponent's line is still on the board, it is lost.
 */
export function playOn(): void {
  if (!ui || busy || !canPlayOn()) return;
  // online, the room is told; its clock runs from now
  if (match.mode === 'online') match.link.playOn();
  resumeAfterMate();
}

/** After 詰み the game goes on with the mated player to move (誤審の訂正). */
export function resumeAfterMate(): void {
  if (!ui) return;
  closeResult();
  if (recorded) { // the result is counted when that turn ends
    recordResult(recorded.level, recorded.result, { undos: 0, undo: true });
    recorded = null;
  }
  reopenGame();
  clockOn();
  refresh();
  announceTurn();
  tcStart();
}

/** 次のレベル: a new game against the next stronger CPU, with the same turn order and clock. */
export function startNextLevel(): void {
  const lv = nextLevelOf();
  if (!lv || match.mode !== 'cpu') return;
  setSetting('cpuLevel', lv);
  startGame({ ...match, level: lv });
}
