// What appears over the board and goes by itself: GAME START, whose turn it is, short notices.
import { inCheck } from '../../core/game';
import { sound } from '../sound';
import { pause } from '../tween';
import { t } from '../i18n';
import { PLAYER_COLORS, other } from '../theme';
import { clockOn, tcStart } from './clock';
import { refresh, setBusy, ui, type GameUI } from './screen';
import { canPlaceNow, gs, nameOf, turnName } from './session';

/** Frameless large emerald GAME START centered over a translucent blurred backdrop. */
export async function playStartIntro(u: GameUI, holdTurn: boolean): Promise<void> {
  const el = u.startSplash;
  el.innerHTML = `
    <div class="start-inner">
      <span class="start-go">GAME START</span>
      <span class="start-line" aria-hidden="true"></span>
    </div>`;
  el.classList.remove('show', 'out');
  void el.offsetWidth;
  el.classList.add('show');
  setTimeout(() => { if (ui === u) sound.start(); }, 70);
  await pause(1420);
  if (ui !== u) return;
  el.classList.add('out');
  await pause(460);
  if (ui !== u) return;
  el.classList.remove('show', 'out');
  el.innerHTML = '';
  if (holdTurn) {
    clockOn();
    setBusy(false);
    refresh();
    announceTurn();
    tcStart();
  }
}

export function announceTurn(): void {
  if (!ui || gs.status !== 'playing') return;
  const P = PLAYER_COLORS[gs.current];
  const checked = inCheck(gs);
  const H = t().hud;
  const sub = checked ? H.bannerCheck : canPlaceNow() ? H.bannerHand(gs.hand[gs.current]) : H.movePhase;
  ui.banner.innerHTML = `<div class="banner-inner ${gs.current.toLowerCase()}${checked ? ' check' : ''}"><span class="b-chip">${P.glyph}</span><span class="b-main">${turnName(gs.current)}</span><span class="b-sub">${sub}</span></div>`;
  ui.banner.classList.remove('show');
  void ui.banner.offsetWidth;
  ui.banner.classList.add('show');
  ui.live.textContent = checked
    ? H.liveCheck(nameOf(gs.current), nameOf(other(gs.current)))
    : H.liveTurn(nameOf(gs.current));
  if (checked) sound.check();
  else sound.turn(gs.current);
}

/** While the help window is open, notices move left of it (below it if there is no room); otherwise they are centred. */
export function placeToasts(): void {
  if (!ui) return;
  const host = ui.toasts;
  host.style.removeProperty('--dx');
  host.style.removeProperty('--dy');
  const card = ui.step1Help.querySelector('.step1-help-card')?.getBoundingClientRect();
  if (!card || !host.childElementCount) return;
  const box = host.getBoundingClientRect();
  if (box.right <= card.left || box.left >= card.right || box.bottom <= card.top || box.top >= card.bottom) return;
  const gap = 10;
  const compass = ui.el.querySelector('.gz-bg')?.getBoundingClientRect();
  const left = (compass?.right ?? 0) + gap;
  const dx = card.left - gap - box.right;
  if (box.left + dx >= left) host.style.setProperty('--dx', `${dx}px`);
  else host.style.setProperty('--dy', `${card.bottom + gap - box.top}px`);
}

export function toast(msg: string, kind: 'info' | 'warn' = 'info'): void {
  if (!ui) return;
  const host = ui.toasts;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  host.appendChild(el);
  while (host.children.length > 3) host.firstElementChild?.remove();
  placeToasts();
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 320);
  }, 2000);
}
