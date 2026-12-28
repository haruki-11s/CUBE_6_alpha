// The title screen: the menu, the language list, and the game that plays itself behind them.
import { Scene3D } from './scene3d';
import { allCubeMoves, applyCubeMove } from '../core/game';
import type { SaveData } from '../core/save';
import type { Mark, Player } from '../core/types';
import { sound } from './sound';
import { pause, wait } from './tween';
import { isModalOpen } from './modal';
import { icon, type IconName } from './icons';
import { getLang, isLang, LANGS, setLang, t, type Lang } from './i18n';
import { adSlot, adsOn, fillAds } from './ads';
import { canGoFull, wireFull } from './fullscreen';
import { APP_VERSION, PLAYER_COLORS, other } from './theme';
import { levelLabel } from './cpuProfile';
import { online } from './online';
import { openRanking, startOnline } from './onlineWindows';
import { resumeGame } from './play/flow';
import { leaveRoom } from './play/room';
import { readSave } from './play/saved';
import { teardownGame } from './play/screen';
import { setSetting } from './prefs';
import { root } from './root';
import { openCpuSetup, requestNewGame, showRecords, showRules, showSettings } from './windows';

let title: { stop: () => void } | null = null;
/** Removes the title screen's document listeners (the language list and Esc). */
let titleUiCleanup: (() => void) | null = null;

/** Which list the title menu shows: the main list, or the choices inside ローカル / インターネット / 戦績. */
type TitleView = 'main' | 'local' | 'online' | 'records';
let titleView: TitleView = 'main';

/** A small English label beside a Japanese one ("SETTINGS"); the English UI has none. */
const tag = (s: string): string => (s ? `<small>${s}</small>` : '');

export function renderTitle(): void {
  // back to the title from an online game: its room is left for good
  leaveRoom();
  teardownGame();
  teardownTitle();
  titleView = 'main';
  root.innerHTML = `
    <div class="title">
      <div class="title-stage" id="title-stage"></div>
      <div class="title-vignette"></div>
    </div>`;
  mountTitleUI(false);
  startTitleDemo(root.querySelector('#title-stage') as HTMLElement);
}

/**
 * Everything on the title screen but the 3D demo: the language button (top left), the settings
 * button (top right), the logo with the menu, and the footer. A language change rebuilds it
 * without replaying the intro.
 */
function mountTitleUI(settled: boolean): void {
  const host = root.querySelector<HTMLElement>('.title');
  if (!host) return;
  titleUiCleanup?.();
  titleUiCleanup = null;
  host.querySelectorAll('[data-title-ui]').forEach(el => el.remove());
  host.classList.toggle('settled', settled);
  const ads = adsOn();
  host.classList.toggle('has-ad', ads);
  const T = t().title;
  const cur = LANGS.find(l => l.id === getLang()) ?? LANGS[0];
  host.insertAdjacentHTML('beforeend', `
    <div class="title-lang" data-title-ui>
      <button type="button" class="corner-toggle lang-toggle" aria-haspopup="menu" aria-expanded="false" aria-controls="lang-menu" aria-label="Language / 言語" title="Language / 言語">${icon('globe')}<span>${cur.name}</span></button>
      <div class="corner-menu lang-menu" id="lang-menu" role="menu" aria-label="Language / 言語" hidden>
        ${LANGS.map(l => `<button type="button" role="menuitemradio" aria-checked="${l.id === cur.id}" data-lang="${l.id}" lang="${l.id}"><span>${l.name}</span>${l.id === cur.id ? icon('check') : ''}</button>`).join('')}
      </div>
    </div>
    <div class="title-corner" data-title-ui>
      <button type="button" class="corner-toggle settings-toggle" data-act="settings" aria-label="${T.settings}" title="${T.settings}">${icon('settings')}<span>${T.settings}</span></button>
    </div>
    <div class="title-ui" data-title-ui>
      <div class="logo-wrap">
        <h1 class="logo" aria-label="CUBE 6"><span class="logo-word">CUBE</span><span class="logo-six" aria-hidden="true">6</span></h1>
        <p class="subtitle">${T.subtitle}</p>
      </div>
      <nav class="menu" aria-label="${T.modesAria}"></nav>
      ${canGoFull() ? '<button type="button" class="wide-link" data-act="full"></button>' : ''}
    </div>
    <footer class="title-foot" data-title-ui>${T.foot(APP_VERSION)}</footer>
    ${adSlot('title', undefined, 'data-title-ui')}`);
  renderTitleMenu(settled);
  wireFull(host);
  if (ads) fillAds(host);

  host.querySelector('.title-corner [data-act="settings"]')?.addEventListener('click', () => showSettings());
  const cleanups = [
    setupDropdown(host.querySelector('.title-lang') as HTMLElement, b => {
      const l = b.dataset['lang'];
      if (isLang(l) && l !== getLang()) changeLang(l);
    }),
  ];
  // Esc inside ローカル / インターネット goes back to the two modes
  const onEsc = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || e.defaultPrevented || isModalOpen() || titleView === 'main') return;
    e.preventDefault();
    sound.click();
    openTitleView('main');
  };
  document.addEventListener('keydown', onEsc);
  titleUiCleanup = () => {
    cleanups.forEach(c => c());
    document.removeEventListener('keydown', onEsc);
  };
}

/**
 * The menu: ローカル / インターネット / (続きから) / 戦績 / ルール説明, or the choices inside
 * ローカル, インターネット or 戦績.
 */
function renderTitleMenu(quick: boolean): void {
  const nav = root.querySelector<HTMLElement>('.title .menu');
  if (!nav) return;
  const T = t().title;
  const btn = (act: string, ico: IconName, label: string, tagText: string, cls = ''): string =>
    `<button type="button" class="menu-btn${cls ? ` ${cls}` : ''}" data-act="${act}">`
    + `<span class="menu-main">${icon(ico)}<b>${label}</b></span>`
    + `<span class="menu-tail">${tag(tagText)}</span></button>`;
  const head = (label: string): string => `<div class="menu-head"><span>${label}</span></div>`;
  const live = online.available();
  let html: string;
  if (titleView === 'main') {
    const save = readSave();
    const resumeInfo = save ? resumeLabel(save) : '';
    html = (save ? btn('resume', 'resume', T.resume, resumeInfo, 'resume') : '')
      + btn('local', 'device', T.local, '', 'primary')
      + btn('online', 'globe', T.online, '')
      + btn('records', 'trophy', T.records, '')
      + btn('rules', 'help', T.rules, '');
  } else {
    if (titleView === 'local') {
      html = head(T.local) + btn('cpu', 'cpu', T.cpu, '', 'primary') + btn('two', 'users', T.two, '');
    } else if (titleView === 'online') {
      html = head(T.online)
        + btn('random', 'shuffle', T.random, live ? '' : T.soonTag, live ? 'primary' : 'soon')
        + btn('code', 'key', T.code, live ? '' : T.soonTag, live ? '' : 'soon');
    } else {
      html = head(T.records)
        + btn('daily', 'trophy', T.daily, live ? '' : T.soonTag, live ? 'primary' : 'soon')
        + btn('weekly', 'trophy', T.weekly, live ? '' : T.soonTag, live ? '' : 'soon')
        + btn('cpuRecords', 'chart', T.cpuRecords, '');
    }
    html += `<button type="button" class="menu-back" data-act="back">${icon('back')}<span>${T.back}</span></button>`;
  }
  nav.dataset['view'] = titleView;
  nav.classList.toggle('quick', quick);
  nav.innerHTML = html;
  nav.querySelectorAll<HTMLButtonElement>('button').forEach(b => {
    b.addEventListener('pointerenter', () => sound.hover());
    b.addEventListener('click', () => {
      const act = b.dataset['act'];
      const opensModal = act === 'cpu' || act === 'random' || act === 'code' || act === 'daily' || act === 'weekly' || act === 'cpuRecords' || act === 'rules';
      if (!opensModal) sound.click();
      if (act === 'local' || act === 'online' || act === 'records') openTitleView(act);
      else if (act === 'back') openTitleView('main');
      else if (act === 'cpu') openCpuSetup();
      else if (act === 'two') requestNewGame({ mode: 'local', undos: 0 });
      else if (act === 'random' || act === 'code') startOnline(act);
      else if (act === 'daily' || act === 'weekly') openRanking(act);
      else if (act === 'cpuRecords') showRecords();
      else if (act === 'resume') resumeGame();
      else if (act === 'rules') showRules();
    });
  });
}

/** Beside 続きから: who plays, and which turn it is (or was, if the game is over and only its result is still to be shown). */
function resumeLabel({ gameState: s, match }: SaveData): string {
  const T = t().title;
  const over = s.status !== 'playing';
  const ply = over && s.winReason !== 'timeout' ? s.ply : s.ply + 1;
  return match.mode === 'cpu'
    ? T.resumeCpu(levelLabel(match.level), ply)
    : T.resumeTwo(over ? null : PLAYER_COLORS[s.current].symbol, ply);
}

/** Switches the menu list; focus moves into the new list, or back to the button that opened it. */
function openTitleView(v: TitleView): void {
  const from = titleView;
  titleView = v;
  renderTitleMenu(true);
  const nav = root.querySelector<HTMLElement>('.title .menu');
  const target = v === 'main'
    ? nav?.querySelector<HTMLElement>(`[data-act="${from}"]`)
    : nav?.querySelector<HTMLElement>('.menu-btn');
  target?.focus({ preventScroll: true });
}

/** The language chosen on the title screen: everything is shown in it from now on. */
function changeLang(l: Lang): void {
  setSetting('lang', l);
  setLang(l);
  mountTitleUI(true);
  root.querySelector<HTMLElement>('.lang-toggle')?.focus({ preventScroll: true });
}

/** A button that opens a small menu (the languages). Returns its cleanup. */
function setupDropdown(box: HTMLElement, onPick: (item: HTMLButtonElement) => void): () => void {
  const toggle = box.querySelector('.corner-toggle') as HTMLButtonElement;
  const menu = box.querySelector('.corner-menu') as HTMLElement;
  const items = [...menu.querySelectorAll<HTMLButtonElement>('button')];
  const setOpen = (open: boolean, focus = false): void => {
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open && focus) (items.find(b => b.getAttribute('aria-checked') === 'true') ?? items[0])?.focus();
  };
  toggle.addEventListener('click', () => {
    sound.click();
    setOpen(menu.hidden, true);
  });
  items.forEach((b, i) => {
    b.addEventListener('pointerenter', () => sound.hover());
    b.addEventListener('keydown', e => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    });
    b.addEventListener('click', () => {
      sound.click();
      setOpen(false);
      onPick(b);
    });
  });
  const outside = (e: PointerEvent): void => {
    if (!menu.hidden && !box.contains(e.target as Node)) setOpen(false);
  };
  const onEsc = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && !menu.hidden && !isModalOpen()) {
      e.preventDefault();
      setOpen(false);
      toggle.focus();
    }
  };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', onEsc);
  return () => {
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', onEsc);
  };
}

/** Attract mode: a real Scene3D playing random placements and cube moves. */
function startTitleDemo(host: HTMLElement): void {
  let scene: Scene3D;
  try {
    scene = new Scene3D(host, { demo: true, covered: isModalOpen });
  } catch {
    host.classList.add('no-webgl');
    return;
  }
  let stopped = false;
  title = { stop: () => { stopped = true; scene.dispose(); } };
  void (async () => {
    let board: Mark[] = Array<Mark>(27).fill(null);
    let cur: Player = 'O';
    let pieces = 0;
    await wait(500);
    while (!stopped) {
      const empties = board.map((m, i) => (m === null ? i : -1)).filter(i => i >= 0);
      if (pieces < 9 && (pieces < 4 || Math.random() < 0.55)) {
        const i = empties[Math.floor(Math.random() * empties.length)];
        board = board.slice();
        board[i] = cur;
        await scene.animatePlace(i, cur);
        cur = other(cur);
        pieces++;
      } else {
        const moves = allCubeMoves();
        const m = moves[Math.floor(Math.random() * moves.length)];
        const next = applyCubeMove(board, m);
        if (m.kind === 'rotate') await scene.animateRotate(m, next);
        else await scene.animateSlide(m, next);
        board = next;
      }
      if (stopped) break;
      if (pieces >= 9 && Math.random() < 0.2) {
        await wait(600);
        if (stopped) break;
        await scene.clearBoardAnimated();
        board = Array<Mark>(27).fill(null);
        pieces = 0;
      }
      await wait(650 + Math.random() * 450);
      while (!stopped && isModalOpen()) await pause(200); // (nothing is played behind a window)
    }
  })().catch(() => { /* disposed mid-animation */ });
}

export function teardownTitle(): void {
  title?.stop();
  title = null;
  titleUiCleanup?.();
  titleUiCleanup = null;
}
