// What the play screen shows at a time: the tabs on phones, the small and the enlarged board map on PCs.
import { sound } from '../sound';
import { ui } from './screen';
import { gs, oppActing, phase, reviewing } from './session';

let mobTab: 'ctl' | 'sch' = 'ctl';
let lastMobKey = '';
let pcMapExpanded = false;
let lastPcPhaseKey = '';

/** A new game screen: the tabs and the board map start as they always do, and their buttons work. */
export function wireLayout(el: HTMLElement): void {
  mobTab = 'ctl';
  lastMobKey = '';
  pcMapExpanded = false;
  lastPcPhaseKey = '';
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
  const isPcMiniStage = (): boolean =>
    el.dataset['pcPhase'] === 'step2'
    && window.matchMedia('(min-width: 761px)').matches;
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
  const isStep2 = (phase === 'step2' && gs.status === 'playing' && !oppActing()) || reviewing;
  const key = `${gs.ply}:${gs.status}:${phase}:${reviewing ? 1 : 0}`;
  if (phaseCheck && key !== lastMobKey) {
    lastMobKey = key;
    if (isStep2) mobTab = 'ctl';
    if (window.matchMedia('(max-width: 760px)').matches && window.scrollY > 0) {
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
  const isStep2 = phase === 'step2' || reviewing || gs.status !== 'playing';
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
