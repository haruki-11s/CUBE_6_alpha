// The help windows of steps ① and ②, and the pill under the board.
import { sound } from '../sound';
import { icon } from '../icons';
import { getLang, t } from '../i18n';
import { thinkDots } from '../parts';
import { placeToasts } from './notices';
import { ui } from './screen';
import { canPlaceNow, phase, selectedFrom } from './session';
import { deselectPiece } from './turn';
import { helpView, pillView } from './view';
import { setSetting } from '../prefs';

/** Step ① / ② floating help windows dismissed for the remainder of the current match only. */
let step1HelpHiddenMatch = false;
let step2HelpHiddenMatch = false;
/** Small popover menu over the × button of the active help window. */
let stepHelpMenuOpen = false;
let lastHelpRenderKey = '';
let helpOutsideCleanup: (() => void) | null = null;

/** A new match: the help windows closed for the match before come back. */
export function resetHelp(): void {
  step1HelpHiddenMatch = false;
  step2HelpHiddenMatch = false;
  stepHelpMenuOpen = false;
  lastHelpRenderKey = '';
}

export function closeHelp(): void {
  helpOutsideCleanup?.();
  helpOutsideCleanup = null;
  stepHelpMenuOpen = false;
  lastHelpRenderKey = '';
}

/** Esc: the small menu over the help window's × closes, if it is open. */
export function closeHelpMenu(): boolean {
  if (!stepHelpMenuOpen) return false;
  stepHelpMenuOpen = false;
  sound.click();
  renderStep1Help(true);
  return true;
}

/** Turned on again in the settings, a help window also comes back in the game that had hidden it. */
export function unhideHelp(step: 1 | 2): void {
  if (step === 1) step1HelpHiddenMatch = false;
  else step2HelpHiddenMatch = false;
}

/** Renders the frontmost Step ① / ② help window (with compact × popover) and stage Step ① pill. */
export function renderStep1Help(force = false): void {
  if (!ui) return;
  const host = ui.step1Help;
  const bar = ui.step1Bar;

  // Compact bottom-center stage pill (move-from selection / CPU thinking)
  const pill = pillView();
  bar.hidden = pill === null;
  if (pill === null) {
    bar.innerHTML = '';
  } else if (pill.kind === 'opp') {
    bar.innerHTML = `<div class="s1-stage-pill cpu" role="status"><span class="cpu-orb sm" aria-hidden="true"></span><b>${pill.text}</b>${thinkDots}${pill.who ? `<small>${pill.who}</small>` : ''}</div>`;
  } else {
    const C = t().controls;
    bar.innerHTML = `<div class="s1-stage-pill pick"><span>${C.selected} <b>${pill.cell}</b></span><button type="button" class="btn sm ghost" data-act="deselect">${C.reselect}<kbd>Esc</kbd></button></div>`;
    bar.querySelector('[data-act="deselect"]')?.addEventListener('click', () => deselectPiece());
  }

  const v = helpView({ 1: step1HelpHiddenMatch, 2: step2HelpHiddenMatch });
  if (v === null) {
    closeHelp();
    host.hidden = true;
    host.innerHTML = '';
    placeToasts();
    return;
  }

  const { step } = v;
  const key = `${step}:${phase}:${canPlaceNow() ? 1 : 0}:${selectedFrom === null ? 0 : 1}:${v.check ? 1 : 0}:${v.escapes ?? ''}:${stepHelpMenuOpen ? 1 : 0}:${getLang()}`;
  if (!force && key === lastHelpRenderKey && !host.hidden) return;
  lastHelpRenderKey = key;

  helpOutsideCleanup?.();
  helpOutsideCleanup = null;

  const C = t().controls;
  host.hidden = false;
  host.dataset['step'] = String(step);

  const checkHtml = v.check
    ? `<div class="check-note" role="alert"><b>${C.check}</b>${v.check}${v.escapes !== null ? `<span class="check-n">${C.escapes(v.escapes)}</span>` : ''}</div>`
    : '';

  const popHtml = stepHelpMenuOpen
    ? `<div class="s1h-pop" role="menu" aria-label="${C.helpDismissTitle}">
        <div class="s1h-pop-head">
          <span>${C.helpDismissTitle}</span>
          <button type="button" class="s1h-pop-x" data-s1h="temp" aria-label="${C.helpHideTemp}" title="${C.helpHideTemp}">${icon('close')}</button>
        </div>
        <button type="button" class="s1h-pop-btn" role="menuitem" data-s1h="temp">
          <b>${C.helpHideTemp}</b>
          <small>${C.helpHideTempSub}</small>
        </button>
        <button type="button" class="s1h-pop-btn" role="menuitem" data-s1h="forever">
          <b>${C.helpHideForever}</b>
          <small>${C.helpHideForeverSub}</small>
        </button>
      </div>`
    : '';

  host.innerHTML = `
    <section class="step1-help-card step-${step}" role="region" aria-labelledby="s1h-title">
      <button type="button" class="modal-x s1h-x" data-s1h="close" aria-haspopup="menu" aria-expanded="${stepHelpMenuOpen}" aria-label="${C.helpCloseAria}" title="${C.helpCloseAria}">${icon('close')}</button>
      ${popHtml}
      <div class="s1h-head">
        <span class="step-no">${step}</span>
        <span class="s1h-title" id="s1h-title">${v.title}</span>
        <span class="s1h-badge">${C.helpBadge}</span>
      </div>
      ${checkHtml}
      <p class="lead">${v.lead}</p>
    </section>`;
  placeToasts();

  const hideTemp = (): void => {
    sound.click();
    if (step === 1) step1HelpHiddenMatch = true;
    else step2HelpHiddenMatch = true;
    stepHelpMenuOpen = false;
    renderStep1Help(true);
  };

  host.querySelector<HTMLButtonElement>('[data-s1h="close"]')?.addEventListener('click', e => {
    e.stopPropagation();
    if (stepHelpMenuOpen) { hideTemp(); return; }
    sound.click();
    stepHelpMenuOpen = true;
    renderStep1Help(true);
  });

  if (stepHelpMenuOpen) {
    host.querySelectorAll<HTMLButtonElement>('[data-s1h="temp"]').forEach(b => {
      b.addEventListener('click', e => {
        e.stopPropagation();
        hideTemp();
      });
    });
    host.querySelector<HTMLButtonElement>('[data-s1h="forever"]')?.addEventListener('click', e => {
      e.stopPropagation();
      sound.click();
      stepHelpMenuOpen = false;
      setSetting(step === 1 ? 'showStep1Help' : 'showStep2Help', false);
    });
    const onOutside = (ev: PointerEvent): void => {
      const pop = host.querySelector('.s1h-pop');
      const xBtn = host.querySelector('[data-s1h="close"]');
      const target = ev.target as Node | null;
      if (target && (pop?.contains(target) || xBtn?.contains(target))) return;
      stepHelpMenuOpen = false;
      renderStep1Help(true);
    };
    document.addEventListener('pointerdown', onOutside, true);
    helpOutsideCleanup = () => document.removeEventListener('pointerdown', onOutside, true);
  }
}
