/*
 * Where the play screen has its things, and what is in view at a time: the dock under the board on phones, the small and
 * the enlarged board map, the height of the top bar, scrolling to 「確定」 on PCs. What they show comes from view.ts.
 */
import { describeCubeMove } from '../cubePad';
import { t } from '../i18n';
import { thinkDots } from '../parts';
import { sound } from '../sound';
import { settings } from '../settings';
import { Scene3D } from '../scene3d';
import { draw, ui } from './screen';
import { busy, gs, reviewing } from './session';
import { dockView, pcStep2, type DockView } from './view';

/**
 * Which windows get the phone layout: narrow ones, and phones held sideways (phone-landscape.css says how they are told
 * from tablets). The same border as in the stylesheets; tests/layout.test.ts makes sure that they agree.
 */
export const PHONE = [
  '(max-width: 760px)',
  '(min-width: 501px) and (max-width: 1100px) and (max-height: 500px) and (pointer: coarse) and (max-device-height: 599px)',
  '(min-width: 501px) and (max-width: 1100px) and (max-height: 500px) and (pointer: coarse) and (max-device-width: 599px)',
].join(', ');
export const isPhone = (): boolean => window.matchMedia(PHONE).matches;
/** Watches that border (kept here, for a list that nobody holds may stop watching). */
let phoneBorder: MediaQueryList | null = null;

/** The small board map (PCs: from step ② on; phones: beside the cube pad and after the end) is enlarged. */
let mapExpanded = false;
let lastPhaseKey = '';
let lastNote = '';
/** The turn (its gs.ply) in which 「確定」 was scrolled into view, at most once a turn. */
let confirmShownPly = -1;

/** A new game screen: everything starts as it always does, and the buttons that move things about work. */
export function wireLayout(el: HTMLElement): void {
  mapExpanded = false;
  lastPhaseKey = '';
  lastNote = '';
  confirmShownPly = -1;
  // a window that crosses it gets the other layout, and with it the other cube pad
  if (!phoneBorder) {
    phoneBorder = window.matchMedia(PHONE);
    phoneBorder.addEventListener('change', () => { if (ui && !busy) draw(); });
  }
  const setExpanded = (exp: boolean): void => {
    mapExpanded = exp;
    showExpanded(el);
  };
  // after a click the map's button lets go of the focus, so that Enter keeps meaning "confirm"
  const dropFocus = (e: MouseEvent): void => { if (e.detail > 0) (document.activeElement as HTMLElement | null)?.blur(); };
  const mapIsSmall = (): boolean => (isPhone() ? el.dataset['map'] === 'small' : el.dataset['pcPhase'] === 'step2');
  // Clicking anywhere on the small board map expands it smoothly
  el.querySelector<HTMLElement>('#schematic')?.addEventListener('click', e => {
    if (!mapIsSmall()) return;
    if (!mapExpanded) {
      e.stopPropagation();
      e.preventDefault();
      sound.click();
      setExpanded(true);
      dropFocus(e);
    }
  }, true);
  el.querySelector<HTMLButtonElement>('[data-sch-zoom]')?.addEventListener('click', e => {
    e.stopPropagation();
    if (!mapIsSmall()) return;
    sound.click();
    setExpanded(!mapExpanded);
    dropFocus(e);
  });
  el.querySelector<HTMLButtonElement>('[data-pc-mini-slot]')?.addEventListener('click', e => {
    if (!mapExpanded) return;
    sound.click();
    setExpanded(false);
    dropFocus(e);
  });
  // phones: the buttons of the view stay behind 「視点」, for the board needs the room
  const view = el.querySelector<HTMLButtonElement>('[data-act="view"]');
  view?.addEventListener('click', () => {
    sound.click();
    const open = el.dataset['viewOpen'] !== 'true';
    el.dataset['viewOpen'] = String(open);
    view.setAttribute('aria-expanded', String(open));
  });
}

function showExpanded(el: HTMLElement): void {
  el.dataset['pcMapExp'] = String(mapExpanded);
  el.querySelector('[data-sch-zoom]')?.setAttribute('aria-expanded', String(mapExpanded));
}

/** With everything that is drawn anew: what is in view now, on PCs and on phones. */
export function syncLayout(): void {
  if (!ui) return;
  const { el } = ui;
  const isStep2 = pcStep2();
  const pcPhase = isStep2 ? 'step2' : 'step1';
  const key = `${gs.ply}:${gs.status}:${pcPhase}:${reviewing ? 1 : 0}`;
  if (key !== lastPhaseKey) {
    lastPhaseKey = key;
    mapExpanded = false;
  }
  el.dataset['pcPhase'] = pcPhase;
  showExpanded(el);
  syncDock();
}

/** Phones: what the dock holds, and the line about the other side in it. (While the cube turns, all this stays as it is.) */
export function syncDock(): void {
  if (!ui) return;
  const { el } = ui;
  const dock = dockView();
  if (el.dataset['dock'] !== dock.state) {
    el.dataset['dock'] = dock.state;
    el.dataset['map'] = dock.state === 'map' || dock.note ? 'dock' : 'small';
    if (isPhone()) ui.controls.closeLog(); // it lies over the board there
  }
  const note = noteHTML(dock), who = dock.note?.who ?? '';
  if (note + who !== lastNote) {
    lastNote = note + who;
    const line = el.querySelector('#dock-note');
    if (line) {
      line.innerHTML = note;
      const name = line.querySelector('.dn-who');
      if (name) name.textContent = who;
    }
  }
  // the chosen layer has its name on the board, for the cube pad is small there
  ui.scene.setLabelsVisible(isPhone() && (dock.state === 'ops' || dock.state === 'opp2'));
}

/** Phones: while the other side's cube move turns, the map under the line about it goes on showing the board after it. */
export const mapStays = (): boolean => busy && isPhone() && ui?.el.dataset['dock'] === 'opp2';

/** (Who it is about is filled in as text.) */
function noteHTML({ note }: DockView): string {
  if (!note) return '';
  return note.kind === 'thinking'
    ? `<span class="cpu-orb sm" aria-hidden="true"></span><b>${note.text}</b>${thinkDots}<small class="dn-who"></small>`
    : `<span class="dn-tag dn-who"></span><b class="ax-${note.move.axis.toLowerCase()}">${describeCubeMove(note.move)}</b><span class="sch-badge">${t().schematic.after}</span>`;
}

/**
 * PCs: after a cube move is chosen, scrolls the panel to 「確定」 if it is out of sight (設定: 自動スクロール).
 * Only once a turn, so that choosing again never moves the panel under the player's finger. (On phones it is always in sight.)
 */
export function showConfirm(): void {
  if (!ui || isPhone() || !settings.autoScroll || reviewing || confirmShownPly === gs.ply) return;
  const card = ui.el.querySelector<HTMLElement>('.confirm-card');
  const row = card?.querySelector('.confirm-row');
  const panel = ui.el.querySelector('#controls');
  if (!card || !row || !panel) return;
  const bottom = Math.min(window.innerHeight, panel.getBoundingClientRect().bottom);
  if (row.getBoundingClientRect().bottom <= bottom) return;
  confirmShownPly = gs.ply;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  card.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
}

/**
 * On phones the board sits right under the top bar; on PCs the bar floats over the board, so the axis compass
 * starts below it. Either way the bar's height depends on what it holds.
 */
export function watchTopBar(el: HTMLElement, stage: HTMLElement, scene: Scene3D): ResizeObserver {
  const topbar = el.querySelector('.topbar') as HTMLElement;
  let topKey = '';
  const topRO = new ResizeObserver(() => {
    const h = topbar.offsetHeight;
    const floating = getComputedStyle(topbar).position === 'absolute';
    if (topKey === (topKey = `${h} ${floating}`)) return;
    el.style.setProperty('--top-h', `${h}px`);
    stage.style.setProperty('--gizmo-top', floating ? `${h - 6}px` : '0px');
    scene.syncLayout();
  });
  topRO.observe(topbar);
  return topRO;
}
