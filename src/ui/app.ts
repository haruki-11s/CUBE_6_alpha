// The start of the app, the keyboard, and what happens when the page is left.
import { sound } from './sound';
import { settings } from './settings';
import { isModalOpen } from './modal';
import { setLang } from './i18n';
import { devHooks } from './devHooks';
import { clockOff, clockOn, tcPause, tcStart } from './play/clock';
import { closeHelpMenu } from './play/help';
import { persist } from './play/saved';
import { layerDragging, ui } from './play/screen';
import { busy, gs, locked, match, oppActing, phase, reviewing, selectedMove } from './play/session';
import { deselectPiece, doCubeMove, handleStep2Cancel, releaseSelection } from './play/turn';
import { applySettings, toggleExplode, toggleSound, toggleSymbols } from './prefs';
import { setRoot } from './root';
import { renderTitle } from './titleScreen';
import { showRules } from './windows';

function onKey(e: KeyboardEvent): void {
  if (!ui || e.defaultPrevented || isModalOpen()) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
  const k = e.key === 'Process'
    ? (e.code === 'KeyW' ? 'w' : e.code === 'KeyA' ? 'a' : e.code === 'KeyS' ? 's' : e.code === 'KeyD' ? 'd' : e.code === 'KeyQ' ? 'q' : e.code === 'KeyE' ? 'e' : e.key)
    : e.key;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (layerDragging && (k === 'Escape' || k === 'Enter')) { e.preventDefault(); return; }
  const scene = ui.scene;
  switch (k) {
    case 'Escape':
      if (oppActing()) break;
      if (closeHelpMenu()) break;
      if (reviewing) { if (!busy) releaseSelection(); }
      else if (phase === 'step2') handleStep2Cancel();
      else deselectPiece();
      break;
    case 'Enter': {
      if (gs.status !== 'playing') break; // the game's own Enter works during play only
      // Plain buttons keep their native Enter; on the move grid and the board map Enter means "confirm"
      // (an enlarged map closes with its own 「縮小」).
      const onButton = t?.tagName === 'BUTTON' && !t.classList.contains('op-btn');
      if (onButton && !t.closest('#schematic, [data-pc-mini-slot]')) return;
      if (phase === 'step2' && selectedMove && !locked()) {
        e.preventDefault();
        void doCubeMove(selectedMove);
      }
      break;
    }
    case 'm': case 'M': toggleSound(); break;
    case 'x': case 'X': toggleSymbols(); break;
    case 'v': case 'V': toggleExplode(); break;
    case 'h': case 'H': case '?': showRules(); break;
    case 'r': case 'R': case '1': sound.click(); scene.setView('iso'); break;
    case '2': sound.click(); scene.setView('front'); break;
    case '3': sound.click(); scene.setView('top'); break;
    case '4': sound.click(); scene.setView('side'); break;
    case 'a': case 'A': case 'ArrowLeft': e.preventDefault(); scene.orbit(0.2, 0); break;
    case 'd': case 'D': case 'ArrowRight': e.preventDefault(); scene.orbit(-0.2, 0); break;
    case 'w': case 'W': case 'ArrowUp': e.preventDefault(); scene.orbit(0, -0.15); break;
    case 's': case 'S': case 'ArrowDown': e.preventDefault(); scene.orbit(0, 0.15); break;
    case 'e': case 'E': case '+': case '=': case ';':
      if (!e.repeat) sound.click();
      scene.zoomBy(0.88);
      break;
    case 'q': case 'Q': case '-': case '_':
      if (!e.repeat) sound.click();
      scene.zoomBy(1 / 0.88);
      break;
    default: break;
  }
}

export function initApp(el: HTMLElement): void {
  setRoot(el);
  setLang(settings.lang);
  applySettings();
  const unlock = (): void => sound.unlock();
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
  document.addEventListener('keydown', onKey);
  // leaving the page suspends a local game: the play time and 持ち時間 stop until you come back
  // (online the clocks keep running, as they do for your opponent)
  document.addEventListener('visibilitychange', () => {
    if (!ui) return;
    if (document.hidden) { clockOff(); if (match.mode !== 'online') tcPause(); persist(); }
    else { clockOn(); tcStart(); }
  });
  window.addEventListener('pagehide', () => { if (ui) { clockOff(); tcPause(); persist(); } });
  devHooks();
  renderTitle();
}
