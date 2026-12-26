// The saved game, on this device only (the server keeps online games).
import { parseSave, type MatchInfo, type SaveData } from '../../core/save';
import { storageKey } from '../storage';
import { currentElapsed, tcUsed } from './clock';
import { gs, history, HISTORY_MAX, match, snapshot } from './session';

const SAVE_KEY = storageKey('cube6-save');

export function persist(): void {
  // the server keeps online games; a saved local game stays as it was
  if (match.mode === 'online') return;
  if (gs.status !== 'playing') { clearSave(); return; }
  // the clock in the save includes the time already spent on the turn in progress
  const m: MatchInfo = match.mode === 'cpu' && match.clock
    ? { ...match, clock: { ...match.clock, left: { ...match.clock.left }, used: tcUsed(match.clock) } }
    : match;
  const data: SaveData = { v: 2, ...snapshot(), history: history.slice(-HISTORY_MAX), elapsed: currentElapsed(), match: m };
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch { /* quota / private mode */ }
}

export function readSave(): SaveData | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? parseSave(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function clearSave(): void {
  try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
}
