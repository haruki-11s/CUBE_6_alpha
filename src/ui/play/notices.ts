// What appears over the board: GAME START, whose turn it is, short notices, a lost connection; and the line for screen readers.
import { sound } from '../sound';
import { pause } from '../tween';
import { t } from '../i18n';
import { PLAYER_COLORS } from '../theme';
import { fmtClock } from '../../core/clock';
import { icon } from '../icons';
import { oppDropUntil, selfDropUntil } from './room';
import { ui, type GameUI } from './screen';
import { gs } from './session';
import { bannerView } from './view';

/** Frameless large emerald GAME START centered over a translucent blurred backdrop. */
export async function playStartIntro(u: GameUI): Promise<boolean> {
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
  if (ui !== u) return false;
  el.classList.add('out');
  await pause(460);
  if (ui !== u) return false;
  el.classList.remove('show', 'out');
  el.innerHTML = '';
  return true;
}

/** The hidden line for screen readers. */
export function speak(text: string): void {
  if (ui) ui.live.textContent = text;
}

export function announceTurn(): void {
  if (!ui || gs.status !== 'playing') return;
  const v = bannerView();
  ui.banner.innerHTML = `<div class="banner-inner ${v.side.toLowerCase()}${v.check ? ' check' : ''}"><span class="b-chip">${PLAYER_COLORS[v.side].glyph}</span><span class="b-main">${v.text}</span><span class="b-sub">${v.sub}</span></div>`;
  ui.banner.classList.remove('show');
  void ui.banner.offsetWidth;
  ui.banner.classList.add('show');
  speak(v.spoken);
  if (v.check) sound.check();
  else sound.turn(v.side);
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

/** The banner (your opponent dropped) and the cover (you dropped), with their countdowns. */
export function renderNetState(): void {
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
