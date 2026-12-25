import { Scene3D, type CameraBasis, type LayerPick, type ViewPreset } from './scene3d';
import { Schematic, type SchematicState } from './schematic';
import { Controls, type ClockFace, type ControlEvent, type Outcome } from './controls';
import {
  initialGameState, legalPlacements, legalMoves, legalCubeMoves, allCubeMoves,
  applyStep1Place, applyStep1Move, resolveAfterCubeMove, applyFullTurn,
  applyCubeMove, movePermutation, movesEqual, completedLines,
  inCheck, checkLines, breakingMoves, isMate,
} from '../core/game';
import { parseSave, type LogEntry, type MatchInfo, type SaveData, type SavedPhase, type Snapshot } from '../core/save';
import type { Line } from '../core/lines';
import type { Axis, CubeMove, GameState, Mark, Player, Step1Action } from '../core/types';
import { LEVEL_PARAMS, type CpuLevel } from '../core/ai';
import { describeMove, describeStep1, cellName } from '../core/notation';
import {
  CLOCK_PRESETS, fmtClock, mainAfterTurn, newClock, presetLabel, turnTime,
  type ClockInfo, type ClockPreset,
} from '../core/clock';
import { sound } from './sound';
import { describeCubeMove, renderCubePad } from './cubePad';
import {
  loadSettings, saveSettings, SPEED_MULT, TURN_LIMITS,
  type Settings, type AnimSpeed, type FirstPlayer, type CpuOrder,
} from './settings';
import { setAnimSpeed, wait } from './tween';
import { openModal, isModalOpen, type ModalAction, type ModalHandle } from './modal';
import { icon, type IconName } from './icons';
import { rulesHTML } from './rules';
import { getLang, isLang, LANGS, setLang, t, type Lang } from './i18n';
import { adSlot, adsOn, fillAds } from './ads';
import { APP_VERSION, PLAYER_COLORS, other } from './theme';
import { CpuClient } from './cpu';
import {
  NORMAL_LEVELS, HIDDEN_LEVEL, levelLabel, loadProgress, recordResult, resetRecords, type GameResult,
} from './cpuProfile';
import {
  formatRoomCode, isRoomCode, MATE_REVIEW_MS, normalizeRoomCode, ONLINE_CLOCK, rankingPeriod, RECONNECT_MS, timeUntil,
  type RankingKind,
} from '../core/online';
import type { ClockSync, GameSnapshot, Turn } from '../core/protocol';
import {
  breakServerLink, isAbort, NetError, online, previewConfig, previewRoom,
  type EndMsg, type GameLink, type MatchFound, type NetErrorCode, type RankingData, type RankingRow, type TurnMsg,
} from './online';
import { storageKey } from './storage';

type Phase = SavedPhase;

/** An online game. It is never saved on this device: the server keeps it. */
interface OnlineMatch {
  mode: 'online';
  found: MatchFound;
  clock: ClockInfo;
  undos: number;
  /** The connection to the game room. */
  link: GameLink;
}

/** What the room said, played in order between animations (performance.now() when it arrived). */
type NetEvent =
  | { k: 'turn'; turn: TurnMsg; at: number }
  | { k: 'playOn'; clock: ClockSync; at: number }
  | { k: 'end'; end: EndMsg; at: number }
  | { k: 'state'; state: GameSnapshot; at: number };
type GameMatch = MatchInfo | OnlineMatch;

interface GameUI {
  el: HTMLElement;
  scene: Scene3D;
  schematic: Schematic;
  controls: Controls;
  /** Top bar: each player's hand and clock left and right, the turn status in between. */
  hud: HTMLElement;
  banner: HTMLElement;
  startSplash: HTMLElement;
  toasts: HTMLElement;
  step1Bar: HTMLElement;
  step1Help: HTMLElement;
  live: HTMLElement;
  topRO: ResizeObserver;
}

// ── App state ──────────────────────────────────────────────────────────────
let root: HTMLElement;
let settings: Settings = loadSettings();
let ui: GameUI | null = null;
let title: { stop: () => void } | null = null;

let gs: GameState = initialGameState();
let phase: Phase = 'step1';
let selectedFrom: number | null = null;
let lastMoved: number | null = null;
let log: LogEntry[] = [];
let history: Snapshot[] = [];
let busy = false;
let hoverMove: CubeMove | null = null;
let selectedMove: CubeMove | null = null;
let peekLast = false;
let resultModal: ModalHandle | null = null;
let mobTab: 'ctl' | 'sch' = 'ctl';
let lastMobKey = '';
let pcMapExpanded = false;
let lastPcPhaseKey = '';
/** Step ① / ② floating help windows dismissed for the remainder of the current match only. */
let step1HelpHiddenMatch = false;
let step2HelpHiddenMatch = false;
/** Small popover menu over the × button of the active help window. */
let stepHelpMenuOpen = false;
let lastHelpRenderKey = '';
let helpOutsideCleanup: (() => void) | null = null;
let hoverLayer: LayerPick | null = null;
let padMode: 'rotate' | 'slide' = 'rotate';
let padOpenAxis: Axis | null = null;
let padSelectedSlice: LayerPick | null = null;
let padCamUpdater: ((basis: CameraBasis) => void) | null = null;
/** A layer is being dragged on the cube pad: Esc and Enter wait until it is let go. */
let layerDragging = false;
/** The turn (its gs.ply) in which 「確定」 was scrolled into view, at most once a turn. */
let confirmShownPly = -1;

// ── Opponent: a second person on this device, the CPU, or someone online ───────
let match: GameMatch = { mode: 'local', undos: 0 };
let cpu: CpuClient | null = null;
/** The CPU's turn is in progress (thinking or showing its move): the human can only watch / take back. */
let cpuActing = false;
/** Bumped to abandon a CPU turn (待った, quitting, new game). */
let cpuToken = 0;
/** The finished game's result as counted in the records (reverted by 待った). */
let recorded: { level: CpuLevel; result: GameResult } | null = null;
let justUnlocked = false;
let lastBusyToast = 0;
/** 「盤面を確認する」: after 詰み the final board is open for previewing cube moves. */
let reviewing = false;
/** Removes the title screen's document listeners (its two menus and Esc). */
let titleUiCleanup: (() => void) | null = null;

// ── Online (the room decides; this screen shows what it says) ──
/** Online, after you were mated: when your time to check the board ends (performance.now()); 0 = none. */
let reviewUntil = 0;
/** Your opponent's connection dropped: when they lose unless it comes back; 0 = connected. */
let oppDropUntil = 0;
/** Your connection dropped: when you lose unless it comes back; 0 = connected. */
let selfDropUntil = 0;
/** "Your opponent is checking the board", while it is shown. */
let waitModal: ModalHandle | null = null;
/** The room's messages, played one at a time between animations. */
let netQueue: NetEvent[] = [];
let netBusy = false;
/** The room's game arrived while the match was being announced (before the game screen). */
let earlyState: GameSnapshot | null = null;
/** Your opponent's move is being shown: doCubeMove must not send it back to the room. */
let applyingRemote = false;
/** The room has said the result is final. */
let netFinal = false;
/** You mated your opponent and wait while they check the board: how that ended. */
let reviewWait: ((how: 'final' | 'playOn' | 'gone') => void) | null = null;
/** You asked for a rematch and wait for the answer. */
let rematchWait: { found: (f: MatchFound) => void; left: () => void } | null = null;
/** Your opponent has left the room (no rematch). */
let oppLeft = false;
/** Your opponent asks for a rematch (合言葉). */
let oppWantsRematch = false;
const pause = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));

let elapsed = 0;
let clockStart = 0;
let clockRunning = false;

// ── 持ち時間 (CPU games on a clock) ──
let tcRunning = false;
let tcSince = 0;
let tcTicker = 0;
/** The CPU's turn is waiting for a dialog to close: its clock is held. */
let tcHold = false;
/** Last 秒読み second that was announced (tick sound). */
let tcAnnounced = -1;
/** The "main time used up" alert was given this turn. */
let tcByoShown = false;

const SAVE_KEY = storageKey('cube6-save');
const HISTORY_MAX = 80;

// ── Persistence ────────────────────────────────────────────────────────────
function snapshot(): Snapshot {
  return structuredClone({ gameState: gs, phase, selectedFrom, lastMoved, log });
}

function persist(): void {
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

function readSave(): SaveData | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? parseSave(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function clearSave(): void {
  try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
}

// ── Clock (active play time only) ──────────────────────────────────────────
function clockOn(): void {
  if (!clockRunning && gs.status === 'playing') { clockStart = performance.now(); clockRunning = true; }
}
function clockOff(): void {
  if (clockRunning) { elapsed += performance.now() - clockStart; clockRunning = false; }
}
function currentElapsed(): number {
  return elapsed + (clockRunning ? performance.now() - clockStart : 0);
}
function fmtTime(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ── 持ち時間: main time, then 秒読み for every turn; running out loses ──────
function gameClock(): ClockInfo | null {
  return match.mode === 'local' ? null : match.clock;
}
function tcUsed(c: ClockInfo): number {
  return c.used + (tcRunning ? performance.now() - tcSince : 0);
}
/** Start / resume the clock of the player to move. */
function tcStart(): void {
  // online, the clock keeps running while the page is in the background
  if (!gameClock() || !ui || tcRunning || tcHold || gs.status !== 'playing' || (document.hidden && match.mode !== 'online')) return;
  tcSince = performance.now();
  tcRunning = true;
}
function tcPause(): void {
  const c = gameClock();
  if (!c || !tcRunning) return;
  c.used += performance.now() - tcSince;
  tcRunning = false;
}
/** `p` confirmed its cube move: charge the turn to its main time. */
function tcEndTurn(p: Player): void {
  const c = gameClock();
  if (!c) return;
  tcPause();
  c.left[p] = mainAfterTurn(c.left[p], c.used);
  c.used = 0;
  tcAnnounced = -1;
  tcByoShown = false;
}
function clockFaces(): Record<Player, ClockFace> | null {
  const c = gameClock();
  if (!c) return null;
  // online, "used" is negative until the clock starts (the countdown, or the last move being shown)
  const used = Math.max(0, tcUsed(c));
  const face = (p: Player): ClockFace => {
    const active = gs.status === 'playing' && gs.current === p;
    const tt = turnTime(c, c.left[p], active ? used : 0);
    if (tt.phase === 'main') return { text: fmtClock(tt.ms), state: !active ? 'idle' : tt.ms <= 30_000 ? 'low' : 'run' };
    return { text: t().hud.byoyomi(Math.ceil(tt.ms / 1000)), state: active ? 'byo' : 'idle', sec: true };
  };
  return { O: face('O'), X: face('X') };
}
/** Live clock update in the top bar, without rebuilding it. */
function renderClocks(): void {
  if (!ui) return;
  const f = clockFaces();
  if (!f) return;
  for (const p of ['O', 'X'] as const) {
    const el = ui.hud.querySelector<HTMLElement>(`[data-clock="${p}"]`);
    if (!el) continue;
    const cls = `hud-clock ${f[p].state}${f[p].sec ? ' sec' : ''}`;
    if (el.className !== cls) el.className = cls;
    const b = el.querySelector('b');
    if (b && b.textContent !== f[p].text) b.textContent = f[p].text;
  }
}
function tcTick(): void {
  const c = gameClock();
  if (!c || !ui) return;
  renderClocks();
  onlineTick();
  if (!tcRunning || gs.status !== 'playing' || match.mode === 'local') return;
  const p = gs.current;
  const tt = turnTime(c, c.left[p], tcUsed(c));
  if (tt.phase === 'out') {
    // an animation in progress finishes first; online, the room decides (its word comes as "end")
    if (!busy && match.mode !== 'online') timeOut(p);
    return;
  }
  if (tt.phase !== 'byoyomi' || p !== mySide()) return;
  if (!tcByoShown) {
    tcByoShown = true;
    if (c.left[p] > 0) {
      sound.byoyomi();
      toast(t().toast.byoyomi(c.byoyomiMs / 1000), 'warn');
    }
  }
  const sec = Math.ceil(tt.ms / 1000);
  if (sec !== tcAnnounced) {
    tcAnnounced = sec;
    if (sec === 5) sound.warn5();
    else if (sec <= 4 && sec >= 1) sound.tick(true, sec % 2 === 1);
    else if (sec === 10 && sec * 1000 < c.byoyomiMs) sound.tick10();
    else if (sec % 10 === 0 && sec * 1000 < c.byoyomiMs) sound.tick(false);
  }
}
function timeOut(p: Player): void {
  if (!ui || gs.status !== 'playing') return;
  cancelCpu();
  tcPause();
  const c = gameClock();
  if (c) { c.left[p] = 0; c.used = 0; }
  gs = { ...gs, status: `win:${other(p)}`, winReason: 'timeout' };
  if (phase === 'step1-move-from') phase = 'step1';
  selectedFrom = null;
  selectedMove = null;
  hoverMove = null;
  void finishGame();
}

// ── Settings ───────────────────────────────────────────────────────────────
function applySettings(): void {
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

function setSetting<K extends keyof Settings>(k: K, v: Settings[K]): void {
  settings = { ...settings, [k]: v };
  saveSettings(settings);
  applySettings();
}

// ═══════════════════════════════ Title screen ══════════════════════════════

/** Which list the title menu shows: the main list, or the choices inside ローカル / インターネット / 戦績. */
type TitleView = 'main' | 'local' | 'online' | 'records';
let titleView: TitleView = 'main';

/** A small English label beside a Japanese one ("SETTINGS"); the English UI has none. */
const tag = (s: string): string => (s ? `<small>${s}</small>` : '');

function renderTitle(): void {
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
 * Everything on the title screen but the 3D demo: the language button (top left), the ≡ menu
 * (top right), the logo with the menu, and the footer. A language change rebuilds it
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
    </div>
    <footer class="title-foot" data-title-ui>${T.foot(APP_VERSION)}</footer>
    ${adSlot('title', undefined, 'data-title-ui')}`);
  renderTitleMenu(settled);
  if (ads) fillAds(host);

  const settingsBtn = host.querySelector<HTMLButtonElement>('.title-corner [data-act="settings"]');
  const onSettings = (): void => { showSettings(); };
  settingsBtn?.addEventListener('click', onSettings);
  const cleanups = [
    () => settingsBtn?.removeEventListener('click', onSettings),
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
    const resumeInfo = !save ? ''
      : save.match.mode === 'cpu'
        ? T.resumeCpu(levelLabel(save.match.level), save.gameState.ply + 1)
        : T.resumeTwo(PLAYER_COLORS[save.gameState.current].symbol, save.gameState.ply + 1);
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

/** A button that opens a small menu (≡: 設定・EXIT, or the languages). Returns its cleanup. */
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

/** ランダム対戦 / 合言葉で遊ぶ: not built yet. */
function showOnline(name: string): void {
  openModal({
    title: name, subtitle: t().title.onlineTag,
    content: t().online.soon,
  });
}

/** 戦績: wins / losses / draws against each CPU level (kept in this browser). */
function showRecords(note?: string): void {
  const R = t().records;
  const prog = loadProgress();
  const levels: CpuLevel[] = [...NORMAL_LEVELS, HIDDEN_LEVEL];
  const rate = (w: number, n: number): string => (n ? `${Math.round((w / n) * 100)}%` : '—');
  let tw = 0, tl = 0, td = 0;
  const rows = levels.map(l => {
    const locked = l === HIDDEN_LEVEL && !prog.unlocked;
    const bars = Array.from({ length: 6 }, (_, i) => `<i class="${i < l ? 'on' : ''}"></i>`).join('');
    if (locked) {
      return `<tr class="secret locked">
        <th scope="row"><span class="rec-lv"><span class="lv-num">${icon('lock')}Lv.${l}</span><span class="lv-meter" aria-hidden="true">${bars}</span></span></th>
        <td colspan="4" class="rec-locked">${R.locked}</td></tr>`;
    }
    const r = prog.records[l];
    tw += r.w; tl += r.l; td += r.d;
    return `<tr class="${l === HIDDEN_LEVEL ? 'secret' : ''}">
      <th scope="row"><span class="rec-lv"><span class="lv-num">Lv.${l}</span><span class="lv-meter" aria-hidden="true">${bars}</span></span></th>
      <td>${r.w}</td><td>${r.l}</td><td>${r.d}</td><td class="rate">${rate(r.w, r.w + r.l + r.d)}</td></tr>`;
  }).join('');
  const hasAny = tw + tl + td > 0;
  const m = openModal({
    title: R.title, subtitle: R.tag, className: 'records-modal',
    content: `<table class="records">
        <thead><tr><th scope="col">CPU</th><th scope="col">${R.win}</th><th scope="col">${R.loss}</th><th scope="col">${R.draw}</th><th scope="col">${R.rate}</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><th scope="row">${R.total}</th><td>${tw}</td><td>${tl}</td><td>${td}</td><td class="rate">${rate(tw, tw + tl + td)}</td></tr></tfoot>
      </table>
      <div class="records-foot">
        <p class="records-note">${R.note}</p>
        <button type="button" class="btn sm danger" data-act="reset-records"${hasAny ? '' : ' disabled'}>${R.reset}</button>
      </div>
      ${note ? `<p class="set-note records-status" role="status">${icon('check')}${note}</p>` : ''}`,
  });
  m.el.querySelector('[data-act="reset-records"]')?.addEventListener('click', () => {
    m.close(true);
    setTimeout(confirmResetRecordsStep1, 0);
  });
}

function confirmResetRecordsStep1(): void {
  const R = t().records;
  openModal({
    title: R.resetTitle,
    content: `<p>${R.resetAsk1}</p>`,
    actions: [
      { label: t().common.cancel, kind: 'ghost', autofocus: true, onClick: () => { setTimeout(() => showRecords(), 0); } },
      { label: R.resetNext, kind: 'danger', onClick: () => { setTimeout(confirmResetRecordsStep2, 0); } },
    ],
  });
}

function confirmResetRecordsStep2(): void {
  const R = t().records;
  openModal({
    title: R.resetTitle,
    content: `<p>${R.resetAsk2}</p>`,
    actions: [
      { label: t().common.cancel, kind: 'ghost', autofocus: true, onClick: () => { setTimeout(() => showRecords(), 0); } },
      {
        label: R.resetConfirm, kind: 'danger', onClick: () => {
          resetRecords();
          setTimeout(() => showRecords(R.resetDone), 0);
        },
      },
    ],
  });
}

// ═══════════════════════════════ Online ════════════════════════════════════
// Each step closes its window before the next one opens (windows are never stacked).

const dots = '<span class="think-dots" aria-hidden="true"><i></i><i></i><i></i></span>';

/** The buttons of a window are disabled while it waits; the last one shows what is going on. */
function setActionsBusy(m: ModalHandle, on: boolean, label = ''): void {
  const btns = [...m.el.querySelectorAll<HTMLButtonElement>('.modal-actions .btn')];
  btns.forEach(b => { b.disabled = on; });
  const main = btns[btns.length - 1];
  if (!main) return;
  if (on) {
    main.dataset['label'] = main.dataset['label'] ?? main.textContent ?? '';
    main.innerHTML = `${label}${dots}`;
  } else if (main.dataset['label'] !== undefined) {
    main.textContent = main.dataset['label'];
  }
}

/** 利用規約 / プライバシーポリシー: links that say "coming soon" in place until the texts exist. */
function docLinks(): string {
  const O = t().online;
  return `<div class="net-docs"><button type="button" class="link-btn" data-doc="terms">${O.terms}</button>`
    + `<button type="button" class="link-btn" data-doc="privacy">${O.privacy}</button></div><p class="net-doc-note" hidden></p>`;
}
function wireDocLinks(host: HTMLElement): void {
  const O = t().online;
  const note = host.querySelector<HTMLElement>('.net-doc-note');
  host.querySelectorAll<HTMLButtonElement>('[data-doc]').forEach(b => b.addEventListener('click', () => {
    sound.click();
    if (!note) return;
    note.hidden = false;
    note.textContent = O.docSoon(b.dataset['doc'] === 'privacy' ? O.privacy : O.terms);
  }));
}

/** ランダム対戦 / 合言葉で遊ぶ, after the first-time welcome. */
function startOnline(kind: 'random' | 'code'): void {
  if (!online.available()) { showOnline(kind === 'random' ? t().title.random : t().title.code); return; }
  const go = (): void => { if (kind === 'random') openMatching(); else openCodeMenu(); };
  if (online.profile()) go();
  else openWelcome(go);
}

/** The first time only: what online play is, the automatic name, and the terms to agree to. */
function openWelcome(next: () => void): void {
  const O = t().online;
  const body = document.createElement('div');
  body.className = 'net-welcome';
  body.innerHTML = `
    <p class="net-lead">${O.welcomeLead}</p>
    <ul class="net-points">
      <li>${icon('users')}<span>${O.welcomeName}</span></li>
      <li>${icon('eye')}<span>${O.welcomePrivacy}</span></li>
      <li>${icon('timer')}<span>${O.ruleClock}</span></li>
    </ul>
    ${docLinks()}`;
  wireDocLinks(body);
  let registering = false;
  const m = openModal({
    title: O.welcomeTitle, subtitle: O.welcomeTag, content: body, className: 'net-modal',
    actions: [
      { label: t().title.back, kind: 'ghost' },
      {
        label: O.agree, kind: 'primary', onClick: () => {
          if (registering) return false;
          registering = true;
          setActionsBusy(m, true, O.registering);
          online.register().then(
            () => { m.close(true); next(); },
            e => { m.close(true); showNetError(e, () => openWelcome(next)); },
          );
          return false;
        },
      },
    ],
  });
}

/** Online play cannot go on: no connection, paused for now, or this page is out of date. */
function showNetError(e: unknown, retry?: () => void): void {
  if (isAbort(e)) return;
  const O = t().online;
  const err = e instanceof NetError ? e : new NetError('offline');
  if (err.code === 'outdated') {
    openModal({
      title: O.outdatedTitle, content: `<p>${O.outdated}</p>`,
      actions: [
        { label: t().common.close, kind: 'ghost' },
        { label: O.reload, kind: 'primary', onClick: () => { location.reload(); } },
      ],
    });
    return;
  }
  if (err.code === 'paused') {
    const at = err.resumeAt ? new Date(err.resumeAt).toLocaleTimeString(getLang(), { hour: 'numeric', minute: '2-digit' }) : '';
    openModal({ title: O.pausedTitle, content: `<p>${O.paused(at)}</p>` });
    return;
  }
  const actions: ModalAction[] | undefined = retry
    ? [
      { label: t().title.back, kind: 'ghost' },
      { label: O.retry, kind: 'primary', onClick: () => { setTimeout(retry, 0); } },
    ]
    : undefined;
  openModal({ title: O.offlineTitle, content: `<p>${O.offline}</p>`, actions });
}

/** ランダム対戦: looking for an opponent (ranked). */
function openMatching(): void {
  const O = t().online;
  const ctrl = new AbortController();
  const body = document.createElement('div');
  body.className = 'net-search';
  body.innerHTML = `
    <div class="net-radar" aria-hidden="true"><i></i><i></i><i></i><span>${icon('shuffle')}</span></div>
    <p class="net-status" role="status">${O.searching}${dots}</p>
    <p class="net-time" data-elapsed>0:00</p>
    <div class="net-chips"><span>${icon('timer')}${O.ruleClock}</span><span class="ranked">${icon('trophy')}${O.ranked}</span></div>
    <p class="net-me">${O.yourName(online.profile()?.name ?? '')}</p>`;
  const t0 = performance.now();
  const timeEl = body.querySelector<HTMLElement>('[data-elapsed]');
  const tick = window.setInterval(() => { if (timeEl) timeEl.textContent = fmtTime(performance.now() - t0); }, 250);
  const m = openModal({
    title: O.randomTitle, subtitle: O.randomTag, content: body, className: 'net-modal',
    actions: [{ label: O.stop, kind: 'ghost' }],
    onClose: () => { window.clearInterval(tick); ctrl.abort(); },
  });
  online.findRandom(ctrl.signal).then(
    found => { m.close(true); announceMatch(found); },
    e => { if (isAbort(e)) return; m.close(true); showNetError(e, openMatching); },
  );
}

/** 合言葉で遊ぶ: make a code, or enter one. */
function openCodeMenu(): void {
  const O = t().online;
  const body = document.createElement('div');
  body.className = 'net-code-menu';
  body.innerHTML = `
    <button type="button" class="code-choice primary" data-act="create">${icon('key')}<span><b>${O.codeCreate}</b><small>${O.codeCreateSub}</small></span></button>
    <button type="button" class="code-choice" data-act="enter">${icon('keypad')}<span><b>${O.codeEnter}</b><small>${O.codeEnterSub}</small></span></button>
    <p class="net-note">${icon('trophy')}${O.codeNote}</p>`;
  const m = openModal({
    title: O.codeTitle, subtitle: O.codeTag, content: body, className: 'net-modal',
  });
  body.querySelectorAll<HTMLButtonElement>('.code-choice').forEach(b => {
    b.addEventListener('pointerenter', () => sound.hover());
    b.addEventListener('click', () => {
      m.close(true);
      if (b.dataset['act'] === 'create') openCodeCreate();
      else openCodeJoin();
    });
  });
}

/** 合言葉を作る: a 6-digit number to pass on; the game starts when the other player enters it. */
function openCodeCreate(): void {
  const O = t().online;
  const ctrl = new AbortController();
  const body = document.createElement('div');
  body.className = 'net-code';
  body.innerHTML = `
    <p class="net-lead">${O.codeShowLead}</p>
    <div class="code-show"><span class="code-big" data-code>– – –</span>
      <button type="button" class="btn sm" data-act="copy" disabled>${icon('copy')}${O.copy}</button></div>
    <p class="net-status" role="status">${O.waiting}${dots}</p>
    <p class="net-expire" data-expire>&nbsp;</p>
    <p class="net-note">${icon('trophy')}${O.unranked}</p>`;
  let tick = 0;
  const m = openModal({
    title: O.codeCreate, subtitle: O.codeTag, content: body, className: 'net-modal',
    actions: [{ label: O.stop, kind: 'ghost' }],
    onClose: () => { window.clearInterval(tick); ctrl.abort(); },
  });
  const codeEl = body.querySelector<HTMLElement>('[data-code]');
  const expEl = body.querySelector<HTMLElement>('[data-expire]');
  const copyBtn = body.querySelector<HTMLButtonElement>('[data-act="copy"]');
  online.createRoom(ctrl.signal)
    .then(room => {
      if (codeEl) codeEl.textContent = formatRoomCode(room.code);
      if (copyBtn) {
        copyBtn.disabled = false;
        copyBtn.addEventListener('click', () => {
          sound.click();
          void navigator.clipboard?.writeText(room.code).then(() => { copyBtn.innerHTML = `${icon('check')}${O.copied}`; }, () => undefined);
        });
      }
      const upd = (): void => { if (expEl) expEl.textContent = O.codeExpires(fmtClock(room.expiresAt - Date.now())); };
      upd();
      tick = window.setInterval(upd, 500);
      return online.waitRoom(room.code, room.expiresAt, ctrl.signal);
    })
    .then(
      found => {
        m.close(true);
        if (found) { announceMatch(found); return; }
        openModal({ title: O.codeCreate, content: `<p>${O.codeExpired}</p>` });
      },
      e => { if (isAbort(e)) return; m.close(true); showNetError(e, openCodeCreate); },
    );
}

/** 合言葉を入れる: the number the other player made. */
function openCodeJoin(): void {
  const O = t().online;
  let ctrl: AbortController | null = null;
  let joining = false;
  const body = document.createElement('div');
  body.className = 'net-code';
  body.innerHTML = `
    <label class="code-label" for="code-in">${O.codeInputLabel}</label>
    <input id="code-in" class="code-input" type="text" inputmode="numeric" autocomplete="off" autocapitalize="off"
      spellcheck="false" maxlength="9" placeholder="000 000" aria-describedby="code-err">
    <p class="code-err" id="code-err" role="alert"></p>
    <p class="net-note">${icon('trophy')}${O.unranked}</p>`;
  const input = body.querySelector('input') as HTMLInputElement;
  const err = body.querySelector('.code-err') as HTMLElement;
  const m = openModal({
    title: O.codeEnter, subtitle: O.codeTag, content: body, className: 'net-modal',
    actions: [
      { label: t().title.back, kind: 'ghost' },
      { label: O.codeStart, kind: 'primary', onClick: () => { submit(); return false; } },
    ],
    onClose: () => ctrl?.abort(),
  });
  const startBtn = [...m.el.querySelectorAll<HTMLButtonElement>('.modal-actions .btn')].pop();
  const sync = (): void => { if (startBtn) startBtn.disabled = joining || !isRoomCode(normalizeRoomCode(input.value)); };
  input.addEventListener('input', () => { err.textContent = ''; sync(); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  sync();
  setTimeout(() => input.focus({ preventScroll: true }), 60);

  function submit(): void {
    if (joining) return;
    const code = normalizeRoomCode(input.value);
    if (!isRoomCode(code)) { err.textContent = O.codeInvalid; sound.invalid(); return; }
    joining = true;
    input.disabled = true;
    setActionsBusy(m, true, O.joining);
    ctrl = new AbortController();
    online.joinRoom(code, ctrl.signal).then(
      found => {
        if (found !== 'nocode' && found !== 'limit') { m.close(true); announceMatch(found); return; }
        joining = false;
        input.disabled = false;
        setActionsBusy(m, false);
        sync();
        err.textContent = found === 'limit' ? O.codeTooMany : O.codeNotFound;
        sound.invalid();
        input.focus();
      },
      e => { if (isAbort(e)) return; m.close(); showNetError(e, openCodeJoin); },
    );
  }
}

/**
 * The opponent is found: who plays 〇 (先手) and × (後手), then the game starts by itself.
 * The room is joined at once (a rematch keeps its room), so it is ready when the countdown ends.
 */
function announceMatch(found: MatchFound, existing?: GameLink): void {
  const O = t().online;
  const link = existing ?? online.connect(found);
  earlyState = null;
  let failed: NetErrorCode | null = null;
  link.on({
    state: s => { earlyState = s; },
    failed: code => { failed = code; },
  });
  const card = (p: Player): string => {
    const mine = p === found.me;
    return `<div class="vs-card ${p.toLowerCase()}${mine ? ' me' : ''}">
      <span class="vs-chip">${PLAYER_COLORS[p].glyph}</span>
      <b class="vs-name">${mine ? t().common.you : found.opponent}</b>
      <small>${mine ? online.profile()?.name ?? '' : '&nbsp;'}</small>
      <span class="vs-order">${p === 'O' ? O.first : O.second}</span>
    </div>`;
  };
  let n = 3;
  const body = document.createElement('div');
  body.className = 'net-found';
  body.innerHTML = `
    <div class="vs">${card('O')}<span class="vs-mid">VS</span>${card('X')}</div>
    <div class="net-chips"><span>${icon('timer')}${O.ruleClock}</span>${found.kind === 'random'
      ? `<span class="ranked">${icon('trophy')}${O.ranked}</span>`
      : `<span>${icon('key')}${formatRoomCode(found.code ?? '')}</span>`}</div>
    <p class="net-countdown" data-count>${O.startsIn(n)}</p>`;
  const m = openModal({ title: O.foundTitle, subtitle: O.foundTag, content: body, className: 'net-modal found-modal', closable: false });
  sound.tick(false);
  const countEl = body.querySelector<HTMLElement>('[data-count]');
  const timer = window.setInterval(() => {
    n--;
    if (n > 0) {
      if (countEl) countEl.textContent = O.startsIn(n);
      sound.tick(false);
      return;
    }
    window.clearInterval(timer);
    m.close(true);
    if (failed) { showNetError(new NetError(failed)); return; }
    startGame({ mode: 'online', found, clock: newClock(ONLINE_CLOCK), undos: 0, link });
  }, 1000);
}

/** 戦績 → デイリー / ウィークリー: the top 100 by wins in random matches, and your own place. */
function openRanking(kind: RankingKind): void {
  const R = t().ranking;
  if (!online.available()) {
    openModal({ title: R.title, subtitle: R.tag, content: t().online.rankingSoon });
    return;
  }
  let cur = kind;
  let seq = 0;
  let tick = 0;
  const body = document.createElement('div');
  body.className = 'ranking';
  body.innerHTML = `
    <div class="seg full rank-kind" role="radiogroup" aria-label="${R.kindAria}">
      ${(['daily', 'weekly'] as const).map(k => `<button type="button" role="radio" data-k="${k}" aria-checked="${k === cur}">${R[k]}</button>`).join('')}
    </div>
    <div class="rank-meta"><span data-period>&nbsp;</span><span class="rank-reset" data-reset></span></div>
    <div class="rank-body" data-body></div>
    <div class="rank-mine" data-mine></div>
    <p class="rank-note">${R.note}</p>`;
  const periodEl = body.querySelector('[data-period]') as HTMLElement;
  const resetEl = body.querySelector('[data-reset]') as HTMLElement;
  const listEl = body.querySelector('[data-body]') as HTMLElement;
  const mineEl = body.querySelector('[data-mine]') as HTMLElement;
  const cells = (rank: number, name: string, wins: number): string =>
    `<span class="rank-no">${R.rankN(rank)}</span><span class="rank-name">${name}</span><span class="rank-wins">${R.winsN(wins)}</span>`;
  const row = (r: RankingRow): string =>
    `<li class="rank-row${r.me ? ' me' : ''}${r.rank <= 3 ? ` top top${r.rank}` : ''}">${cells(r.rank, r.me ? `${r.name}<small>${R.you}</small>` : r.name, r.wins)}</li>`;
  const render = (d: RankingData): void => {
    const fmt = new Intl.DateTimeFormat(getLang(), { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    periodEl.textContent = R.period(fmt.format(d.start), fmt.format(d.end));
    const upd = (): void => { const left = timeUntil(d.end, Date.now()); resetEl.textContent = R.resetIn(left.h, left.m); };
    upd();
    window.clearInterval(tick);
    tick = window.setInterval(upd, 15_000);
    listEl.innerHTML = d.rows.length ? `<ol class="rank-list">${d.rows.map(row).join('')}</ol>` : `<p class="rank-empty">${R.none}</p>`;
    const p = online.profile();
    mineEl.innerHTML = d.mine && p
      ? `<div class="rank-row me">${cells(d.mine.rank, `${p.name}<small>${R.you}</small>`, d.mine.wins)}</div>`
      : `<p class="rank-none">${R.none}</p>`;
    // your own row, when it is in the list, is scrolled into view
    const list = listEl.querySelector<HTMLElement>('.rank-list');
    const meRow = list?.querySelector<HTMLElement>('.rank-row.me');
    if (list && meRow) list.scrollTop = Math.max(0, meRow.offsetTop - list.clientHeight / 2);
  };
  const load = (): void => {
    const my = ++seq;
    listEl.innerHTML = `<p class="rank-loading">${R.loading}${dots}</p>`;
    mineEl.innerHTML = '';
    online.ranking(cur).then(
      d => { if (my === seq) render(d); },
      () => {
        if (my !== seq) return;
        listEl.innerHTML = `<div class="rank-fail"><p>${R.failed}</p><button type="button" class="btn sm" data-act="retry">${icon('refresh')}${R.retry}</button></div>`;
        listEl.querySelector('[data-act="retry"]')?.addEventListener('click', () => { sound.click(); load(); });
      },
    );
  };
  body.querySelectorAll<HTMLButtonElement>('.rank-kind button').forEach(b => {
    b.addEventListener('click', () => {
      const k = b.dataset['k'] as RankingKind;
      if (k === cur) return;
      cur = k;
      body.querySelectorAll('.rank-kind button').forEach(x => x.setAttribute('aria-checked', String(x === b)));
      sound.click();
      load();
    });
  });
  openModal({
    title: R.title, subtitle: R.tag, content: body, className: 'ranking-modal',
    onClose: () => { window.clearInterval(tick); seq++; },
  });
  load();
}

/** もう一度 after an online game: a new random opponent, or a rematch with the same one (合言葉). */
function onlineAgain(): void {
  if (match.mode !== 'online') return;
  const { found, link } = match;
  // the mated player who plays again is done checking the board
  if (reviewUntil) { link.accept(); reviewUntil = 0; }
  if (found.kind === 'random') { link.leave(); openMatching(); return; }
  requestRematch(found, link);
}

function requestRematch(prev: MatchFound, link: GameLink): void {
  const O = t().online;
  if (oppLeft) { showRematchLeft(); return; }
  const m = openModal({
    title: O.rematchTitle, subtitle: O.rematchTag, className: 'net-modal',
    content: `<div class="net-wait"><span class="cpu-orb" aria-hidden="true"></span><div><b>${O.rematchWaiting}</b>${dots}<small>${prev.opponent}</small></div></div>`,
    actions: [{ label: O.stop, kind: 'ghost' }],
    // stopped waiting: the request is taken back
    onClose: () => { if (rematchWait) { rematchWait = null; link.withdraw(); } },
  });
  rematchWait = {
    found: f => { m.close(); announceMatch(f, link); },
    left: () => { m.close(); showRematchLeft(); },
  };
  link.rematch();
}

/** 合言葉 games, in the result window: your opponent asks for a rematch, or has left. */
function resultNote(): string {
  if (match.mode !== 'online' || match.found.kind !== 'code' || gs.status === 'playing') return '';
  const O = t().online;
  if (oppLeft) return `<p class="result-note">${O.rematchLeft}</p>`;
  if (oppWantsRematch) return `<p class="result-note on" role="status">${icon('refresh')}${O.rematchAsked}</p>`;
  return '';
}
function updateResultNote(): void {
  const box = resultModal?.el.querySelector('.result');
  if (!box) return;
  box.querySelector('.result-note')?.remove();
  box.insertAdjacentHTML('beforeend', resultNote());
}

function showRematchLeft(): void {
  const O = t().online;
  openModal({
    title: O.rematchTitle, content: `<p>${O.rematchLeft}</p>`,
    actions: [
      { label: t().common.toTitle, kind: 'ghost', onClick: () => { renderTitle(); } },
      { label: t().common.close, kind: 'primary' },
    ],
  });
}

/** Leaving an online game's room for good (to the title). */
function leaveRoom(): void {
  if (match.mode !== 'online') return;
  if (reviewUntil) match.link.accept();
  match.link.leave();
  rematchWait = null;
}

/** 降参: confirm, then the game is lost. */
function confirmResign(): void {
  const O = t().online;
  openModal({
    title: O.resign, subtitle: O.resignTag,
    content: `<p>${O.resignAsk}</p>`,
    actions: [
      { label: O.keepPlaying, kind: 'primary', autofocus: true },
      {
        label: O.resignYes, kind: 'danger', onClick: () => {
          const me = mySide();
          if (!me || match.mode !== 'online') return;
          match.link.resign();
          setTimeout(() => endOnline(me, 'resign'), 0);
        },
      },
    ],
  });
}

/** An online game ends without a move: 降参, time, or a connection that did not come back. */
function endOnline(loser: Player | null, reason: 'resign' | 'disconnect' | 'timeout'): void {
  if (!ui || gs.status !== 'playing' || match.mode !== 'online') return;
  // an animation in progress finishes first: it would otherwise write over the result
  if (busy) { setTimeout(() => endOnline(loser, reason), 100); return; }
  cancelCpu();
  tcPause();
  oppDropUntil = 0;
  selfDropUntil = 0;
  renderNetState();
  gs = { ...gs, status: loser ? `win:${other(loser)}` : 'draw', winReason: reason };
  if (phase === 'step1-move-from') phase = 'step1';
  selectedFrom = null;
  selectedMove = null;
  hoverMove = null;
  void finishGame();
}

/** A connection dropped (or came back). The clocks keep running; 60 s without it loses the game. */
function setDrop(who: 'opp' | 'self', on: boolean, ms = RECONNECT_MS): void {
  if (!ui || match.mode !== 'online') return;
  const prev = who === 'opp' ? oppDropUntil : selfDropUntil;
  const until = on && gs.status === 'playing' ? performance.now() + ms : 0;
  if (who === 'opp') oppDropUntil = until;
  else selfDropUntil = until;
  if (on && !prev && until) sound.byoyomi();
  renderNetState();
}

/** The banner (your opponent dropped) and the cover (you dropped), with their countdowns. */
function renderNetState(): void {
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

/** Online countdowns, called with the clocks: dropped connections, and the time to check the board after 詰み. */
function onlineTick(): void {
  if (!ui || match.mode !== 'online') return;
  const now = performance.now();
  if (oppDropUntil || selfDropUntil) {
    renderNetState();
    // your own connection did not come back in time: the room has decided the same.
    // (Your opponent's: the room says so itself.)
    const me = mySide();
    if (me && gs.status === 'playing' && !busy && selfDropUntil && now >= selfDropUntil) endOnline(me, 'disconnect');
  }
  if (reviewUntil) {
    const text = reviewLeftText();
    document.querySelectorAll<HTMLElement>('[data-review-left]').forEach(el => { if (el.textContent !== text) el.textContent = text; });
    if (now >= reviewUntil && gs.status !== 'playing' && !busy) {
      // the time to check the board is over: the result is final
      reviewUntil = 0;
      reviewing = false;
      selectedMove = null;
      showResult();
    }
  }
}

function reviewLeftText(): string {
  return t().online.reviewLeft(Math.max(0, Math.ceil((reviewUntil - performance.now()) / 1000)));
}

/**
 * Online: you mated your opponent, who may check the board for up to 30 s. Resolves when the
 * room says the result is final, or that they challenged the call (the game goes on).
 */
async function waitForOpponentReview(u: GameUI): Promise<'final' | 'playOn' | 'gone'> {
  const O = t().online;
  const until = performance.now() + MATE_REVIEW_MS;
  const st: { how: 'final' | 'playOn' | 'gone' | null } = { how: null };
  reviewWait = how => { st.how = how; };
  waitModal = openModal({
    content: `<div class="net-wait"><span class="cpu-orb" aria-hidden="true"></span><div><b>${O.oppReviewing}</b>${dots}
      <small data-opp-review>${O.oppReviewLeft(fmtClock(MATE_REVIEW_MS))}</small></div></div>`,
    className: 'net-modal wait-modal', closable: false,
  });
  while (ui === u && st.how === null) {
    const el = waitModal?.el.querySelector<HTMLElement>('[data-opp-review]');
    if (el) el.textContent = O.oppReviewLeft(fmtClock(until - performance.now()));
    // the room has surely decided by now; if its word is lost, the result stands
    if (performance.now() > until + 8000) st.how = 'final';
    await pause(200);
  }
  reviewWait = null;
  waitModal?.close();
  waitModal = null;
  return st.how ?? 'gone';
}

// ── The room's messages ──

/** The turn played from position `ply` on this screen, if it is in the record (a turn still in progress is not). */
function localTurnAt(ply: number): Turn | null {
  const e = log.find(x => x.ply === ply + 1 && x.cube !== null);
  return e ? { step1: e.step1, cube: e.cube as CubeMove } : null;
}
/** The turn from position `ply` is 〇's when ply is even (〇 always moves first). */
const moverAt = (ply: number): Player => (ply % 2 === 0 ? 'O' : 'X');

const sameStep1 = (a: Step1Action, b: Step1Action): boolean =>
  a.kind === 'place' ? b.kind === 'place' && a.index === b.index : b.kind === 'move' && a.from === b.from && a.to === b.to;
const sameTurn = (a: Turn, b: Turn): boolean => sameStep1(a.step1, b.step1) && movesEqual(a.cube, b.cube);

/** The room keeps the time: its clocks replace this screen's. `at`: when its message arrived. */
function syncClock(clock: ClockSync, at: number): void {
  if (match.mode !== 'online') return;
  const c = match.clock;
  c.left = { O: clock.left.O, X: clock.left.X };
  c.used = clock.used + (performance.now() - at);
  tcSince = performance.now();
  tcRunning = !!ui && gs.status === 'playing';
  tcHold = false;
  renderClocks();
}

/** Listens to the room for the game on screen. */
function attachLink(link: GameLink): void {
  link.on({
    state: s => queueNet({ k: 'state', state: s, at: performance.now() }),
    turn: tm => {
      // your own turn coming back: only the clocks change (even while its animation runs)
      const lt = match.mode === 'online' && tm.by === match.found.me ? localTurnAt(tm.ply) : null;
      if (lt && sameTurn(lt, tm)) { syncClock(tm.clock, performance.now()); return; }
      queueNet({ k: 'turn', turn: tm, at: performance.now() });
    },
    playOn: clock => queueNet({ k: 'playOn', clock, at: performance.now() }),
    end: e => queueNet({ k: 'end', end: e, at: performance.now() }),
    drop: (who, ms) => { if (who !== mySide()) setDrop('opp', true, ms); },
    back: who => { if (who !== mySide()) setDrop('opp', false); },
    rematchAsked: () => {
      oppWantsRematch = true;
      sound.select();
      if (rematchWait) return;
      // said in the result window when it is open (a toast would sit behind it)
      if (resultModal) updateResultNote();
      else toast(t().online.rematchAsked);
    },
    match: found => {
      const w = rematchWait;
      rematchWait = null;
      if (w) w.found(found);
      else announceMatch(found, link);
    },
    left: () => {
      oppLeft = true;
      const w = rematchWait;
      rematchWait = null;
      w?.left();
      updateResultNote();
    },
    connection: up => setDrop('self', !up),
    failed: code => onLinkFailed(code),
  });
}

function queueNet(ev: NetEvent): void {
  netQueue.push(ev);
  void pumpNet();
}

/** Plays the room's messages in order, each after the animation in progress. */
async function pumpNet(): Promise<void> {
  if (netBusy) return;
  netBusy = true;
  try {
    while (netQueue.length && ui && match.mode === 'online') {
      if (busy) { await pause(60); continue; }
      const ev = netQueue.shift() as NetEvent;
      if (ev.k === 'turn') await applyServerTurn(ev.turn, ev.at);
      else if (ev.k === 'playOn') onServerPlayOn(ev.clock, ev.at);
      else if (ev.k === 'end') await onServerEnd(ev.end, ev.at);
      else await applyServerState(ev.state, ev.at);
    }
  } finally {
    netBusy = false;
  }
}

/** A turn from the room: your opponent's move is shown; your own is already on the board. */
async function applyServerTurn(tm: TurnMsg, at: number): Promise<void> {
  if (match.mode !== 'online') return;
  const link = match.link;
  const lt = localTurnAt(tm.ply);
  if (lt) {
    if (sameTurn(lt, tm)) syncClock(tm.clock, at);
    else link.sync(); // the two views differ: ask for the whole game
    return;
  }
  if (tm.ply < gs.ply) { syncClock(tm.clock, at); return; } // from before this screen's record
  if (tm.ply > gs.ply || gs.status !== 'playing' || gs.current !== tm.by) { link.sync(); return; }
  if (tm.by === match.found.me && phase !== 'step1') { link.sync(); return; }
  await showRemoteTurn(tm);
  syncClock(tm.clock, at);
}

/** Your opponent's turn, shown at a readable pace: point at the cell (or lift the piece) → place / move → the cube move. */
async function showRemoteTurn(tm: Turn): Promise<void> {
  const u = ui;
  if (!u) return;
  cpuActing = true;
  selectedMove = null;
  hoverMove = null;
  refresh();
  const alive = (): boolean => ui === u && match.mode === 'online';
  const say = (desc: string): string => t().hud.liveOpp(desc);
  const a = tm.step1;
  if (a.kind === 'place') {
    u.scene.setHover(a.index, gs.current);
    u.schematic.setHover(a.index);
    await wait(300);
    if (!alive()) return;
    u.scene.setHover(null, null);
    u.schematic.setHover(null);
    u.live.textContent = say(describeStep1(a, getLang()));
    await doPlace(a.index);
  } else {
    u.scene.setSelected(a.from);
    sound.select();
    await wait(380);
    if (!alive()) return;
    u.live.textContent = say(describeStep1(a, getLang()));
    await doMove(a.from, a.to);
  }
  if (!alive()) return;
  if (gs.status !== 'playing') { cpuActing = false; return; }
  selectedMove = tm.cube;
  sound.preview();
  updatePreview();
  u.live.textContent = say(describeMove(tm.cube, getLang()));
  await wait(700);
  if (!alive()) return;
  cpuActing = false;
  applyingRemote = true;
  try {
    await doCubeMove(tm.cube);
  } finally {
    applyingRemote = false;
  }
}

/** After 詰み the game goes on with the mated player to move (誤審の訂正). */
function resumeAfterMate(): void {
  if (!ui) return;
  resultModal?.close(true);
  resultModal = null;
  reviewing = false;
  reviewUntil = 0;
  if (recorded) { // the result is counted when that turn ends
    recordResult(recorded.level, recorded.result, { undos: 0, undo: true });
    recorded = null;
  }
  const next: GameState = { ...gs, status: 'playing' };
  delete next.winReason;
  gs = next;
  const last = log[log.length - 1];
  if (last?.result) {
    const entry: LogEntry = { ...last };
    delete entry.result;
    log = [...log.slice(0, -1), entry];
  }
  phase = 'step1';
  selectedFrom = null;
  selectedMove = null;
  clockOn();
  refresh();
  announceTurn();
  tcStart();
}

/** The room says the mated player challenged the call: play goes on. */
function onServerPlayOn(clock: ClockSync, at: number): void {
  if (match.mode !== 'online' || !ui) return;
  // your own challenge is already in play
  if (gs.status !== 'playing') {
    if (gs.winReason !== 'mate') { match.link.sync(); return; }
    const w = reviewWait;
    reviewWait = null;
    w?.('playOn');
    resumeAfterMate();
    toast(t().online.oppChallenged);
  }
  syncClock(clock, at);
}

/** The room's final word on the result. */
async function onServerEnd(e: EndMsg, at: number): Promise<void> {
  if (match.mode !== 'online' || !ui) return;
  netFinal = true;
  syncClock(e.clock, at);
  const status: GameState['status'] = e.winner ? `win:${e.winner}` : 'draw';
  if (gs.status === 'playing') {
    // it ended without a move on this screen: 降参, time, or a lost connection
    if (e.reason === 'resign' || e.reason === 'disconnect' || e.reason === 'timeout') {
      endOnline(e.winner ? other(e.winner) : null, e.reason);
    } else {
      match.link.sync();
    }
    return;
  }
  const w = reviewWait;
  reviewWait = null;
  if (gs.status !== status || gs.winReason !== e.reason) {
    // the room decided otherwise (e.g. your last move came too late): its result stands
    gs = { ...gs, status, winReason: e.reason };
    reviewing = false;
    reviewUntil = 0;
    refresh();
    if (!w) showResult();
  }
  if (w) { w('final'); return; } // finishGame shows the result
  if (reviewUntil) {
    // your time to check the board is over
    reviewUntil = 0;
    reviewing = false;
    selectedMove = null;
    showResult();
  }
}

/** The room's whole game (on joining, after coming back, or to correct this screen). */
async function applyServerState(s: GameSnapshot, at: number): Promise<void> {
  if (match.mode !== 'online' || !ui) return;
  // the room's turns are those from position `base` on (0 on the server)
  const base = s.ply - s.turns.length;
  let same = true;
  for (let i = 0; i < s.turns.length && same; i++) {
    const lt = localTurnAt(base + i);
    if (lt) same = sameTurn(lt, s.turns[i]);
  }
  const here = gs.ply;
  // your last turn may not have reached the room yet: it is sent again
  const pendingMine = same && here === s.ply + 1 && moverAt(s.ply) === match.found.me;
  if (same && s.ply > here && here >= base && phase !== 'step2') {
    // turns played while this screen was away: shown one by one
    for (const tm of s.turns.slice(here - base)) {
      if (gs.status !== 'playing') resumeAfterMate();
      await showRemoteTurn(tm);
      if (!ui || match.mode !== 'online') return;
    }
  } else if ((!same || (s.ply !== here && !pendingMine)) && base === 0) {
    rebuildFrom(s);
  }
  if (s.phase === 'over' && s.result) {
    if (gs.status === 'playing') {
      endOnline(s.result.winner ? other(s.result.winner) : null, s.result.reason === 'timeout' || s.result.reason === 'resign' ? s.result.reason : 'disconnect');
    }
    netFinal = true;
  } else if (s.phase === 'play' && gs.status !== 'playing' && !pendingMine) {
    resumeAfterMate();
  } else if (s.phase === 'review' && s.review !== null && gs.status !== 'playing' && gs.current === match.found.me) {
    reviewUntil = performance.now() + s.review;
  }
  syncClock(s.clock, at);
  setDrop('opp', s.drop !== null, s.drop ?? 0);
  oppLeft = s.left;
}

/** This screen cannot follow the room: the game is rebuilt from the room's turns, without animation. */
function rebuildFrom(s: GameSnapshot): void {
  if (!ui) return;
  let state: GameState = { ...initialGameState(), current: 'O', settings: { turnLimit: null } };
  const entries: LogEntry[] = [];
  s.turns.forEach((tm, i) => {
    entries.push({ ply: state.ply + 1, player: state.current, step1: tm.step1, cube: tm.cube });
    let next = applyFullTurn(state, tm.step1, tm.cube);
    // a 詰み that more turns follow was challenged (誤審の訂正): play went on
    if (next.status !== 'playing' && next.winReason === 'mate' && i < s.turns.length - 1) {
      next = { ...next, status: 'playing' };
      delete next.winReason;
    }
    state = next;
  });
  if (s.phase === 'play' && state.status !== 'playing') {
    state = { ...state, status: 'playing' };
    delete state.winReason;
  }
  cancelCpu();
  resultModal?.close(true);
  resultModal = null;
  gs = state;
  log = entries;
  history = [];
  phase = 'step1';
  selectedFrom = null;
  selectedMove = null;
  hoverMove = null;
  lastMoved = null;
  reviewing = false;
  ui.scene.clearWin();
  refresh();
}

/** The room cannot be reached any more (or this page is out of date). */
function onLinkFailed(code: NetErrorCode): void {
  if (match.mode !== 'online' || !ui) return;
  oppLeft = true;
  const w = rematchWait;
  rematchWait = null;
  w?.left();
  reviewWait?.('gone');
  reviewWait = null;
  if (code === 'outdated') showNetError(new NetError('outdated'));
  const me = mySide();
  if (me && gs.status === 'playing') endOnline(me, 'disconnect');
}

/** 設定 → ネット対戦: your name, the terms, and deleting your online data. */
function onlineSettingsHTML(): string {
  const O = t().online;
  const p = online.profile();
  return `<section class="set-card online">
      <h3>${icon('globe')}${O.settingsHead}</h3>
      <div class="row"><span>${O.myName}${p ? '' : `<small>${O.noNameSub}</small>`}</span><b class="net-name">${p ? p.name : O.noName}</b></div>
      <div class="row docs-row"><span>${O.docs}</span>${docLinks()}</div>
      <div class="row"><span>${O.deleteData}<small>${O.deleteSub}</small></span>
        <button type="button" class="btn sm danger" data-act="delete-online"${p ? '' : ' disabled'}>${O.deleteYes}</button></div>
    </section>`;
}

/** Deleting asks first, in a window of its own; settings open again afterwards. */
function confirmDeleteOnline(): void {
  const O = t().online;
  let deleting = false;
  const m = openModal({
    title: O.deleteTitle, content: `<p>${O.deleteAsk}</p>`,
    actions: [
      { label: t().common.cancel, kind: 'ghost', autofocus: true, onClick: () => { setTimeout(showSettings, 0); } },
      {
        label: O.deleteYes, kind: 'danger', onClick: () => {
          if (deleting) return false;
          deleting = true;
          setActionsBusy(m, true, O.deleteYes);
          online.deleteData().then(
            () => { m.close(); showSettings(O.deleted); },
            e => { m.close(); showNetError(e, confirmDeleteOnline); },
          );
          return false;
        },
      },
    ],
  });
}

/** Development builds: knobs for trying the online screens without a server. */
function devHooks(): void {
  if (!import.meta.env.DEV) return;
  (window as unknown as { __cube6: unknown }).__cube6 = {
    net: previewConfig,
    /** A connection drops (true) or comes back (false). With a real server only your own breaks (and comes back by itself). */
    dropOpponent: (on = true): void => previewRoom()?.debugDrop('opp', on),
    dropSelf: (on = true): void => {
      const room = previewRoom();
      if (room) room.debugDrop('self', on);
      else if (on) breakServerLink();
    },
    /** What the game on screen looks like (for test scripts). */
    view: (): object => ({
      me: mySide(), ply: gs.ply, status: gs.status, reason: gs.winReason ?? null, current: gs.current, phase, busy,
      oppTurn: isOppTurn(), reviewing, reviewUntil: reviewUntil > 0, oppDrop: oppDropUntil > 0, selfDrop: selfDropUntil > 0,
      clock: match.mode === 'online' ? { left: { ...match.clock.left }, used: Math.round(tcUsed(match.clock)) } : null,
      result: document.querySelector('.result-modal .result-title')?.textContent ?? null,
    }),
    /** Plays one of your turns: the first legal one that does not end the game at once (or any, if none). */
    autoTurn: async (): Promise<boolean> => {
      if (!ui || busy || gs.status !== 'playing' || isOppTurn() || phase !== 'step1') return false;
      const s = gs;
      const s1s: Step1Action[] = legalPlacements(s).map(index => ({ kind: 'place', index }) as Step1Action);
      if (!s1s.length) for (const m of legalMoves(s)) s1s.push({ kind: 'move', from: m.from, to: m.to });
      const keep = s1s.flatMap(step1 => allCubeMoves().map(cube => ({ step1, cube })))
        .find(x => applyFullTurn(s, x.step1, x.cube).status === 'playing');
      const pick = keep ?? (s1s.length ? { step1: s1s[0], cube: allCubeMoves()[0] } : null);
      if (!pick) return false;
      if (pick.step1.kind === 'place') await doPlace(pick.step1.index);
      else await doMove(pick.step1.from, pick.step1.to);
      await doCubeMove(pick.cube);
      return true;
    },
    /** Your opponent presses 降参. */
    oppResign: (): void => previewRoom()?.debugResign(),
    netError: (code: NetErrorCode): void =>
      showNetError(new NetError(code, code === 'paused' ? rankingPeriod('daily', Date.now()).end : null), () => undefined),
    /** Puts a saved position (the cube6-save format) into the online game in progress (stand-in rooms only). */
    loadPosition: (raw: unknown): boolean => {
      const s = parseSave(raw);
      const room = previewRoom();
      if (!s || !ui || match.mode !== 'online' || busy || !room) return false;
      room.debugLoad(s.gameState);
      cancelCpu();
      gs = s.gameState;
      phase = s.phase;
      selectedFrom = s.selectedFrom;
      lastMoved = s.lastMoved;
      log = s.log;
      history = [];
      selectedMove = null;
      hoverMove = null;
      refresh();
      return true;
    },
  };
}

/** Attract mode: a real Scene3D playing random placements and cube moves. */
function startTitleDemo(host: HTMLElement): void {
  let scene: Scene3D;
  try {
    scene = new Scene3D(host, { demo: true });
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
    }
  })().catch(() => { /* disposed mid-animation */ });
}

function teardownTitle(): void {
  title?.stop();
  title = null;
  titleUiCleanup?.();
  titleUiCleanup = null;
}

// ═══════════════════════════════ Game screen ═══════════════════════════════

function requestNewGame(m: MatchInfo): void {
  if (readSave()) {
    const N = t().newGame;
    openModal({
      title: N.title, subtitle: N.tag,
      content: `<p>${N.body}</p>`,
      actions: [
        { label: t().common.cancel, kind: 'ghost' },
        { label: N.start, kind: 'primary', onClick: () => { startGame(m); } },
      ],
    });
  } else {
    startGame(m);
  }
}

/** CPU game setup: strength (level 6 only once unlocked), who moves first and the clock. */
function openCpuSetup(): void {
  const S = t().cpuSetup;
  const prog = loadProgress();
  const unlockedLevels: CpuLevel[] = prog.unlocked ? [...NORMAL_LEVELS, HIDDEN_LEVEL] : [...NORMAL_LEVELS];
  const allLevels: CpuLevel[] = [...NORMAL_LEVELS, HIDDEN_LEVEL];
  let level: CpuLevel = unlockedLevels.includes(settings.cpuLevel) ? settings.cpuLevel : 1;
  let order: CpuOrder = settings.cpuOrder;
  let clockSel: ClockPreset = settings.cpuClock;
  const card = (l: CpuLevel): string => {
    const isLocked = l === HIDDEN_LEVEL && !prog.unlocked;
    const bars = Array.from({ length: 6 }, (_, i) => `<i class="${i < l ? 'on' : ''}"></i>`).join('');
    if (isLocked) {
      return `<button type="button" class="lv-card secret locked" data-lv="${l}" disabled aria-disabled="true" title="${S.hiddenHint}">
        <span class="lv-num">${icon('lock')}Lv.${l}</span><span class="lv-meter" aria-hidden="true">${bars}</span>
      </button>`;
    }
    return `<button type="button" role="radio" class="lv-card${l === HIDDEN_LEVEL ? ' secret' : ''}" data-lv="${l}" aria-checked="${l === level}">
      <span class="lv-num">Lv.${l}</span><span class="lv-meter" aria-hidden="true">${bars}</span>
    </button>`;
  };
  const body = document.createElement('div');
  body.className = 'cpu-setup';
  body.innerHTML = `
    <section>
      <h3>${S.strength}</h3>
      <div class="lv-grid" role="radiogroup" aria-label="${S.strengthAria}">${allLevels.map(card).join('')}</div>
      ${prog.unlocked ? '' : `<p class="setup-note setup-hidden">${icon('lock')}${S.hiddenHint}</p>`}
    </section>
    <section>
      <h3>${S.order}</h3>
      <div class="seg full order" role="radiogroup" aria-label="${S.orderAria}" data-seg="order">
        ${([['human', S.first], ['cpu', S.second], ['random', t().common.random]] as [CpuOrder, string][])
          .map(([v, l]) => `<button type="button" role="radio" data-v="${v}" aria-checked="${v === order}">${l}</button>`).join('')}
      </div>
      <p class="setup-note">${S.sides}</p>
    </section>
    <section>
      <h3>${S.clock}</h3>
      <div class="seg full" role="radiogroup" aria-label="${S.clock}" data-seg="clock">
        ${(['3m30s', '3m10s', 'off'] as ClockPreset[])
          .map(v => `<button type="button" role="radio" data-v="${v}" aria-checked="${v === clockSel}">${v === 'off' ? S.clockOff : presetLabel(v, getLang())}</button>`).join('')}
      </div>
      <p class="setup-note" data-clock-note></p>
    </section>`;
  const clockNote = body.querySelector<HTMLElement>('[data-clock-note]');
  const syncClockNote = (): void => {
    if (!clockNote) return;
    clockNote.textContent = clockSel === 'off'
      ? S.clockOffNote
      : S.clockNote(CLOCK_PRESETS[clockSel].mainMs / 60000, CLOCK_PRESETS[clockSel].byoyomiMs / 1000);
  };
  syncClockNote();
  body.querySelectorAll<HTMLButtonElement>('.lv-card:not(:disabled)').forEach(b => {
    b.addEventListener('pointerenter', () => sound.hover());
    b.addEventListener('click', () => {
      level = Number(b.dataset['lv']) as CpuLevel;
      body.querySelectorAll('.lv-card:not(:disabled)').forEach(x => x.setAttribute('aria-checked', String(x === b)));
      sound.select();
    });
  });
  body.querySelectorAll<HTMLElement>('.seg').forEach(g => {
    g.querySelectorAll<HTMLButtonElement>('button').forEach(b => {
      b.addEventListener('click', () => {
        if (g.dataset['seg'] === 'clock') { clockSel = b.dataset['v'] as ClockPreset; syncClockNote(); }
        else order = b.dataset['v'] as CpuOrder;
        g.querySelectorAll('button').forEach(x => x.setAttribute('aria-checked', String(x === b)));
        sound.click();
      });
    });
  });
  openModal({
    title: S.title, subtitle: S.tag,
    content: body,
    className: 'setup-modal',
    actions: [
      { label: t().common.cancel, kind: 'ghost' },
      {
        label: S.start, kind: 'primary', onClick: () => {
          setSetting('cpuLevel', level);
          setSetting('cpuOrder', order);
          setSetting('cpuClock', clockSel);
          const clock = clockSel === 'off' ? null : newClock(CLOCK_PRESETS[clockSel]);
          // let this dialog close before a possible "overwrite?" dialog opens
          setTimeout(() => requestNewGame({ mode: 'cpu', level, human: 'O', undos: 0, clock }), 0);
        },
      },
    ],
  });
}

function startGame(m: GameMatch = match): void {
  tcPause(); // (charges nothing: the old game's clock is already stopped)
  // a rematch keeps the time control but starts from full clocks
  if (m.mode === 'online') match = { ...m, undos: 0, clock: newClock(m.clock) };
  else match = m.mode === 'cpu' ? { ...m, undos: 0, clock: m.clock ? newClock(m.clock) : null } : { mode: 'local', undos: 0 };
  let first: Player;
  if (match.mode === 'cpu') {
    const o = settings.cpuOrder;
    const humanFirst = o === 'human' || (o === 'random' && Math.random() < 0.5);
    first = humanFirst ? match.human : other(match.human);
  } else if (match.mode === 'online') {
    first = 'O'; // online, 〇 always moves first (who plays 〇 is drawn when the match is made)
  } else {
    first = settings.firstPlayer === 'random' ? (Math.random() < 0.5 ? 'O' : 'X') : settings.firstPlayer;
  }
  // online games share one rule set, so this device's move limit does not apply
  gs = { ...initialGameState(), current: first, settings: { turnLimit: match.mode === 'online' ? null : settings.turnLimit } };
  phase = 'step1';
  selectedFrom = null;
  lastMoved = null;
  log = [];
  history = [];
  elapsed = 0;
  clockRunning = false;
  recorded = null;
  justUnlocked = false;
  reviewing = false;
  reviewUntil = 0;
  oppDropUntil = 0;
  selfDropUntil = 0;
  netQueue = [];
  netFinal = false;
  reviewWait = null;
  rematchWait = null;
  oppLeft = false;
  oppWantsRematch = false;
  step1HelpHiddenMatch = false;
  step2HelpHiddenMatch = false;
  stepHelpMenuOpen = false;
  lastHelpRenderKey = '';
  if (match.mode !== 'online') clearSave();
  if (!renderGame(match.mode !== 'online')) return;
  const u = ui;
  if (match.mode === 'online') {
    clockOn();
    tcStart();
    attachLink(match.link);
    // the room's word from the countdown: its clocks (and anything already played)
    if (earlyState) queueNet({ k: 'state', state: earlyState, at: performance.now() });
    earlyState = null;
    if (u) void playStartIntro(u, false);
    setTimeout(() => { if (ui === u) announceTurn(); }, 1850);
    return;
  }
  if (u) void playStartIntro(u, true);
}

/** Frameless large emerald GAME START centered over a translucent blurred backdrop. */
async function playStartIntro(u: GameUI, holdTurn: boolean): Promise<void> {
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
  if (ui !== u) return;
  el.classList.add('out');
  await pause(460);
  if (ui !== u) return;
  el.classList.remove('show', 'out');
  el.innerHTML = '';
  if (holdTurn) {
    clockOn();
    setBusy(false);
    refresh();
    announceTurn();
    tcStart();
  }
}

function resumeGame(): void {
  tcPause();
  const s = readSave();
  if (!s) { startGame({ mode: 'local', undos: 0 }); return; }
  gs = s.gameState;
  phase = s.phase;
  selectedFrom = s.selectedFrom;
  lastMoved = s.lastMoved;
  log = s.log;
  history = s.history;
  elapsed = s.elapsed;
  match = s.match;
  recorded = null;
  justUnlocked = false;
  reviewing = false;
  clockRunning = false;
  step1HelpHiddenMatch = false;
  step2HelpHiddenMatch = false;
  stepHelpMenuOpen = false;
  lastHelpRenderKey = '';
  if (!renderGame()) return;
  clockOn();
  tcStart();
  setTimeout(() => announceTurn(), 250);
}

function renderGame(holdForIntro = false): boolean {
  teardownTitle();
  teardownGame();
  busy = holdForIntro;
  hoverMove = null;
  selectedMove = null;
  peekLast = false;
  confirmShownPly = -1;
  cpuActing = false;
  cpuToken++;
  // the CPU's engine (online, the opponent's moves come from the room)
  cpu = match.mode === 'cpu' ? new CpuClient() : null;
  tcRunning = false;
  tcHold = false;
  tcAnnounced = -1;
  tcByoShown = false;

  const G = t().game;
  const net = match.mode === 'online';
  // the ad banner above the top bar shows on PCs only (style.css, "Ads")
  const ads = adsOn();
  root.innerHTML = `
    <div class="game${ads ? ' has-ad' : ''}" data-turn="${gs.current}" data-bar="${net ? 'online' : gameClock() ? 'clock' : 'plain'}" data-pc-phase="step1" data-pc-map-exp="false">
      ${adSlot('game')}
      <header class="topbar">
        <button type="button" class="brand" data-act="home" title="${G.toTitleTip}">CUBE<b>6</b></button>
        <div class="hud" id="hud">
          <div class="hud-side o" data-side="O"></div>
          <div class="hud-status" role="status"></div>
          <div class="hud-side x" data-side="X"></div>
        </div>
        <div class="top-actions">
          <button type="button" class="icon-btn" data-act="symbols" title="${G.symbolsTip}">${icon('symbols')}</button>
          <button type="button" class="icon-btn" data-act="sound" title="${G.soundTip}"></button>
          <button type="button" class="icon-btn" data-act="settings" title="${G.settingsTip}">${icon('settings')}</button>
          <button type="button" class="icon-btn" data-act="help" title="${G.rulesTip}">${icon('help')}</button>
          ${net
            ? `<button type="button" class="icon-btn resign" data-act="pause" title="${t().online.resign}" aria-label="${t().online.resign}">${icon('flag')}</button>`
            : `<button type="button" class="icon-btn" data-act="pause" title="${G.pauseTip}">${icon('pause')}</button>`}
        </div>
      </header>
      <aside class="side schematic-panel" id="schematic" aria-label="${G.mapAria}"></aside>
      <button type="button" class="pc-mini-slot" data-pc-mini-slot aria-label="${t().schematic.shrink}">
        ${icon('close')}<span>${t().schematic.expandedHint}</span>
      </button>
      <main class="stage" id="stage">
        ${net ? '<div class="net-banner" id="net-banner" role="status" hidden></div>' : ''}
        <button type="button" class="btn primary back-result" data-act="back-result">${icon('trophy')}${t().controls.backToResult}</button>
        <div class="toast-host" id="toasts" aria-live="polite"></div>
        <div class="start-splash" id="start-splash" aria-hidden="true"></div>
        <div class="turn-banner" id="banner" aria-hidden="true"></div>
        <div class="stage-step1-bar" id="stage-step1-bar" hidden></div>
        <div class="stage-tools" role="toolbar" aria-label="${G.viewAria}">
          <div class="seg-tools">
            <button type="button" class="tool-btn" data-view="iso" title="${G.viewIsoTip}">${G.viewIso}</button>
            <button type="button" class="tool-btn" data-view="front" title="${G.viewFrontTip}">${G.viewFront}</button>
            <button type="button" class="tool-btn" data-view="top" title="${G.viewTopTip}">${G.viewTop}</button>
            <button type="button" class="tool-btn" data-view="side" title="${G.viewSideTip}">${G.viewSide}</button>
          </div>
          <div class="seg-tools">
            <button type="button" class="tool-btn icon" data-act="explode" title="${G.explodeTip}">${icon('expand')}</button>
            <button type="button" class="tool-btn icon" data-act="zoom-in" title="${G.zoomInTip}">${icon('zoomIn')}</button>
            <button type="button" class="tool-btn icon" data-act="zoom-out" title="${G.zoomOutTip}">${icon('zoomOut')}</button>
          </div>
        </div>
        <div class="stage-help">${G.stageHelp}</div>
      </main>
      <div class="mob-tabs" role="tablist" aria-label="${G.mobTabAria}">
        <button type="button" role="tab" data-mob-tab="ctl" aria-selected="true">${G.mobTabOps}</button>
        <button type="button" role="tab" data-mob-tab="sch" aria-selected="false">${G.mobTabMap}<span class="mob-tab-badge" hidden>${t().schematic.after}</span></button>
      </div>
      <aside class="side controls-panel" id="controls" aria-label="${G.controlsAria}"></aside>
      <div class="step1-help-layer" id="step1-help" hidden></div>
      ${net ? '<div class="net-cover" id="net-cover" hidden></div>' : ''}
      <div class="sr-only" id="live" aria-live="polite"></div>
    </div>`;

  const el = root.querySelector('.game') as HTMLElement;
  const stage = el.querySelector('#stage') as HTMLElement;
  let scene: Scene3D;
  try {
    scene = new Scene3D(stage);
  } catch (e) {
    console.error(e);
    stage.innerHTML = `<div class="no-webgl-msg">${G.noWebgl}<br><button type="button" class="btn primary">${icon('home')}${t().common.toTitle}</button></div>`;
    stage.querySelector('button')?.addEventListener('click', () => renderTitle());
    return false;
  }
  if (ads) fillAds(el);
  const schematic = new Schematic(el.querySelector('#schematic') as HTMLElement);
  const controls = new Controls(el.querySelector('#controls') as HTMLElement);
  // on phones the pinned board sits right under the top bar; on PCs the bar floats over the board,
  // so the axis compass starts below it. Either way the bar's height depends on what it holds.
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
  ui = {
    el, scene, schematic, controls, topRO,
    hud: el.querySelector('#hud') as HTMLElement,
    banner: el.querySelector('#banner') as HTMLElement,
    startSplash: el.querySelector('#start-splash') as HTMLElement,
    toasts: el.querySelector('#toasts') as HTMLElement,
    step1Bar: el.querySelector('#stage-step1-bar') as HTMLElement,
    step1Help: el.querySelector('#step1-help') as HTMLElement,
    live: el.querySelector('#live') as HTMLElement,
  };

  hoverLayer = null;
  padSelectedSlice = null;
  padOpenAxis = null;
  padCamUpdater = null;
  scene.onCellClick = (i, raw) => onCellClick(i, raw);
  scene.onCellHover = i => onCellHover(i);
  scene.onCameraFrame = () => {
    if (!ui) return;
    if (padCamUpdater && canDirectOperate()) {
      padCamUpdater(ui.scene.getCameraBasis());
    }
  };
  scene.pickFilter = i => isPickable(i);
  schematic.onCellClick = i => {
    sound.unlock();
    if (isPickable(i)) onCellClick(i, i);
    else onCellClick(null, i);
  };
  schematic.onCellHover = i => onCellHover(i !== null && isPickable(i) ? i : null);
  controls.onEvent = e => onControlEvent(e);

  el.querySelectorAll<HTMLButtonElement>('.top-actions .icon-btn, .brand').forEach(b => {
    b.addEventListener('click', () => {
      const act = b.dataset['act'];
      if (act === 'symbols') toggleSymbols();
      else if (act === 'sound') toggleSound();
      else if (act === 'settings') showSettings();
      else if (act === 'help') showRules();
      else if (act === 'pause' || act === 'home') confirmQuit();
    });
  });
  el.querySelectorAll<HTMLButtonElement>('.stage-tools .tool-btn').forEach(b => {
    b.addEventListener('click', () => {
      const act = b.dataset['act'];
      if (act === 'explode') { toggleExplode(); return; }
      sound.click();
      const view = b.dataset['view'] as ViewPreset | undefined;
      if (view) scene.setView(view);
      if (act === 'zoom-in') scene.zoomBy(0.85);
      else if (act === 'zoom-out') scene.zoomBy(1 / 0.85);
    });
  });
  // shown while the final board is being checked (.game.reviewing)
  el.querySelector('[data-act="back-result"]')?.addEventListener('click', () => showResult(true));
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
  const setPcMapExpanded = (exp: boolean): void => {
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
      setPcMapExpanded(true);
      dropFocus(e);
    }
  }, true);
  el.querySelector<HTMLButtonElement>('[data-sch-zoom]')?.addEventListener('click', e => {
    e.stopPropagation();
    if (!isPcMiniStage()) return;
    sound.click();
    setPcMapExpanded(!pcMapExpanded);
    dropFocus(e);
  });
  el.querySelector<HTMLButtonElement>('[data-pc-mini-slot]')?.addEventListener('click', e => {
    if (!pcMapExpanded) return;
    sound.click();
    setPcMapExpanded(false);
    dropFocus(e);
  });

  applySettings();
  refresh();
  if (gameClock()) tcTicker = window.setInterval(tcTick, 100);
  return true;
}

function teardownGame(): void {
  cancelCpu();
  cpu?.dispose();
  cpu = null;
  window.clearInterval(tcTicker);
  tcTicker = 0;
  netQueue = [];
  reviewWait?.('gone');
  reviewWait = null;
  waitModal?.close();
  waitModal = null;
  helpOutsideCleanup?.();
  helpOutsideCleanup = null;
  stepHelpMenuOpen = false;
  lastHelpRenderKey = '';
  if (!ui) return;
  clockOff();
  tcPause();
  persist();
  resultModal?.close(true);
  resultModal = null;
  ui.topRO.disconnect();
  ui.scene.dispose();
  ui = null;
}

function syncTopButtons(): void {
  if (!ui) return;
  const sym = ui.el.querySelector<HTMLButtonElement>('[data-act="symbols"]');
  sym?.setAttribute('aria-pressed', String(settings.showSymbols));
  const snd = ui.el.querySelector<HTMLButtonElement>('[data-act="sound"]');
  if (snd) {
    snd.innerHTML = icon(settings.sound ? 'soundOn' : 'soundOff');
    snd.classList.toggle('is-muted', !settings.sound);
    snd.setAttribute('aria-label', settings.sound ? t().game.soundOn : t().game.soundOff);
  }
  ui.el.querySelector('[data-act="explode"]')?.setAttribute('aria-pressed', String(settings.explode));
}

// ── Derived state ──────────────────────────────────────────────────────────
function canPlaceNow(): boolean { return legalPlacements(gs).length > 0; }

/** Your side in CPU and online games; null when two people share this device. */
function mySide(): Player | null {
  return match.mode === 'cpu' ? match.human : match.mode === 'online' ? match.found.me : null;
}
/** The CPU or the online opponent is to move. */
function isOppTurn(): boolean {
  const me = mySide();
  return me !== null && gs.status === 'playing' && gs.current !== me;
}
/** "PLAYER 1" (〇) / "PLAYER 2" (×) for two people; "あなた" / "CPU" or the online opponent's name. */
function nameOf(p: Player): string {
  if (match.mode === 'cpu') return p === match.human ? t().common.you : 'CPU';
  if (match.mode === 'online') return p === match.found.me ? t().common.you : match.found.opponent;
  return p === 'O' ? 'PLAYER 1' : 'PLAYER 2';
}
/** The other side has the move: the CPU's turn, or an online opponent's (thinking, or its move being shown). */
function oppActing(): boolean { return cpuActing || (match.mode === 'online' && isOppTurn()); }
/** Human input is blocked during animations and while the other side plays its turn. */
function locked(): boolean { return busy || oppActing(); }

/** Label of step ① for the current turn ("配置" or "移動"). */
function step1Label(): string {
  if (phase === 'step2') {
    const last = log[log.length - 1];
    return last && last.step1.kind === 'move' ? t().hud.move : t().hud.place;
  }
  return canPlaceNow() ? t().hud.place : t().hud.move;
}

function targetsNow(): number[] {
  if (gs.status !== 'playing' || locked()) return [];
  if (phase === 'step1') {
    return canPlaceNow()
      ? legalPlacements(gs)
      : gs.board.map((m, i) => (m === gs.current ? i : -1)).filter(i => i >= 0);
  }
  if (phase === 'step1-move-from' && selectedFrom !== null) {
    return gs.board.map((m, i) => (m === null ? i : -1)).filter(i => i >= 0);
  }
  return [];
}

function isPickable(i: number): boolean {
  if (locked() || gs.status !== 'playing') return false;
  if (phase === 'step1') return canPlaceNow() ? gs.board[i] === null : gs.board[i] === gs.current;
  if (phase === 'step1-move-from') return gs.board[i] === null || gs.board[i] === gs.current;
  return false;
}

function winEntries(state: GameState): { line: Line; player: Player }[] {
  if (state.status === 'win:O' || state.status === 'win:X') {
    const p: Player = state.status === 'win:O' ? 'O' : 'X';
    return completedLines(state.board, p).map(line => ({ line, player: p }));
  }
  return [];
}

/** 王手: the opponent's lines that the player to move has to break this turn. */
function checkEntries(): { line: Line; player: Player }[] {
  if (gs.status !== 'playing') return [];
  const by = other(gs.current);
  return checkLines(gs).map(line => ({ line, player: by }));
}

/**
 * 詰み ends the game before the loser moves. A person who lost that way may look at the
 * final board (「盤面を確認する」) and, if they think it was misjudged, still play that turn
 * (「誤審の訂正」): it ends like any other turn.
 */
function canPlayOn(): boolean {
  const me = mySide();
  return gs.status === `win:${other(gs.current)}` && gs.winReason === 'mate'
    && (me === null || gs.current === me)
    // online, only within the 30 s to check the board
    && (match.mode !== 'online' || performance.now() < reviewUntil);
}
/** Only that turn can face the player to move with a line no cube move breaks (in normal play it would be over). */
function playingOn(): boolean {
  return gs.status === 'playing' && isMate(gs.board, other(gs.current));
}
/** Outcome hints: as set, and always on the turn played after 詰み, since that turn is for checking. */
function hintsOn(): boolean {
  return settings.showHints || playingOn();
}
/** The next stronger CPU level (level 6 once unlocked), if there is one. */
function nextLevelOf(): CpuLevel | null {
  if (match.mode !== 'cpu' || gs.status !== `win:${match.human}`) return null;
  const levels: CpuLevel[] = loadProgress().unlocked ? [...NORMAL_LEVELS, HIDDEN_LEVEL] : [...NORMAL_LEVELS];
  const i = levels.indexOf(match.level);
  return i >= 0 && i < levels.length - 1 ? levels[i + 1] : null;
}
/** "YOUR TURN" / "CPU TURN" / "OPPONENT TURN" / "PLAYER 1 TURN". */
function turnName(p: Player): string {
  if (match.mode === 'cpu') return p === match.human ? 'YOUR TURN' : 'CPU TURN';
  if (match.mode === 'online') return p === match.found.me ? 'YOUR TURN' : 'OPPONENT TURN';
  return `${nameOf(p)} TURN`;
}

/** "YOU WIN" / "CPU WIN" / "YOU LOSE" / "PLAYER 1 WIN" / "DRAW", with a short note only for the unusual endings. */
function resultText(state: GameState): { title: string; reason: string; color: string } {
  if (state.status === 'win:O' || state.status === 'win:X') {
    const w: Player = state.status === 'win:O' ? 'O' : 'X';
    const title = match.mode === 'cpu' ? (w === match.human ? 'YOU WIN' : 'CPU WIN')
      : match.mode === 'online' ? (w === match.found.me ? 'YOU WIN' : 'YOU LOSE')
      : `${nameOf(w)} WIN`;
    const reason = state.winReason === 'timeout' ? t().result.timeout
      : state.winReason === 'selfDestruct' ? t().result.selfDestruct : '';
    return { title, reason, color: PLAYER_COLORS[w].css };
  }
  return { title: 'DRAW', reason: t().result.limit(state.settings.turnLimit), color: '#ffcc4d' };
}

// ── Refresh (phase changes) ────────────────────────────────────────────────
function refresh(): void {
  if (!ui) return;
  const { scene, controls, el } = ui;
  // the panel is rebuilt below, so elements under the pointer won't fire "leave"
  hoverMove = null;
  peekLast = false;
  if (layerDragging) { // (and a drag still going on, when time runs out for example, won't end by itself)
    layerDragging = false;
    scene.setDragPreview(null, 0);
  }
  el.dataset['turn'] = gs.current;
  el.classList.toggle('over', gs.status !== 'playing');
  el.classList.toggle('reviewing', reviewing);
  el.classList.toggle('cpu-turn', oppActing());
  scene.setTurn(gs.current);
  scene.setBoard(gs.board);
  scene.setLastMoved(lastMoved);
  const canDirect = canDirectOperate();
  if (!canDirect) {
    hoverLayer = null;
  }
  scene.setSelected(phase === 'step1-move-from' ? selectedFrom : null);
  scene.setTargets(targetsNow(), gs.current);
  scene.setLabelsVisible(false);
  scene.setHover(null, null);
  ui.schematic.setHover(null);
  if (gs.status === 'playing') scene.clearWin();
  scene.setCheck(checkEntries());
  const checked = gs.status === 'playing' && inCheck(gs);
  padCamUpdater = null;
  const useCustomPanel = !cpuActing && canDirect;
  controls.render({
    state: gs, phase, selectedFrom, canPlace: canPlaceNow(), step1Label: step1Label(), log,
    resultText: gs.status !== 'playing' ? resultText(gs).title : undefined,
    canReview: canPlayOn(),
    reviewing,
    nextLevel: nextLevelOf() !== null,
    names: { O: nameOf('O'), X: nameOf('X') },
    cpu: match.mode === 'cpu' ? { side: other(match.human), label: levelLabel(match.level), acting: cpuActing }
      : match.mode === 'online' ? { side: other(match.found.me), label: match.found.opponent, acting: oppActing(), online: true }
      : null,
    reviewLeft: reviewing && match.mode === 'online' && reviewUntil ? reviewLeftText() : null,
    check: checked
      ? { by: other(gs.current), escapes: hintsOn() ? breakingMoves(gs.board, other(gs.current)).length : null }
      : null,
    customOpBody: useCustomPanel ? (host => {
      const res = renderCubePad(host, {
        gs,
        scene,
        selected: selectedMove,
        busy: locked(),
        basis: scene.getCameraBasis(),
        mode: padMode,
        openAxis: padOpenAxis,
        selectedSlice: padSelectedSlice,
        onMode: m => {
          sound.click();
          padMode = m;
          hoverMove = null;
          hoverLayer = null;
          refresh();
        },
        onOpenAxis: ax => {
          sound.click();
          padOpenAxis = ax;
          padSelectedSlice = selectedMove?.kind === 'rotate' && selectedMove.axis === ax
            ? { axis: ax, layer: selectedMove.layer }
            : null;
          hoverLayer = null;
          refresh();
        },
        onSelectSlice: lp => {
          sound.click();
          padSelectedSlice = lp;
          if (lp) padOpenAxis = lp.axis;
          refresh();
        },
        onHoverMove: m => { hoverMove = m; updatePreview(); },
        onSelectMove: m => {
          if (!selectedMove || !movesEqual(selectedMove, m)) sound.preview();
          selectedMove = m;
          hoverMove = null;
          padOpenAxis = m.axis;
          if (m.kind === 'rotate') {
            padSelectedSlice = { axis: m.axis, layer: m.layer };
          }
          refresh();
          showConfirm();
        },
        onHoverLayer: lp => onLayerHover(lp),
        onLayerDrag: on => { layerDragging = on; },
      });
      padCamUpdater = res.updateCamera ?? null;
    }) : undefined,
  });
  controls.setBusy(locked());
  syncMobileTabs(true);
  updatePreview();
  updateHud();
  renderStep1Help();
  persist();
  maybeStartCpu();
}

/**
 * After a cube move is chosen: scrolls to 「確定」 if it is out of sight (設定: 自動スクロール).
 * Only once a turn, so that choosing again never moves the panel under the player's finger.
 */
function showConfirm(): void {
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

/** Renders the frontmost Step ① / ② help window (with compact × popover) and stage Step ① pill. */
function renderStep1Help(force = false): void {
  if (!ui) return;
  const host = ui.step1Help;
  const bar = ui.step1Bar;
  const inStep1 = gs.status === 'playing' && (phase === 'step1' || phase === 'step1-move-from');
  const inStep2 = gs.status === 'playing' && phase === 'step2' && !reviewing;

  // Compact bottom-center stage pill (move-from selection / CPU thinking)
  if (!inStep1 || busy) {
    bar.hidden = true;
    bar.innerHTML = '';
  } else if (oppActing()) {
    const label = match.mode === 'cpu' ? levelLabel(match.level) : match.mode === 'online' ? match.found.opponent : '';
    const msg = match.mode === 'online' ? t().online.oppThinking : t().controls.cpuThinking;
    bar.hidden = false;
    bar.innerHTML = `<div class="s1-stage-pill cpu" role="status"><span class="cpu-orb sm" aria-hidden="true"></span><b>${msg}</b><span class="think-dots" aria-hidden="true"><i></i><i></i><i></i></span>${label ? `<small>${label}</small>` : ''}</div>`;
  } else if (phase === 'step1-move-from' && selectedFrom !== null) {
    const C = t().controls;
    bar.hidden = false;
    bar.innerHTML = `<div class="s1-stage-pill pick"><span>${C.selected} <b>${cellName(selectedFrom)}</b></span><button type="button" class="btn sm ghost" data-act="deselect">${C.reselect}<kbd>Esc</kbd></button></div>`;
    bar.querySelector('[data-act="deselect"]')?.addEventListener('click', () => deselectPiece());
  } else {
    bar.hidden = true;
    bar.innerHTML = '';
  }

  // Determine active frontmost help step (1 or 2)
  const step: 1 | 2 | null = oppActing() || busy
    ? null
    : inStep1 && settings.showStep1Help && !step1HelpHiddenMatch
      ? 1
      : inStep2 && settings.showStep2Help && !step2HelpHiddenMatch
        ? 2
        : null;

  if (step === null) {
    helpOutsideCleanup?.();
    helpOutsideCleanup = null;
    stepHelpMenuOpen = false;
    lastHelpRenderKey = '';
    host.hidden = true;
    host.innerHTML = '';
    placeToasts();
    return;
  }

  const checked = inCheck(gs);
  const escapes = step === 2 && checked && hintsOn() ? breakingMoves(gs.board, other(gs.current)).length : null;
  const key = `${step}:${phase}:${canPlaceNow() ? 1 : 0}:${selectedFrom === null ? 0 : 1}:${checked ? 1 : 0}:${escapes ?? ''}:${stepHelpMenuOpen ? 1 : 0}:${getLang()}`;
  if (!force && key === lastHelpRenderKey && !host.hidden) return;
  lastHelpRenderKey = key;

  helpOutsideCleanup?.();
  helpOutsideCleanup = null;

  const C = t().controls;
  host.hidden = false;
  host.dataset['step'] = String(step);

  const title = step === 1 ? step1Label() : C.cubeTitle;
  const checkHtml = checked
    ? step === 1
      ? `<div class="check-note" role="alert"><b>${C.check}</b>${C.checkStep1(nameOf(other(gs.current)))}</div>`
      : `<div class="check-note" role="alert"><b>${C.check}</b>${C.checkStep2(nameOf(other(gs.current)))}${escapes !== null ? `<span class="check-n">${C.escapes(escapes)}</span>` : ''}</div>`
    : '';
  const leadHtml = step === 1
    ? canPlaceNow()
      ? `<p class="lead">${C.leadPlace}</p>`
      : selectedFrom === null
        ? `<p class="lead">${C.leadPickPiece}</p>`
        : `<p class="lead">${C.leadPickTarget}</p>`
    : `<p class="lead">${C.helpStep2Lead}</p>`;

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
        <span class="s1h-title" id="s1h-title">${title}</span>
        <span class="s1h-badge">${C.helpBadge}</span>
      </div>
      ${checkHtml}
      ${leadHtml}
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

function syncMobileTabs(phaseCheck = false): void {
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

function schematicState(preview: SchematicState['preview'], guide: CubeMove | null): SchematicState {
  // a preview shows another board, where the winning cells are elsewhere
  const win = gs.status !== 'playing' && !preview ? [...new Set(winEntries(gs).flatMap(e => e.line))] : [];
  return {
    board: gs.board,
    targets: targetsNow(),
    selected: phase === 'step1-move-from' ? selectedFrom : null,
    lastMoved,
    win,
    check: checkEntries().flatMap(e => e.line),
    preview,
    guide,
  };
}

/** Cheap in-place update for hover / selection / peek changes. */
function updatePreview(): void {
  if (!ui) return;
  const { scene, schematic, controls } = ui;
  let move: CubeMove | null = null;
  let candidate = false;
  if (phase === 'step2' && gs.status === 'playing' && !busy) {
    // during the CPU's turn only its own choice is shown
    move = cpuActing ? selectedMove : (hoverMove ?? selectedMove);
    candidate = move !== null;
  } else if (reviewing && !busy) {
    move = hoverMove ?? selectedMove;
    candidate = move !== null;
  } else if (peekLast && gs.lastCubeMove && gs.status === 'playing' && !locked()) {
    move = gs.lastCubeMove;
  }

  let outcome: Outcome | null = null;
  let lines: { line: Line; player: Player }[] = [];
  let after: Mark[] | null = null;
  if (candidate && move) {
    // reviewing: the finished game is tried as if the mated player were still to move
    const base: GameState = reviewing ? { ...gs, status: 'playing' } : gs;
    const res = resolveAfterCubeMove(base, move);
    after = res.board;
    if (hintsOn() || reviewing) {
      // the outcome text speaks to the mover, so it is only shown for your own moves
      if (!cpuActing) outcome = outcomeOf(res, base.current, inCheck(base));
      lines = completedLines(res.board).map(line => ({ line, player: res.board[line[0]] as Player }));
    }
  }
  scene.setCubeMovePreview(move, { lines, ghosts: candidate, muted: !candidate });
  schematic.update(schematicState(candidate && move && after ? { move, after } : null, move));
  controls.setSelected(selectedMove);
  controls.setCancelTip(
    selectedMove ? t().controls.undoMoveTip
      : padSelectedSlice ? t().controls.undoSliceTip
      : t().controls.undoTip,
  );
  controls.setPreviewInfo(
    candidate ? move : null,
    outcome,
    candidate && move ? describeCubeMove(move) : undefined,
  );
  const badge = ui.el.querySelector<HTMLElement>('.mob-tab-badge');
  if (badge) badge.hidden = !(candidate && move);
  syncLayerFocus();
}

function canDirectOperate(): boolean {
  return ((phase === 'step2' && gs.status === 'playing' && !locked()) || (reviewing && !busy));
}

function onLayerHover(lp: LayerPick | null): void {
  if (!ui) return;
  hoverLayer = canDirectOperate() ? lp : null;
  ui.scene.setLayerFocus(hoverLayer ?? (padMode === 'rotate' ? padSelectedSlice : null));
}

function syncLayerFocus(): void {
  if (!ui) return;
  const active = canDirectOperate();
  ui.scene.setLayerFocus(active ? (hoverLayer ?? (padMode === 'rotate' ? padSelectedSlice : null)) : null);
}

function outcomeOf(res: GameState, mover: Player, checked: boolean): Outcome | null {
  if (res.status === `win:${mover}`) return 'mate';
  if (res.status === 'win:O' || res.status === 'win:X') return res.winReason === 'notBroken' ? 'notBroken' : 'self';
  if (res.status === 'draw') return 'limit';
  if (completedLines(res.board, mover).length > 0) return 'check';
  return checked ? 'escape' : null;
}

/**
 * Top bar: 〇 on the left and × on the right (name, hand, clock), the turn status in between.
 * Only 王手 is highlighted; otherwise it simply reads YOUR TURN / CPU TURN / PLAYER n TURN.
 */
function updateHud(): void {
  if (!ui) return;
  const H = t().hud;
  const playing = gs.status === 'playing';
  const clock = gameClock();
  for (const p of ['O', 'X'] as const) {
    const el = ui.hud.querySelector<HTMLElement>(`[data-side="${p}"]`);
    if (!el) continue;
    const n = gs.hand[p];
    const dots = Array.from({ length: 6 }, (_, i) => `<i class="${i < n ? 'in' : ''}"></i>`).join('');
    const lv = match.mode === 'cpu' && p !== match.human ? `<small>${levelLabel(match.level)}</small>` : '';
    el.className = `hud-side ${p.toLowerCase()}${playing && !reviewing && gs.current === p ? ' cur' : ''}`;
    el.innerHTML = `<span class="hud-chip">${PLAYER_COLORS[p].glyph}</span>
      <span class="hud-info"><span class="hud-name">${nameOf(p)}${lv}</span>
        <span class="hud-hand" title="${H.handTip(n)}"><span class="dots">${dots}</span><span class="hud-hand-n">${n > 0 ? H.hand(n) : H.movePhase}</span><span class="hud-hand-s">${H.handShort(n)}</span></span></span>
      ${clock ? `<span class="hud-clock" data-clock="${p}" title="${H.clockTip}">${icon('timer')}<b></b></span>` : ''}`;
  }
  const st = ui.hud.querySelector<HTMLElement>('.hud-status');
  if (st) {
    const s = hudStatus();
    st.className = `hud-status ${s.cls}`;
    st.innerHTML = `<span class="hud-main">${s.main}</span><span class="hud-sub">${s.sub}</span>`;
  }
  renderClocks();
}

function hudStatus(): { main: string; sub: string; cls: string } {
  const H = t().hud;
  const ply = `<span class="hud-ply">${H.ply(gs.ply, gs.settings.turnLimit)}</span>`;
  if (reviewing) return { main: H.reviewing, sub: `<span>${H.reviewingSub}</span>`, cls: 'review' };
  if (gs.status !== 'playing') return { main: resultText(gs).title, sub: ply, cls: 'over' };
  const s1 = phase !== 'step2';
  const steps = `<span class="st ${s1 ? 'on' : 'done'}">①${step1Label()}</span><span class="st ${s1 ? '' : 'on'}">②${H.cube}</span>`;
  const checked = inCheck(gs);
  if (isOppTurn()) {
    const thinking = oppActing() && s1 ? '<span class="think-dots"><i></i><i></i><i></i></span>' : '';
    // the other side being in check is your 王手: a small mark, not the highlight
    const badge = checked ? `<span class="hud-badge">${H.checkBadge}</span>` : '';
    // the CPU is always × (red); an online opponent may be either colour
    return match.mode === 'online'
      ? { main: `OPPONENT TURN${thinking}${badge}`, sub: steps + ply, cls: 'turn' }
      : { main: `CPU TURN${thinking}${badge}`, sub: steps + ply, cls: 'cpu' };
  }
  if (checked) {
    const who = match.mode === 'local' ? `<span class="hud-who">${nameOf(gs.current)}</span>` : '';
    return { main: H.check, sub: who + steps + ply, cls: 'check' };
  }
  return { main: turnName(gs.current), sub: steps + ply, cls: 'turn' };
}

function announceTurn(): void {
  if (!ui || gs.status !== 'playing') return;
  const P = PLAYER_COLORS[gs.current];
  const checked = inCheck(gs);
  const H = t().hud;
  const sub = checked ? H.bannerCheck : canPlaceNow() ? H.bannerHand(gs.hand[gs.current]) : H.movePhase;
  ui.banner.innerHTML = `<div class="banner-inner ${gs.current.toLowerCase()}${checked ? ' check' : ''}"><span class="b-chip">${P.glyph}</span><span class="b-main">${turnName(gs.current)}</span><span class="b-sub">${sub}</span></div>`;
  ui.banner.classList.remove('show');
  void ui.banner.offsetWidth;
  ui.banner.classList.add('show');
  ui.live.textContent = checked
    ? H.liveCheck(nameOf(gs.current), nameOf(other(gs.current)))
    : H.liveTurn(nameOf(gs.current));
  if (checked) sound.check();
  else sound.turn(gs.current);
}

/** While the help window is open, notices move left of it (below it if there is no room); otherwise they are centred. */
function placeToasts(): void {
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

function toast(msg: string, kind: 'info' | 'warn' = 'info'): void {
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

// ── Board interaction ──────────────────────────────────────────────────────
function onCellHover(i: number | null): void {
  if (!ui) return;
  if (oppActing()) return; // the other side's turn (its own hover marker may be showing)
  let ghost: Player | null = null;
  if (i !== null && !busy && gs.status === 'playing' && gs.board[i] === null
    && ((phase === 'step1' && canPlaceNow()) || (phase === 'step1-move-from' && selectedFrom !== null))) {
    ghost = gs.current;
  }
  ui.scene.setHover(i, ghost);
  ui.schematic.setHover(i);
}

function onCellClick(i: number | null, raw: number | null): void {
  sound.unlock();
  if (!ui || gs.status !== 'playing') return;
  if (oppActing()) {
    if (raw !== null && performance.now() - lastBusyToast > 2500) {
      lastBusyToast = performance.now();
      sound.invalid();
      toast(match.mode === 'online' ? t().toast.oppTurn : t().toast.cpuTurn);
    }
    return;
  }
  if (busy) return;
  if (phase === 'step2') {
    if (raw !== null) {
      sound.invalid();
      toast(t().toast.pickCube, 'info');
    }
    return;
  }
  if (i === null) {
    if (raw !== null) explainInvalid(raw);
    return;
  }
  if (phase === 'step1') {
    if (canPlaceNow()) { void doPlace(i); return; }
    selectedFrom = i;
    phase = 'step1-move-from';
    sound.select();
    refresh();
    return;
  }
  // step1-move-from
  if (i === selectedFrom) { deselectPiece(); return; }
  if (gs.board[i] === gs.current) {
    selectedFrom = i;
    sound.select();
    refresh();
    return;
  }
  if (selectedFrom !== null && gs.board[i] === null) void doMove(selectedFrom, i);
}

function deselectPiece(): void {
  if (phase !== 'step1-move-from') return;
  selectedFrom = null;
  phase = 'step1';
  sound.deselect();
  refresh();
}

function explainInvalid(raw: number): void {
  if (!ui) return;
  sound.invalid();
  ui.scene.flashInvalid(raw);
  const m = gs.board[raw];
  const T = t().toast;
  if (canPlaceNow()) toast(m ? T.occupied : T.cantPlace, 'warn');
  else if (m && m !== gs.current) toast(T.notYours, 'warn');
  else if (!m && phase === 'step1') toast(T.pickOwn, 'warn');
  else toast(T.cantPick, 'warn');
}

function pushHistory(): void {
  history.push(snapshot());
  if (history.length > HISTORY_MAX) history.shift();
}

function setBusy(b: boolean): void {
  busy = b;
  if (!ui) return;
  ui.el.classList.toggle('busy', b);
  ui.controls.setBusy(locked());
  if (b) {
    ui.scene.setTargets([], gs.current);
    ui.scene.setHover(null, null);
    ui.schematic.setHover(null);
  }
  renderStep1Help();
}

async function doPlace(i: number): Promise<void> {
  const u = ui;
  if (!u) return;
  const mark = gs.current;
  pushHistory();
  setBusy(true);
  sound.place(mark);
  const next = applyStep1Place(gs, i);
  log = [...log, { ply: gs.ply + 1, player: mark, step1: { kind: 'place', index: i }, cube: null }];
  await u.scene.animatePlace(i, mark).catch(() => undefined);
  if (ui !== u) return;
  gs = next;
  lastMoved = i;
  noteOwnLine(mark);
  phase = 'step2';
  selectedMove = null;
  padSelectedSlice = null;
  setBusy(false);
  refresh();
}

async function doMove(from: number, to: number): Promise<void> {
  const u = ui;
  if (!u) return;
  const mark = gs.current;
  pushHistory();
  setBusy(true);
  sound.move(mark); // it lands with the place sound, timed to the animation's touchdown
  const next = applyStep1Move(gs, from, to);
  log = [...log, { ply: gs.ply + 1, player: mark, step1: { kind: 'move', from, to }, cube: null }];
  u.scene.setSelected(null);
  await u.scene.animateMove(from, to, mark).catch(() => undefined);
  if (ui !== u) return;
  gs = next;
  lastMoved = to;
  selectedFrom = null;
  noteOwnLine(mark);
  phase = 'step2';
  selectedMove = null;
  padSelectedSlice = null;
  setBusy(false);
  refresh();
}

/** Step ① completed your own line: it only counts if it survives your cube move (then it is 王手). */
function noteOwnLine(mark: Player): void {
  if (gs.status !== 'playing' || cpuActing || completedLines(gs.board, mark).length === 0) return;
  toast(isMate(gs.board, mark) ? t().toast.unbreakable : t().toast.ownLine);
}

async function doCubeMove(move: CubeMove): Promise<void> {
  const u = ui;
  if (!u || busy || phase !== 'step2' || gs.status !== 'playing') return;
  if (!legalCubeMoves(gs).some(m => movesEqual(m, move))) { sound.invalid(); return; }
  const mover = gs.current;
  const plyBefore = gs.ply;
  tcEndTurn(gs.current); // the turn is over once the cube move is confirmed
  pushHistory();
  sound.confirm();
  selectedMove = null;
  hoverMove = null;
  padSelectedSlice = null;
  setBusy(true);
  u.scene.setLabelsVisible(false);
  u.scene.setCheck([]); // the pieces are about to move
  updatePreview();
  const next = resolveAfterCubeMove(gs, move);
  const perm = movePermutation(move);
  const lastEntry = log[log.length - 1];
  if (lastEntry && lastEntry.cube === null) log = [...log.slice(0, -1), { ...lastEntry, cube: move }];
  // online: your turn goes to the room at once (your opponent's, being shown, came from it)
  if (match.mode === 'online' && !applyingRemote && mover === match.found.me && lastEntry) {
    match.link.turn(plyBefore, { step1: lastEntry.step1, cube: move });
  }

  await wait(110);
  if (ui !== u) return;
  if (move.kind === 'rotate') {
    sound.rotate();
    await u.scene.animateRotate(move, next.board).catch(() => undefined);
  } else {
    sound.slide();
    await u.scene.animateSlide(move, next.board).catch(() => undefined);
  }
  if (ui !== u) return;
  gs = next;
  lastMoved = lastMoved !== null ? perm[lastMoved] : null;
  phase = 'step1';
  selectedFrom = null;
  if (gs.status !== 'playing') {
    finishLog();
    await finishGame();
    return;
  }
  setBusy(false);
  refresh();
  announceTurn();
  tcStart();
}

function finishLog(): void {
  const lastEntry = log[log.length - 1];
  if (lastEntry) log = [...log.slice(0, -1), { ...lastEntry, result: gs.status }];
}

async function finishGame(): Promise<void> {
  const u = ui;
  if (!u) return;
  cpuActing = false;
  clockOff();
  tcPause();
  if (match.mode !== 'online') clearSave();
  const me = mySide();
  // online, the player who was mated has 30 s to check the board (and may challenge the call)
  reviewUntil = match.mode === 'online' && gs.winReason === 'mate' && gs.current === me ? performance.now() + MATE_REVIEW_MS : 0;
  setBusy(true);
  refresh();
  u.scene.showWin(winEntries(gs));
  // against the CPU or online the jingle is from your side: the other side's win sounds like a loss
  const happy = me === null || gs.status === `win:${me}`;
  if (match.mode === 'cpu') {
    const result: GameResult = gs.status === 'draw' ? 'd' : happy ? 'w' : 'l';
    justUnlocked = recordResult(match.level, result, { undos: match.undos });
    recorded = { level: match.level, result };
  }
  const waitForOnlineReview = match.mode === 'online' && gs.winReason === 'mate' && happy && !netFinal;
  const stagedResult = gs.status !== 'draw' && !waitForOnlineReview;
  u.live.textContent = `${resultText(gs).title} ${resultText(gs).reason}`;

  if (stagedResult) {
    if (gs.winReason === 'selfDestruct') {
      sound.boom();
      await wait(660);
    } else {
      await wait(420);
    }
    if (ui !== u) return;
    setBusy(false);
    refresh();
    // Stage 1: Show frameless WIN/LOSE hero centered over blurred backdrop
    if (happy) sound.win();
    else sound.lose();
    showResult(false, true);
    const modalRef = resultModal;
    await pause(1250);
    if (ui !== u || !modalRef || resultModal !== modalRef) return;
    // Stage 2: Keep backdrop steady; materialize result card window + stats, buttons & aside
    if (happy) sound.winReveal();
    else sound.loseReveal();
    modalRef.el.classList.remove('win-stage1');
    modalRef.el.classList.add('win-stage2');
    const review = modalRef.aside?.querySelector<HTMLButtonElement>('[data-act="review"]');
    setTimeout(() => { if (resultModal === modalRef) review?.focus({ preventScroll: true }); }, 240);
    if (justUnlocked) {
      sound.secret(0.75);
      justUnlocked = false;
    }
    return;
  }

  if (gs.status === 'draw') sound.draw();
  else if (gs.winReason === 'selfDestruct') sound.selfDestruct(happy);
  else if (happy) sound.win();
  else sound.lose();
  await wait(gs.winReason === 'selfDestruct' ? 1500 : 1100);
  if (ui !== u) return;
  setBusy(false);
  refresh();
  // online: you mated your opponent, who may check the board before the result is final
  // (the room keeps the result; nothing is recorded on this device)
  if (waitForOnlineReview) {
    const how = await waitForOpponentReview(u);
    if (ui !== u || how === 'playOn') return; // they challenged the call: the game goes on
  }
  showResult(false, false);
}

/**
 * 「盤面を確認する」 (after 詰み): the result closes and every cube move can be previewed on
 * the final board, without playing it. 「誤審の訂正」 there plays on (see playOn).
 */
function reviewBoard(): void {
  if (!ui || busy || !canPlayOn()) return;
  resultModal?.close(true);
  resultModal = null;
  reviewing = true;
  selectedMove = null;
  hoverMove = null;
  refresh();
}

/**
 * 「誤審の訂正」: the game goes on from the 詰み position with the mated player to move.
 * That turn ends like any other: if the opponent's line is still on the board, it is lost.
 */
function playOn(): void {
  if (!ui || busy || !canPlayOn()) return;
  // online, the room is told; its clock runs from now
  if (match.mode === 'online') match.link.playOn();
  resumeAfterMate();
}

/** 次のレベル: a new game against the next stronger CPU, with the same turn order and clock. */
function startNextLevel(): void {
  const lv = nextLevelOf();
  if (!lv || match.mode !== 'cpu') return;
  setSetting('cpuLevel', lv);
  startGame({ ...match, level: lv });
}

/**
 * 取消 (step ②): strictly undo ONE step at a time:
 *  1) If a cube move is selected -> deselect that move (stay in step ②)
 *  2) Else if a layer slice is selected -> deselect that slice (stay in step ②)
 *  3) Else -> take back this turn's step ① placement/move.
 */
function handleStep2Cancel(): void {
  if (!ui || locked() || phase !== 'step2' || gs.status !== 'playing') return;
  if (!releaseSelection()) cancelStep1();
}

/** Lets go of the chosen cube move or, without one, of the chosen layer; false if nothing was chosen. */
function releaseSelection(): boolean {
  if (selectedMove) {
    selectedMove = null;
    hoverMove = null;
    sound.cancel();
  } else if (padSelectedSlice) {
    padSelectedSlice = null;
    hoverLayer = null;
    sound.deselect();
  } else {
    return false;
  }
  refresh(); // (rebuilds the cube pad, so its buttons and layers lose the colour of the choice)
  return true;
}

/** 取消 (step ②): take back this turn's placement or move, to make it again. */
function cancelStep1(): void {
  if (!ui || locked() || phase !== 'step2' || gs.status !== 'playing') return;
  // the snapshot taken just before this turn's step ①
  const snap = history[history.length - 1];
  if (!snap || snap.gameState.ply !== gs.ply || snap.gameState.current !== gs.current) return;
  const kind = log[log.length - 1]?.step1.kind === 'move' ? 'move' : 'place';
  history = history.slice(0, -1);
  restore(snap);
  // a move starts over from choosing the piece, not with it still lifted
  if (snap.phase === 'step1-move-from') { phase = 'step1'; selectedFrom = null; }
  sound.undo();
  toast(t().toast.undone(kind));
  refresh();
}

function restore(snap: Snapshot): void {
  if (!ui) return;
  const wasOver = gs.status !== 'playing';
  gs = snap.gameState;
  phase = snap.phase;
  selectedFrom = snap.selectedFrom;
  lastMoved = snap.lastMoved;
  log = snap.log;
  selectedMove = null;
  hoverMove = null;
  padSelectedSlice = null;
  resultModal?.close(true);
  resultModal = null;
  ui.scene.clearWin();
  if (wasOver) clockOn();
}

// ── CPU turn ───────────────────────────────────────────────────────────────
function cancelCpu(): void {
  cpuToken++;
  cpu?.cancel();
  cpuActing = false;
}

function maybeStartCpu(): void {
  if (!ui || !cpu || cpuActing || busy || !isOppTurn() || match.mode !== 'cpu') return;
  const token = cpuToken;
  setTimeout(() => { if (token === cpuToken) void runCpuTurn(); }, 30);
}

/**
 * On a clock the CPU must not lose on time: it keeps its search well inside the
 * time left (its turn also spends ~2 s showing the move). Undefined = the level's own budget.
 */
function cpuThinkBudget(level: CpuLevel): number | undefined {
  const c = gameClock();
  if (!c) return undefined;
  const own = LEVEL_PARAMS[level].timeMs;
  if (own <= 0) return undefined;
  const left = c.left[gs.current] - tcUsed(c);
  const cap = left > 0 ? Math.max(400, left / 12) : c.byoyomiMs - 4000;
  return Math.max(300, Math.min(own, cap));
}

async function untilNoModal(alive: () => boolean): Promise<void> {
  if (!isModalOpen()) return;
  // pause while the rules / settings are open so you don't miss the CPU's move
  // (that wait is yours, so the CPU's clock is held meanwhile)
  tcHold = true;
  tcPause();
  while (alive() && isModalOpen()) await new Promise<void>(r => setTimeout(r, 200));
  tcHold = false;
  if (alive()) tcStart();
}

/**
 * The CPU's turn, shown at a readable pace: think → point at its cell (or
 * lift its piece) → place / move → show the chosen cube move → play it.
 */
async function runCpuTurn(): Promise<void> {
  const u = ui, client = cpu;
  if (!u || !client || cpuActing || busy || !isOppTurn() || match.mode !== 'cpu') return;
  const level = match.level;
  const token = ++cpuToken;
  const alive = (): boolean => token === cpuToken && ui === u;
  /** The CPU waits for your dialogs. */
  const hold = (): Promise<void> => untilNoModal(alive);
  cpuActing = true;
  selectedMove = null;
  hoverMove = null;
  refresh();

  const step1Done = phase === 'step2';
  const [decision] = await Promise.all([
    client.think(gs, level, step1Done, cpuThinkBudget(level)),
    wait((step1Done ? 450 : 800) + Math.random() * 400),
  ]);
  if (!alive()) return;
  if (!decision) { cpuActing = false; refresh(); return; }
  await hold();
  if (!alive()) return;
  const say = (desc: string): string => t().hud.liveCpu(desc);

  const me = gs.current;
  if (!step1Done && decision.step1) {
    const a = decision.step1;
    if (a.kind === 'place') {
      u.scene.setHover(a.index, me);
      u.schematic.setHover(a.index);
      await wait(380);
      if (!alive()) return;
      u.scene.setHover(null, null);
      u.schematic.setHover(null);
      u.live.textContent = say(describeStep1(a, getLang()));
      await doPlace(a.index);
    } else {
      u.scene.setSelected(a.from);
      sound.select();
      await wait(520);
      if (!alive()) return;
      u.live.textContent = say(describeStep1(a, getLang()));
      await doMove(a.from, a.to);
    }
    if (!alive() || gs.status !== 'playing') return; // e.g. the clock ran out meanwhile
  }

  const cube = decision.cube;
  selectedMove = cube;
  sound.preview();
  updatePreview();
  u.live.textContent = say(describeMove(cube, getLang()));
  await wait(1050);
  if (!alive()) return;
  await hold();
  if (!alive()) return;
  cpuActing = false;
  await doCubeMove(cube);
}

// ── Controls panel events ──────────────────────────────────────────────────
function onControlEvent(e: ControlEvent): void {
  sound.unlock();
  // while the other side plays, only the result / navigation stay available
  if (oppActing() && e.type !== 'showResult' && e.type !== 'replay' && e.type !== 'title') return;
  switch (e.type) {
    case 'hoverMove':
      hoverMove = e.move;
      updatePreview();
      break;
    case 'selectMove':
      if (!selectedMove || !movesEqual(selectedMove, e.move)) sound.preview();
      selectedMove = e.move;
      updatePreview();
      break;
    case 'confirm':
      if (selectedMove && !reviewing) void doCubeMove(selectedMove);
      break;
    case 'cancel':
      handleStep2Cancel();
      break;
    case 'peekLast':
      if (e.on && !peekLast) sound.preview();
      peekLast = e.on;
      updatePreview();
      break;
    case 'axisSwitch':
      sound.click();
      break;
    case 'toggleLog':
      sound.toggle(e.open);
      break;
    case 'deselectPiece':
      deselectPiece();
      break;
    case 'showResult':
      showResult(true);
      break;
    case 'review':
      sound.click();
      reviewBoard();
      break;
    case 'playOn':
      sound.click();
      playOn();
      break;
    case 'nextLevel':
      sound.click();
      startNextLevel();
      break;
    case 'replay':
      sound.click();
      if (match.mode === 'online') onlineAgain();
      else startGame();
      break;
    case 'title':
      sound.click();
      renderTitle();
      break;
  }
}

// ── Toggles ────────────────────────────────────────────────────────────────
function toggleSound(): void {
  const next = !settings.sound;
  if (!next) {
    settings = { ...settings, sound: false };
    saveSettings(settings);
    sound.playOffThenMute();
    if (ui) syncTopButtons();
  } else {
    setSetting('sound', true);
    sound.unlock();
    sound.toggle(true);
  }
  toast(settings.sound ? t().game.soundOn : t().game.soundOff);
}
function toggleSymbols(): void {
  setSetting('showSymbols', !settings.showSymbols);
  sound.toggle(settings.showSymbols);
  toast(settings.showSymbols ? t().game.symbolsOn : t().game.symbolsOff);
}
function toggleExplode(): void {
  setSetting('explode', !settings.explode);
  sound.whoosh();
}

// ── Keyboard ───────────────────────────────────────────────────────────────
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
      if (stepHelpMenuOpen) {
        stepHelpMenuOpen = false;
        sound.click();
        renderStep1Help(true);
        break;
      }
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

// ═══════════════════════════════ Modals ════════════════════════════════════

function showRules(): void {
  const m = openModal({
    title: t().rules.title, subtitle: t().rules.tag, content: rulesHTML(), className: 'wide rules-modal',
  });
  const tabs = [...m.el.querySelectorAll<HTMLButtonElement>('.rules-tab')];
  const panels = [...m.el.querySelectorAll<HTMLElement>('.rules-panel')];
  const win = m.el.querySelector<HTMLElement>('.rules-win');
  const selectTab = (id: string, focusTab = false): void => {
    tabs.forEach(tab => {
      const on = tab.dataset['tab'] === id;
      tab.classList.toggle('on', on);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on && focusTab) tab.focus();
    });
    panels.forEach(panel => {
      panel.hidden = panel.dataset['panel'] !== id;
    });
    if (win) win.scrollTop = 0;
  };
  tabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => {
      sound.click();
      selectTab(tab.dataset['tab'] ?? 'quick');
    });
    tab.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      sound.click();
      selectTab(tabs[next].dataset['tab'] ?? 'quick', true);
    });
  });
  m.el.querySelectorAll<HTMLButtonElement>('[data-jump]').forEach(btn => {
    btn.addEventListener('click', () => {
      sound.click();
      selectTab(btn.dataset['jump'] ?? 'quick');
    });
  });
}

/**
 * The result: YOU WIN / CPU WIN (PLAYER n WIN), a few figures, and タイトルへ・もう一度・次のレベル.
 * After a 詰み loss, 「盤面を確認する」 comes in a window of its own beside it.
 */
function showResult(reopen = false, stagedWin = false): void {
  if (!ui || gs.status === 'playing') return;
  if (reviewing) {
    reviewing = false;
    selectedMove = null;
    refresh();
  }
  resultModal?.close(true);
  const TR = t().result, TC = t().common;
  const r = resultText(gs);
  const winner: Player | null = gs.status === 'win:O' ? 'O' : gs.status === 'win:X' ? 'X' : null;
  const placed = log.filter(e => e.step1.kind === 'place').length;
  const moved = log.length - placed;
  const vsCpu = match.mode === 'cpu' ? match : null;
  const me = mySide();
  const clocked = match.mode === 'local' ? null : match.clock;
  // a game that ended during your turn (降参, a lost connection) also spent that turn's time
  const myLeft = clocked && me
    ? Math.max(0, clocked.left[me] - (gs.current === me ? clocked.used : 0))
    : 0;
  const unlock = vsCpu && justUnlocked
    ? `<div class="unlock" role="status">${icon('zap')}<div><b>${TR.unlockTitle}</b>
        <span>${TR.unlockBody(levelLabel(HIDDEN_LEVEL))}</span></div></div>`
    : '';
  const body = `
    <div class="result" style="--rc:${r.color}">
      <div class="result-hero">
        <div class="result-icon">${winner ? `<span class="rchip ${winner.toLowerCase()}">${PLAYER_COLORS[winner].glyph}</span>` : '<span class="rchip draw">＝</span>'}</div>
        <div class="result-title">${r.title}</div>
      </div>
      <div class="result-details">
        <div class="result-details-inner">
          ${r.reason ? `<div class="result-reason">${r.reason}</div>` : ''}
          <dl class="stats">
            <div><dt>${TR.moves}</dt><dd>${gs.ply}</dd></div>
            ${clocked && me
              ? `<div><dt>${TR.timeLeft}</dt><dd>${myLeft > 0 || gs.winReason === 'timeout'
                ? fmtClock(myLeft) : TR.byoyomi}</dd></div>`
              : `<div><dt>${TR.placedMoved}</dt><dd>${placed}${getLang() === 'ja' ? '／' : ' / '}${moved}</dd></div>`}
            <div><dt>${TR.elapsed}</dt><dd>${fmtTime(currentElapsed())}</dd></div>
          </dl>
          ${unlock}
          ${resultNote()}
        </div>
      </div>
      ${adSlot('result')}
    </div>`;
  const actions: ModalAction[] = [
    { label: TC.toTitle, kind: 'ghost', onClick: () => { renderTitle(); } },
    {
      label: TC.replay, kind: 'primary',
      // online: a new random opponent, or a rematch with the same one (合言葉)
      onClick: () => { if (match.mode === 'online') setTimeout(onlineAgain, 0); else startGame(); },
    },
  ];
  if (nextLevelOf()) actions.push({ label: TC.nextLevel, kind: 'ghost', onClick: () => { startNextLevel(); } });
  const aside = canPlayOn()
    ? `<div class="aside-head">${icon('eye')}<b>${TR.reviewHead}</b>${match.mode === 'online'
        ? `<span class="review-timer" data-review-left>${reviewLeftText()}</span>` : ''}</div>
      <p>${TR.reviewBody(nameOf(other(gs.current)))}</p>
      <button type="button" class="btn ok" data-act="review">${icon('eye')}${TR.review}</button>`
    : undefined;
  const cls = `result-modal${reopen ? ' reopen' : ''}${stagedWin ? ' win-stage1' : ''}`;
  resultModal = openModal({
    content: body,
    className: cls,
    actions,
    aside,
    silentOpen: !reopen,
    // no button that leaves the result is chosen for you, so an Enter pressed on opening starts nothing
    focus: aside && !stagedWin ? '[data-act="review"]' : 'window',
    onClose: () => { resultModal = null; },
  });
  resultModal.aside?.querySelector('[data-act="review"]')?.addEventListener('click', () => { sound.click(); reviewBoard(); });
  fillAds(resultModal.el);
  if (justUnlocked && !stagedWin) {
    sound.secret(0.5);
    justUnlocked = false;
  }
}

function confirmQuit(): void {
  if (gs.status !== 'playing') { renderTitle(); return; }
  // an online game cannot be paused: leaving it means resigning
  if (match.mode === 'online') { confirmResign(); return; }
  const P = t().pause;
  const vs = match.mode === 'cpu' ? P.vsCpu(levelLabel(match.level)) : P.two;
  const clock = clockFaces();
  openModal({
    title: P.title, subtitle: P.tag,
    content: `<div class="pause-sum"><span>${vs}</span><span>${P.ply(gs.ply)}</span><span>${P.turn(nameOf(gs.current))}</span>${
      clock && match.mode === 'cpu' ? `<span>${icon('timer')}${clock[match.human].text}</span>` : ''}</div>
      <p>${P.ask}</p>
      <p class="pause-note">${icon('check')}${P.saved}</p>`,
    actions: [
      { label: t().common.toTitle, kind: 'ghost', onClick: () => { renderTitle(); } },
      { label: P.keep, kind: 'primary', autofocus: true },
    ],
  });
}

/** 設定. `note` is a short message shown in the online card (after deleting the online data). */
function showSettings(note?: string): void {
  const S = t().settings;
  const net = online.available();
  const body = document.createElement('div');
  body.className = `settings${net ? ' has-online' : ''}`;
  const seg = <T extends string>(name: string, opts: [T, string][], cur: T): string =>
    `<div class="seg" role="radiogroup" data-seg="${name}">${opts.map(([v, l]) =>
      `<button type="button" role="radio" data-v="${v}" aria-checked="${v === cur}">${l}</button>`).join('')}</div>`;
  body.innerHTML = `
    <section class="set-card sound">
      <h3>${icon('soundOn')}${S.sound}</h3>
      <label class="row"><span>${S.sfx}</span><input type="checkbox" class="switch" data-k="sound" ${settings.sound ? 'checked' : ''}></label>
      <label class="row"><span>${S.volume}</span><input type="range" min="0" max="100" step="5" data-k="volume" value="${Math.round(settings.volume * 100)}"></label>
    </section>
    <section class="set-card disp">
      <h3>${icon('eye')}${S.display}</h3>
      <div class="row"><span>${S.anim}</span>${seg<AnimSpeed>('animSpeed', [['slow', S.slow], ['normal', S.normal], ['fast', S.fast]], settings.animSpeed)}</div>
      <label class="row"><span>${S.symbols}<small>${S.symbolsSub}</small></span><input type="checkbox" class="switch" data-k="showSymbols" ${settings.showSymbols ? 'checked' : ''}></label>
      <label class="row"><span>${S.hints}<small>${S.hintsSub}</small></span><input type="checkbox" class="switch" data-k="showHints" ${settings.showHints ? 'checked' : ''}></label>
      <label class="row"><span>${S.step1Help}<small>${S.step1HelpSub}</small></span><input type="checkbox" class="switch" data-k="showStep1Help" ${settings.showStep1Help ? 'checked' : ''}></label>
      <label class="row"><span>${S.step2Help}<small>${S.step2HelpSub}</small></span><input type="checkbox" class="switch" data-k="showStep2Help" ${settings.showStep2Help ? 'checked' : ''}></label>
      <label class="row"><span>${S.autoScroll}<small>${S.autoScrollSub}</small></span><input type="checkbox" class="switch" data-k="autoScroll" ${settings.autoScroll ? 'checked' : ''}></label>
      <label class="row"><span>${S.explode}<small>${S.explodeSub}</small></span><input type="checkbox" class="switch" data-k="explode" ${settings.explode ? 'checked' : ''}></label>
    </section>
    <section class="set-card rules">
      <h3>${icon('cube')}${S.rules} <small>${S.rulesSub}</small></h3>
      <div class="row"><span>${S.first}<small>${S.firstSub}</small></span>${seg<FirstPlayer>('firstPlayer', [['O', S.blue], ['X', S.red], ['random', t().common.random]], settings.firstPlayer)}</div>
      <label class="row"><span>${S.limit}<small>${S.limitSub}</small></span>
        <select data-k="turnLimit">${TURN_LIMITS.map(v => `<option value="${v ?? ''}" ${v === settings.turnLimit ? 'selected' : ''}>${v ? S.limitN(v) : t().common.none}</option>`).join('')}</select>
      </label>
    </section>
    ${net ? onlineSettingsHTML() : ''}`;

  body.querySelectorAll<HTMLInputElement>('input.switch').forEach(inp => {
    inp.addEventListener('change', () => {
      const k = inp.dataset['k'] as 'sound' | 'showSymbols' | 'showHints' | 'showStep1Help' | 'showStep2Help' | 'autoScroll' | 'explode';
      if (k === 'sound' && !inp.checked) {
        settings = { ...settings, sound: false };
        saveSettings(settings);
        sound.playOffThenMute();
        if (ui) syncTopButtons();
      } else {
        // turned on again, a help window also comes back in the game that had hidden it
        if (k === 'showStep1Help' && inp.checked) step1HelpHiddenMatch = false;
        if (k === 'showStep2Help' && inp.checked) step2HelpHiddenMatch = false;
        setSetting(k, inp.checked);
        sound.unlock();
        sound.toggle(inp.checked);
      }
    });
  });
  const vol = body.querySelector<HTMLInputElement>('input[data-k="volume"]');
  vol?.addEventListener('input', () => setSetting('volume', Number(vol.value) / 100));
  vol?.addEventListener('change', () => { sound.unlock(); sound.place('O'); });
  body.querySelectorAll<HTMLElement>('.seg').forEach(g => {
    g.querySelectorAll<HTMLButtonElement>('button').forEach(b => {
      b.addEventListener('click', () => {
        g.querySelectorAll('button').forEach(x => x.setAttribute('aria-checked', String(x === b)));
        const v = b.dataset['v'];
        if (g.dataset['seg'] === 'animSpeed') { setSetting('animSpeed', v as AnimSpeed); sound.click(); }
        else { setSetting('firstPlayer', v as FirstPlayer); sound.click(); }
      });
    });
  });
  const sel = body.querySelector<HTMLSelectElement>('select[data-k="turnLimit"]');
  sel?.addEventListener('change', () => { setSetting('turnLimit', sel.value ? Number(sel.value) : null); sound.click(); });

  const m = openModal({ title: S.title, subtitle: S.tag, content: body, className: 'settings-modal' });
  const card = body.querySelector<HTMLElement>('.set-card.online');
  if (card) {
    wireDocLinks(card);
    card.querySelector('[data-act="delete-online"]')?.addEventListener('click', () => {
      m.close(true);
      setTimeout(confirmDeleteOnline, 0);
    });
    if (note) card.insertAdjacentHTML('beforeend', `<p class="set-note" role="status">${icon('check')}${note}</p>`);
  }
}

// ═══════════════════════════════ Entry ═════════════════════════════════════

export function initApp(el: HTMLElement): void {
  root = el;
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

