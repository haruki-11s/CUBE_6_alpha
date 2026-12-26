// The play screen: built once per game, and drawn again whenever something changes.
import { Scene3D, type CameraBasis, type LayerPick, type ViewPreset } from '../scene3d';
import { Schematic, type SchematicState } from '../schematic';
import { Controls, type Outcome } from '../controls';
import { resolveAfterCubeMove, movesEqual, completedLines, inCheck, breakingMoves } from '../../core/game';
import type { Line } from '../../core/lines';
import type { CubeMove, GameState, Mark, Player } from '../../core/types';
import { sound } from '../sound';
import { describeCubeMove, renderCubePad } from '../cubePad';
import { settings } from '../settings';
import { icon } from '../icons';
import { t } from '../i18n';
import { adSlot, adsOn, fillAds } from '../ads';
import { thinkDots } from '../parts';
import { PLAYER_COLORS, other } from '../theme';
import { levelLabel } from '../cpuProfile';
import { clockFaces, clockOff, gameClock, resetClocks, tcPause } from './clock';
import { tcTick } from './flow';
import { closeHelp, renderStep1Help } from './help';
import { syncMobileTabs, wireLayout } from './layout';
import { endCpu, maybeStartCpu, readyCpu } from './opponent';
import { closeResult, showResult } from './result';
import { reviewLeftText, stopWaiting } from './room';
import { persist } from './saved';
import {
  busy, canDirectOperate, canPlaceNow, canPlayOn, checkEntries, cpuActing, gs, hintsOn, hoverLayer, hoverMove,
  isOppTurn, isPickable, lastMoved, locked, log, markBusy, match, nameOf, nextLevelOf, oppActing, padMode,
  padOpenAxis, padSelectedSlice, peekLast, phase, resetChoice, resultText, reviewing, reviewUntil, selectedFrom,
  selectedMove, setHoverLayer, setHoverMove, setPadMode, setPadOpenAxis, setPadSelectedSlice, setPeekLast,
  setSelectedMove, step1Label, targetsNow, turnName, winEntries,
} from './session';
import { onCellClick, onControlEvent } from './turn';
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
/** The turn (its gs.ply) in which 「確定」 was scrolled into view, at most once a turn. */
let confirmShownPly = -1;
let tcTicker = 0;

export function renderGame(holdForIntro = false): boolean {
  teardownTitle();
  teardownGame();
  markBusy(holdForIntro);
  resetChoice();
  padCamUpdater = null;
  confirmShownPly = -1;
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
export function refresh(): void {
  if (!ui) return;
  const { scene, controls, el } = ui;
  // the panel is rebuilt below, so elements under the pointer won't fire "leave"
  setHoverMove(null);
  setPeekLast(false);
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
    setHoverLayer(null);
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
          setPadMode(m);
          setHoverMove(null);
          setHoverLayer(null);
          refresh();
        },
        onOpenAxis: ax => {
          sound.click();
          setPadOpenAxis(ax);
          setPadSelectedSlice(selectedMove?.kind === 'rotate' && selectedMove.axis === ax
            ? { axis: ax, layer: selectedMove.layer }
            : null);
          setHoverLayer(null);
          refresh();
        },
        onSelectSlice: lp => {
          sound.click();
          setPadSelectedSlice(lp);
          if (lp) setPadOpenAxis(lp.axis);
          refresh();
        },
        onHoverMove: m => { setHoverMove(m); updatePreview(); },
        onSelectMove: m => {
          if (!selectedMove || !movesEqual(selectedMove, m)) sound.preview();
          setSelectedMove(m);
          setHoverMove(null);
          setPadOpenAxis(m.axis);
          if (m.kind === 'rotate') {
            setPadSelectedSlice({ axis: m.axis, layer: m.layer });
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
export function updatePreview(): void {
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
    const thinking = oppActing() && s1 ? thinkDots : '';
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

export function setBusy(b: boolean): void {
  markBusy(b);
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
