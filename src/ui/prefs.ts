// Applying the settings to what is on screen, and the buttons that switch them during a game.
import { sound } from './sound';
import { changeSetting, settings, SPEED_MULT, type Settings } from './settings';
import { setAnimSpeed } from './tween';
import { t } from './i18n';
import { renderStep1Help } from './play/help';
import { toast } from './play/notices';
import { syncTopButtons, ui, updatePreview } from './play/screen';

export function applySettings(): void {
  sound.configure(settings.sound, settings.volume);
  setAnimSpeed(SPEED_MULT[settings.animSpeed]);
  if (ui) {
    ui.scene.setShowSymbols(settings.showSymbols);
    ui.scene.setExplode(settings.explode);
    syncTopButtons();
    updatePreview();
    renderStep1Help();
  }
}

export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]): void {
  changeSetting(k, v);
  applySettings();
}

/** Sound off: its own sound still plays, so the mute comes after it (setSetting would cut it short). */
export function turnSoundOff(): void {
  changeSetting('sound', false);
  sound.playOffThenMute();
  if (ui) syncTopButtons();
}

export function toggleSound(): void {
  if (settings.sound) {
    turnSoundOff();
  } else {
    setSetting('sound', true);
    sound.unlock();
    sound.toggle(true);
  }
  toast(settings.sound ? t().game.soundOn : t().game.soundOff);
}

export function toggleSymbols(): void {
  setSetting('showSymbols', !settings.showSymbols);
  sound.toggle(settings.showSymbols);
  toast(settings.showSymbols ? t().game.symbolsOn : t().game.symbolsOff);
}

export function toggleExplode(): void {
  setSetting('explode', !settings.explode);
  sound.whoosh();
}
