// The saved game, on this device only (the server keeps online games).
import { parseSave, type MatchInfo, type SaveData } from '../../core/save';
import { storageKey } from '../storage';
import { currentElapsed, tcUsed } from './clock';
import { gs, history, HISTORY_MAX, match, played, snapshot } from './session';

const SAVE_KEY = storageKey('cube6-save');

/** Saves the game in progress. A finished one is kept as finishGame saved it, until its result has been shown. */
export function persist(): void {
  if (gs.status === 'playing') saveGame();
}

/** Saves the game as it stands; a step that is still being shown counts as made. */
export function saveGame(): void {
  // the server keeps online games; a saved local game stays as it was
  if (match.mode === 'online') return;
  // the clock in the save includes the time already spent on the turn in progress
  const m: MatchInfo = match.mode === 'cpu' && match.clock
    ? { ...match, clock: { ...match.clock, left: { ...match.clock.left }, used: tcUsed(match.clock) } }
    : match;
  const data: SaveData = {
    v: 2, ...(played ?? snapshot()), history: history.slice(-HISTORY_MAX), elapsed: currentElapsed(), match: m,
  };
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
