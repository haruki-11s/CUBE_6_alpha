// The play screen: built once per game, and drawn again whenever something changes.
import { Scene3D, type CameraBasis, type LayerPick, type ViewPreset } from '../scene3d';
import { Schematic } from '../schematic';
import { Controls } from '../controls';
import type { CubeMove, Mark, Player } from '../../core/types';
import { sound } from '../sound';
import { describeCubeMove, renderCubePad } from '../cubePad';
import { settings } from '../settings';
import { icon } from '../icons';
import { isModalOpen } from '../modal';
import { t } from '../i18n';
import { adSlot, adsOn, fillAds } from '../ads';
import { canGoFull, wireFull } from '../fullscreen';
import { thinkDots } from '../parts';
import { PLAYER_COLORS } from '../theme';
import { clockFaces, clockOff, gameClock, resetClocks, tcPause } from './clock';
import { refresh, tcTick } from './flow';
import { closeHelp, renderStep1Help } from './help';
import { isPhone, mapStays, showConfirm, syncDock, syncLayout, watchTopBar, wireLayout } from './layout';
import { endCpu, readyCpu } from './opponent';
import { closeResult, showResult } from './result';
import { stopWaiting } from './room';
import { persist } from './saved';
import {
  busy, canDirectOperate, cpuActing, gs, hoverLayer, isPickable, locked, markBusy, match, oppActing, padMode, padOpenAxis,
  padSelectedSlice, resetChoice, selectedMove, setHoverLayer, setHoverMove, setPeekLast, winEntries,
} from './session';
import { chooseAxis, chooseMove, choosePadMode, chooseSlice, onCellClick, onControlEvent } from './turn';
import { boardView, cancelTip, ghostAt, mapView, panelView, previewView, sideView, statusView } from './view';
import { applySettings, toggleExplode, toggleSound, toggleSymbols } from '../prefs';
import { root } from '../root';
import { renderTitle, teardownTitle } from '../titleScreen';
import { confirmQuit, showRules, showSettings } from '../windows';

export interface GameUI {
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

export let ui: GameUI | null = null;
let padCamUpdater: ((basis: CameraBasis) => void) | null = null;
/** A layer is being dragged on the cube pad: Esc and Enter wait until it is let go. */
export let layerDragging = false;
let tcTicker = 0;

export function renderGame(holdForIntro = false): boolean {
  teardownTitle();
  teardownGame();
  markBusy(holdForIntro);
  resetChoice();
  padCamUpdater = null;
  readyCpu();
  resetClocks();

  const G = t().game;
  const net = match.mode === 'online';
  // the ad banner above the top bar shows on PCs only (styles/ads.css)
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
          ${canGoFull() ? '<button type="button" class="icon-btn" data-act="full"></button>' : ''}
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
        <button type="button" class="view-btn" data-act="view" aria-expanded="false" aria-controls="stage-tools"><span>${G.viewAria}</span></button>
        <div class="stage-tools" id="stage-tools" role="toolbar" aria-label="${G.viewAria}">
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
      <div class="dock-bg" aria-hidden="true"></div>
      <div class="dock-note" id="dock-note" role="status"></div>
      <aside class="side controls-panel" id="controls" aria-label="${G.controlsAria}"></aside>
      <div class="step1-help-layer" id="step1-help" hidden></div>
      ${net ? '<div class="net-cover" id="net-cover" hidden></div>' : ''}
      <div class="sr-only" id="live" aria-live="polite"></div>
    </div>`;

  const el = root.querySelector('.game') as HTMLElement;
  const stage = el.querySelector('#stage') as HTMLElement;
  let scene: Scene3D;
  try {
    scene = new Scene3D(stage, { covered: isModalOpen });
  } catch (e) {
    console.error(e);
    stage.innerHTML = `<div class="no-webgl-msg">${G.noWebgl}<br><button type="button" class="btn primary">${icon('home')}${t().common.toTitle}</button></div>`;
    stage.querySelector('button')?.addEventListener('click', () => renderTitle());
    return false;
  }
  if (ads) fillAds(el);
  const schematic = new Schematic(el.querySelector('#schematic') as HTMLElement);
  const controls = new Controls(el.querySelector('#controls') as HTMLElement);
  ui = {
    el, scene, schematic, controls, topRO: watchTopBar(el, stage, scene),
    hud: el.querySelector('#hud') as HTMLElement,
    banner: el.querySelector('#banner') as HTMLElement,
    startSplash: el.querySelector('#start-splash') as HTMLElement,
    toasts: el.querySelector('#toasts') as HTMLElement,
    step1Bar: el.querySelector('#stage-step1-bar') as HTMLElement,
    step1Help: el.querySelector('#step1-help') as HTMLElement,
    live: el.querySelector('#live') as HTMLElement,
  };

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
  wireLayout(el);
  wireFull(el);

  applySettings();
  refresh();
  if (gameClock()) tcTicker = window.setInterval(tcTick, 100);
  return true;
}

export function teardownGame(): void {
  endCpu();
  window.clearInterval(tcTicker);
  tcTicker = 0;
  stopWaiting();
  closeHelp();
  if (!ui) return;
  clockOff();
  tcPause();
  persist();
  closeResult();
  ui.topRO.disconnect();
  ui.scene.dispose();
  ui = null;
}

export function syncTopButtons(): void {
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

// ── Drawing it ──────────────────────────────────────────────────────────────
/** Everything that follows from the state of the game (see refresh in flow.ts). */
export function draw(): void {
  if (!ui) return;
  const { scene, controls, el } = ui;
  // the panel is rebuilt below, so elements under the pointer won't fire "leave"
  setHoverMove(null);
  setPeekLast(false);
  if (layerDragging) { // (and a drag still going on, when time runs out for example, won't end by itself)
    layerDragging = false;
    scene.setDragPreview(null, 0);
  }
  const canDirect = canDirectOperate();
  if (!canDirect) setHoverLayer(null);
  const v = boardView();
  el.dataset['turn'] = v.turn;
  el.classList.toggle('over', v.over);
  el.classList.toggle('reviewing', v.reviewing);
  el.classList.toggle('cpu-turn', v.oppTurn);
  scene.setTurn(v.turn);
  scene.setBoard(v.board);
  scene.setLastMoved(v.lastMoved);
  scene.setSelected(v.lifted);
  scene.setTargets(v.targets, v.turn);
  pointAt(null);
  if (!v.over) scene.clearWin();
  scene.setCheck(v.check);
  padCamUpdater = null;
  controls.render({ ...panelView(), customOpBody: !cpuActing && canDirect ? drawPad : undefined });
  controls.setBusy(locked());
  syncLayout();
  updatePreview();
  updateHud();
  renderStep1Help();
}

/** The cube pad, in the panel. */
function drawPad(host: HTMLElement): void {
  if (!ui) return;
  const { scene } = ui;
  const pad = renderCubePad(host, {
    gs,
    scene,
    selected: selectedMove,
    busy: locked(),
    basis: scene.getCameraBasis(),
    mode: padMode,
    openAxis: padOpenAxis,
    selectedSlice: padSelectedSlice,
    compact: isPhone(),
    onMode: choosePadMode,
    onOpenAxis: chooseAxis,
    onSelectSlice: chooseSlice,
    onHoverMove: m => { setHoverMove(m); updatePreview(); },
    onSelectMove: m => { chooseMove(m); showConfirm(); },
    onHoverLayer: lp => onLayerHover(lp),
    onLayerDrag: on => { layerDragging = on; },
  });
  padCamUpdater = pad.updateCamera ?? null;
}

/** The cube move pointed at, chosen or peeked at: on the board, on the map and in words, without rebuilding the panel. */
export function updatePreview(): void {
  if (!ui) return;
  const { scene, schematic, controls } = ui;
  const v = previewView();
  const candidate = v.candidate ? v.move : null;
  scene.setCubeMovePreview(v.move, { lines: v.lines, ghosts: v.candidate, muted: !v.candidate });
  if (!mapStays()) schematic.update(mapView(v));
  controls.setSelected(selectedMove);
  controls.setCancelTip(cancelTip());
  controls.setPreviewInfo(candidate, v.outcome, candidate ? describeCubeMove(candidate) : undefined);
  syncLayerFocus();
  if (!busy) syncDock();
}

function onLayerHover(lp: LayerPick | null): void {
  if (!ui) return;
  setHoverLayer(canDirectOperate() ? lp : null);
  ui.scene.setLayerFocus(hoverLayer ?? (padMode === 'rotate' ? padSelectedSlice : null));
}

function syncLayerFocus(): void {
  if (!ui) return;
  const active = canDirectOperate();
  ui.scene.setLayerFocus(active ? (hoverLayer ?? (padMode === 'rotate' ? padSelectedSlice : null)) : null);
}

/**
 * Top bar: 〇 on the left and × on the right (name, hand, clock), the turn status in between.
 * Only 王手 is highlighted; otherwise it simply reads YOUR TURN / CPU TURN / PLAYER n TURN.
 */
function updateHud(): void {
  if (!ui) return;
  const H = t().hud;
  for (const p of ['O', 'X'] as const) {
    const el = ui.hud.querySelector<HTMLElement>(`[data-side="${p}"]`);
    if (!el) continue;
    const s = sideView(p);
    const dots = Array.from({ length: 6 }, (_, i) => `<i class="${i < s.hand ? 'in' : ''}"></i>`).join('');
    const lv = s.level ? `<small>${s.level}</small>` : '';
    el.className = `hud-side ${p.toLowerCase()}${s.turn ? ' cur' : ''}`;
    el.innerHTML = `<span class="hud-chip">${PLAYER_COLORS[p].glyph}</span>
      <span class="hud-info"><span class="hud-name">${s.name}${lv}</span>
        <span class="hud-hand" title="${H.handTip(s.hand)}"><span class="dots">${dots}</span><span class="hud-hand-n">${s.hand > 0 ? H.hand(s.hand) : H.movePhase}</span><span class="hud-hand-s">${H.handShort(s.hand)}</span></span></span>
      ${s.clock ? `<span class="hud-clock" data-clock="${p}" title="${H.clockTip}">${icon('timer')}<b></b></span>` : ''}`;
  }
  const st = ui.hud.querySelector<HTMLElement>('.hud-status');
  if (st) {
    const s = statusView();
    const main = s.text + (s.thinking ? thinkDots : '') + (s.mark ? `<span class="hud-badge">${H.checkBadge}</span>` : '');
    const who = s.who ? `<span class="hud-who">${s.who}</span>` : '';
    const steps = s.steps
      ? `<span class="st ${s.steps.now === 1 ? 'on' : 'done'}">①${s.steps.first}</span><span class="st ${s.steps.now === 1 ? '' : 'on'}">②${s.steps.second}</span>` : '';
    const ply = s.ply ? `<span class="hud-ply">${s.ply}</span>` : '';
    st.className = `hud-status ${s.kind}`;
    st.innerHTML = `<span class="hud-main">${main}</span><span class="hud-sub">${s.note ? `<span>${s.note}</span>` : who + steps + ply}</span>`;
  }
  renderClocks();
}

/** Live clock update in the top bar, without rebuilding it. */
export function renderClocks(): void {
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

function onCellHover(i: number | null): void {
  if (oppActing()) return; // the other side's turn (its own hover marker may be showing)
  pointAt(i, i === null ? null : ghostAt(i));
}

export function setBusy(b: boolean): void {
  markBusy(b);
  if (!ui) return;
  ui.el.classList.toggle('busy', b);
  ui.controls.setBusy(locked());
  if (b) {
    ui.scene.setTargets([], gs.current);
    pointAt(null);
  }
  renderStep1Help();
}

// ── What the course of a game asks for ─────────────────────────────────────
/** Points at a cell, on the board and on the map (`ghost`: whose piece would go there); null: at none. */
export function pointAt(i: number | null, ghost: Player | null = null): void {
  ui?.scene.setHover(i, ghost);
  ui?.schematic.setHover(i);
}

/** That cell can't be chosen. */
export function flashCell(i: number): void {
  ui?.scene.flashInvalid(i);
}

/** Shows the piece on that cell as picked up. */
export function showLifted(i: number): void {
  ui?.scene.setSelected(i);
}

/** Step ①, played on the board; done when the piece has landed. */
export async function showPlace(i: number, mark: Player): Promise<void> {
  await ui?.scene.animatePlace(i, mark).catch(() => undefined);
}
export async function showMove(from: number, to: number, mark: Player): Promise<void> {
  ui?.scene.setSelected(null);
  await ui?.scene.animateMove(from, to, mark).catch(() => undefined);
}

/** The pieces are about to move: the lines of 王手 go. */
export function clearCheck(): void {
  ui?.scene.setLabelsVisible(false);
  ui?.scene.setCheck([]);
}

/** The cube move, played on the board; `after`: the board it leads to. */
export async function showCubeMove(move: CubeMove, after: Mark[]): Promise<void> {
  if (!ui) return;
  const { scene } = ui;
  await (move.kind === 'rotate' ? scene.animateRotate(move, after) : scene.animateSlide(move, after)).catch(() => undefined);
}

/** The winning line(s) of a finished game. */
export function showWinLines(): void {
  ui?.scene.showWin(winEntries(gs));
}
export function clearWinLines(): void {
  ui?.scene.clearWin();
}
