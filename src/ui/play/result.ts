// The result window.
import { sound } from '../sound';
import { closeModals, openModal, type ModalAction, type ModalHandle } from '../modal';
import { icon } from '../icons';
import { getLang, t } from '../i18n';
import { adSlot, fillAds } from '../ads';
import { PLAYER_COLORS, other } from '../theme';
import { HIDDEN_LEVEL, levelLabel } from '../cpuProfile';
import { refresh, reviewBoard, startGame, startNextLevel } from './flow';
import { onlineAgain, oppLeft, oppWantsRematch } from './room';
import { clearSave } from './saved';
import { ui } from './screen';
import { gs, match, nameOf, reviewing, setReviewing, setSelectedMove } from './session';
import { resultView, reviewLeftText } from './view';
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
  if (!reopen) closeModals(); // (one opened since the last move)
  if (match.mode !== 'online') clearSave();
  const TR = t().result, TC = t().common;
  const v = resultView();
  const unlock = match.mode === 'cpu' && justUnlocked
    ? `<div class="unlock" role="status">${icon('zap')}<div><b>${TR.unlockTitle}</b>
        <span>${TR.unlockBody(levelLabel(HIDDEN_LEVEL))}</span></div></div>`
    : '';
  const body = `
    <div class="result" style="--rc:${v.color}">
      <div class="result-hero">
        <div class="result-icon">${v.winner ? `<span class="rchip ${v.winner.toLowerCase()}">${PLAYER_COLORS[v.winner].glyph}</span>` : '<span class="rchip draw">＝</span>'}</div>
        <div class="result-title">${v.title}</div>
      </div>
      <div class="result-details">
        <div class="result-details-inner">
          ${v.reason ? `<div class="result-reason">${v.reason}</div>` : ''}
          <dl class="stats">
            <div><dt>${TR.moves}</dt><dd>${v.moves}</dd></div>
            ${v.timeLeft !== null
              ? `<div><dt>${TR.timeLeft}</dt><dd>${v.timeLeft}</dd></div>`
              : `<div><dt>${TR.placedMoved}</dt><dd>${v.placed}${getLang() === 'ja' ? '／' : ' / '}${v.moved}</dd></div>`}
            <div><dt>${TR.elapsed}</dt><dd>${v.elapsed}</dd></div>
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
  if (v.nextLevel) actions.push({ label: TC.nextLevel, kind: 'ghost', onClick: () => { startNextLevel(); } });
  const aside = v.review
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

/** The second half of a win or loss: around the big words, the window with the figures and the buttons appears. */
export function revealResult(): void {
  const m = resultModal;
  if (!m) return;
  m.el.classList.remove('win-stage1');
  m.el.classList.add('win-stage2');
  const review = m.aside?.querySelector<HTMLButtonElement>('[data-act="review"]');
  setTimeout(() => { if (resultModal === m) review?.focus({ preventScroll: true }); }, 240);
}

/** Online, after you were mated: the seconds left to check the board, in the result window and in the panel. */
export function showReviewLeft(): void {
  const text = reviewLeftText();
  document.querySelectorAll<HTMLElement>('[data-review-left]').forEach(el => { if (el.textContent !== text) el.textContent = text; });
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
