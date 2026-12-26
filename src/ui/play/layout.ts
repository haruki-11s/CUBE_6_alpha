/*
 * Where the play screen has its things, and what is in view at a time: the tabs on phones, the small and the enlarged
 * board map on PCs, the height of the top bar, scrolling to 「確定」. What they show comes from view.ts.
 */
import { sound } from '../sound';
import { settings } from '../settings';
import { Scene3D } from '../scene3d';
import { ui } from './screen';
import { gs, phase, reviewing } from './session';
import { pcStep2, phoneStep2 } from './view';

/** The same border as in the stylesheets: phone.css up to 760 px, pc.css from 761 px. */
const isPhone = (): boolean => window.matchMedia('(max-width: 760px)').matches;
const isPc = (): boolean => window.matchMedia('(min-width: 761px)').matches;

let mobTab: 'ctl' | 'sch' = 'ctl';
let lastMobKey = '';
let pcMapExpanded = false;
let lastPcPhaseKey = '';
/** The turn (its gs.ply) in which 「確定」 was scrolled into view, at most once a turn. */
let confirmShownPly = -1;

/** A new game screen: the tabs and the board map start as they always do, and their buttons work. */
export function wireLayout(el: HTMLElement): void {
  mobTab = 'ctl';
  lastMobKey = '';
  pcMapExpanded = false;
  lastPcPhaseKey = '';
  confirmShownPly = -1;
  el.querySelectorAll<HTMLButtonElement>('.mob-tabs [data-mob-tab]').forEach(b => {
    b.addEventListener('click', () => {
      const nextTab = b.dataset['mobTab'] as 'ctl' | 'sch';
      if (mobTab === nextTab) return;
      sound.click();
      mobTab = nextTab;
      syncMobileTabs();
    });
  });
  const setExpanded = (exp: boolean): void => {
    pcMapExpanded = exp;
    el.dataset['pcMapExp'] = String(pcMapExpanded);
    const zBtn = el.querySelector<HTMLButtonElement>('[data-sch-zoom]');
    if (zBtn) zBtn.setAttribute('aria-expanded', String(pcMapExpanded));
  };
  // after a click the map's button lets go of the focus, so that Enter keeps meaning "confirm"
  const dropFocus = (e: MouseEvent): void => { if (e.detail > 0) (document.activeElement as HTMLElement | null)?.blur(); };
  const schEl = el.querySelector<HTMLElement>('#schematic');
  const isPcMiniStage = (): boolean => el.dataset['pcPhase'] === 'step2' && isPc();
  // Clicking anywhere on the mini board map during Step 2 expands it smoothly
  schEl?.addEventListener('click', e => {
    if (!isPcMiniStage()) return;
    if (!pcMapExpanded) {
      e.stopPropagation();
      e.preventDefault();
      sound.click();
      setExpanded(true);
      dropFocus(e);
    }
  }, true);
  el.querySelector<HTMLButtonElement>('[data-sch-zoom]')?.addEventListener('click', e => {
    e.stopPropagation();
    if (!isPcMiniStage()) return;
    sound.click();
    setExpanded(!pcMapExpanded);
    dropFocus(e);
  });
  el.querySelector<HTMLButtonElement>('[data-pc-mini-slot]')?.addEventListener('click', e => {
    if (!pcMapExpanded) return;
    sound.click();
    setExpanded(false);
    dropFocus(e);
  });
}

export function syncMobileTabs(phaseCheck = false): void {
  if (!ui) return;
  const isStep2 = phoneStep2();
  const key = `${gs.ply}:${gs.status}:${phase}:${reviewing ? 1 : 0}`;
  if (phaseCheck && key !== lastMobKey) {
    lastMobKey = key;
    if (isStep2) mobTab = 'ctl';
    if (isPhone() && window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }
  ui.el.dataset['mobStep2'] = String(isStep2);
  ui.el.dataset['mobTab'] = mobTab;
  ui.el.querySelectorAll<HTMLButtonElement>('.mob-tabs [data-mob-tab]').forEach(b => {
    b.setAttribute('aria-selected', String(b.dataset['mobTab'] === mobTab));
  });
  syncPcLayoutState(phaseCheck);
}

function syncPcLayoutState(phaseCheck = false): void {
  if (!ui) return;
  const isStep2 = pcStep2();
  const pcPhase = isStep2 ? 'step2' : 'step1';
  const key = `${gs.ply}:${gs.status}:${pcPhase}:${reviewing ? 1 : 0}`;
  if (phaseCheck && key !== lastPcPhaseKey) {
    lastPcPhaseKey = key;
    if (pcMapExpanded) {
      pcMapExpanded = false;
    }
  }
  if (!isStep2) pcMapExpanded = false;
  ui.el.dataset['pcPhase'] = pcPhase;
  ui.el.dataset['pcMapExp'] = String(pcMapExpanded);
  const zBtn = ui.el.querySelector<HTMLButtonElement>('[data-sch-zoom]');
  if (zBtn) zBtn.setAttribute('aria-expanded', String(pcMapExpanded));
}

/** Phones: the tab of the map says that it shows the board after the chosen cube move. */
export function showTabBadge(on: boolean): void {
  const badge = ui?.el.querySelector<HTMLElement>('.mob-tab-badge');
  if (badge) badge.hidden = !on;
}

/**
 * After a cube move is chosen: scrolls to 「確定」 if it is out of sight (設定: 自動スクロール).
 * Only once a turn, so that choosing again never moves the panel under the player's finger.
 */
export function showConfirm(): void {
  if (!ui || !settings.autoScroll || reviewing || confirmShownPly === gs.ply) return;
  const card = ui.el.querySelector<HTMLElement>('.confirm-card');
  const row = card?.querySelector('.confirm-row');
  const panel = ui.el.querySelector('#controls');
  if (!card || !row || !panel) return;
  // the panel itself scrolls on PCs, the whole page on phones
  const bottom = Math.min(window.innerHeight, panel.getBoundingClientRect().bottom);
  if (row.getBoundingClientRect().bottom <= bottom) return;
  confirmShownPly = gs.ply;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  card.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
}

/**
 * On phones the pinned board sits right under the top bar; on PCs the bar floats over the board,
 * so the axis compass starts below it. Either way the bar's height depends on what it holds.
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
