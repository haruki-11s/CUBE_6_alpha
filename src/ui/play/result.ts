// The result window.
import { winnerOf } from '../../core/game';
import { fmtClock } from '../../core/clock';
import { sound } from '../sound';
import { openModal, type ModalAction, type ModalHandle } from '../modal';
import { icon } from '../icons';
import { getLang, t } from '../i18n';
import { adSlot, fillAds } from '../ads';
import { fmtTime } from '../parts';
import { PLAYER_COLORS, other } from '../theme';
import { HIDDEN_LEVEL, levelLabel } from '../cpuProfile';
import { currentElapsed } from './clock';
import { reviewBoard, startGame, startNextLevel } from './flow';
import { onlineAgain, oppLeft, oppWantsRematch, reviewLeftText } from './room';
import { refresh, ui } from './screen';
import {
  canPlayOn, gs, log, match, mySide, nameOf, nextLevelOf, resultText, reviewing, setReviewing, setSelectedMove,
} from './session';
import { renderTitle } from '../titleScreen';

export let resultModal: ModalHandle | null = null;
export let justUnlocked = false;

/**
 * The result: YOU WIN / CPU WIN (PLAYER n WIN), a few figures, and タイトルへ・もう一度・次のレベル.
 * After a 詰み loss, 「盤面を確認する」 comes in a window of its own beside it.
 */
export function showResult(reopen = false, stagedWin = false): void {
  if (!ui || gs.status === 'playing') return;
  if (reviewing) {
    setReviewing(false);
    setSelectedMove(null);
    refresh();
  }
  resultModal?.close(true);
  const TR = t().result, TC = t().common;
  const r = resultText(gs);
  const winner = winnerOf(gs);
  const placed = log.filter(e => e.step1.kind === 'place').length;
  const moved = log.length - placed;
  const vsCpu = match.mode === 'cpu' ? match : null;
  const me = mySide();
  const clocked = match.mode === 'local' ? null : match.clock;
  // a game that ended during your turn (降参, a lost connection) also spent that turn's time
  const myLeft = clocked && me
    ? Math.max(0, clocked.left[me] - (gs.current === me ? clocked.used : 0))
    : 0;
  const unlock = vsCpu && justUnlocked
    ? `<div class="unlock" role="status">${icon('zap')}<div><b>${TR.unlockTitle}</b>
        <span>${TR.unlockBody(levelLabel(HIDDEN_LEVEL))}</span></div></div>`
    : '';
  const body = `
    <div class="result" style="--rc:${r.color}">
      <div class="result-hero">
        <div class="result-icon">${winner ? `<span class="rchip ${winner.toLowerCase()}">${PLAYER_COLORS[winner].glyph}</span>` : '<span class="rchip draw">＝</span>'}</div>
        <div class="result-title">${r.title}</div>
      </div>
      <div class="result-details">
        <div class="result-details-inner">
          ${r.reason ? `<div class="result-reason">${r.reason}</div>` : ''}
          <dl class="stats">
            <div><dt>${TR.moves}</dt><dd>${gs.ply}</dd></div>
            ${clocked && me
              ? `<div><dt>${TR.timeLeft}</dt><dd>${myLeft > 0 || gs.winReason === 'timeout'
                ? fmtClock(myLeft) : TR.byoyomi}</dd></div>`
              : `<div><dt>${TR.placedMoved}</dt><dd>${placed}${getLang() === 'ja' ? '／' : ' / '}${moved}</dd></div>`}
            <div><dt>${TR.elapsed}</dt><dd>${fmtTime(currentElapsed())}</dd></div>
          </dl>
          ${unlock}
          ${resultNote()}
        </div>
      </div>
      ${adSlot('result')}
    </div>`;
  const actions: ModalAction[] = [
    { label: TC.toTitle, kind: 'ghost', onClick: () => { renderTitle(); } },
    {
      label: TC.replay, kind: 'primary',
      // online: a new random opponent, or a rematch with the same one (合言葉)
      onClick: () => { if (match.mode === 'online') setTimeout(onlineAgain, 0); else startGame(); },
    },
  ];
  if (nextLevelOf()) actions.push({ label: TC.nextLevel, kind: 'ghost', onClick: () => { startNextLevel(); } });
  const aside = canPlayOn()
    ? `<div class="aside-head">${icon('eye')}<b>${TR.reviewHead}</b>${match.mode === 'online'
        ? `<span class="review-timer" data-review-left>${reviewLeftText()}</span>` : ''}</div>
      <p>${TR.reviewBody(nameOf(other(gs.current)))}</p>
      <button type="button" class="btn ok" data-act="review">${icon('eye')}${TR.review}</button>`
    : undefined;
  const cls = `result-modal${reopen ? ' reopen' : ''}${stagedWin ? ' win-stage1' : ''}`;
  resultModal = openModal({
    content: body,
    className: cls,
    actions,
    aside,
    silentOpen: !reopen,
    // no button that leaves the result is chosen for you, so an Enter pressed on opening starts nothing
    focus: aside && !stagedWin ? '[data-act="review"]' : 'window',
    onClose: () => { resultModal = null; },
  });
  resultModal.aside?.querySelector('[data-act="review"]')?.addEventListener('click', () => { sound.click(); reviewBoard(); });
  fillAds(resultModal.el);
  if (justUnlocked && !stagedWin) {
    sound.secret(0.5);
    justUnlocked = false;
  }
}

export function closeResult(): void {
  resultModal?.close(true);
  resultModal = null;
}

/** 合言葉 games, in the result window: your opponent asks for a rematch, or has left. */
function resultNote(): string {
  if (match.mode !== 'online' || match.found.kind !== 'code' || gs.status === 'playing') return '';
  const O = t().online;
  if (oppLeft) return `<p class="result-note">${O.rematchLeft}</p>`;
  if (oppWantsRematch) return `<p class="result-note on" role="status">${icon('refresh')}${O.rematchAsked}</p>`;
  return '';
}

export function updateResultNote(): void {
  const box = resultModal?.el.querySelector('.result');
  if (!box) return;
  box.querySelector('.result-note')?.remove();
  box.insertAdjacentHTML('beforeend', resultNote());
}

// ── Changed only here ────────────────────────────────────────────────────────
export function setJustUnlocked(v: typeof justUnlocked): void { justUnlocked = v; }
