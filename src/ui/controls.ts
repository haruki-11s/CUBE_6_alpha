import type { Axis, CubeMove, GameState, Layer, Player } from '../core/types';
import { moveKey, movesEqual } from '../core/cube';
import { describeMove, shortMove, describeStep1, layerHint } from '../core/notation';
import type { LogEntry } from '../core/save';
import { PLAYER_COLORS } from './theme';
import { icon } from './icons';
import { getLang, t } from './i18n';

/** What a previewed cube move would do, from the mover's side. */
export type Outcome = 'mate' | 'check' | 'escape' | 'notBroken' | 'self' | 'limit';

/** One player's clock as shown: running / low / on 秒読み / waiting; `sec`: main time used up, so it shows 秒読み. */
export interface ClockFace { text: string; state: 'idle' | 'run' | 'low' | 'byo'; sec?: boolean }

export type ControlEvent =
  | { type: 'hoverMove'; move: CubeMove | null }
  | { type: 'selectMove'; move: CubeMove }
  | { type: 'confirm' }
  /** 取消: take back this turn's step ① (placement or move) and do it again. */
  | { type: 'cancel' }
  | { type: 'peekLast'; on: boolean }
  | { type: 'axisSwitch'; axis: Axis }
  | { type: 'toggleLog'; open: boolean }
  | { type: 'deselectPiece' }
  | { type: 'showResult' }
  /** 「盤面を確認する」 after 詰み. */
  | { type: 'review' }
  /** 「誤審の訂正」: play on from the 詰み position. */
  | { type: 'playOn' }
  | { type: 'nextLevel' }
  | { type: 'replay' }
  | { type: 'title' };

export interface ControlsView {
  state: GameState;
  phase: 'step1' | 'step1-move-from' | 'step2';
  selectedFrom: number | null;
  canPlace: boolean;
  /** "配置" or "移動" ("Place" / "Move") — what step ① of this turn is / was. */
  step1Label: string;
  log: LogEntry[];
  resultText?: string;
  /** Lost to 詰み: the final board can be reviewed (「盤面を確認する」). */
  canReview?: boolean;
  /** The board is being reviewed: cube moves are previewed only, with 「誤審の訂正」. */
  reviewing?: boolean;
  /** CPU games: there is a stronger level to go on to. */
  nextLevel?: boolean;
  /** Display names ("PLAYER 1" / "あなた" or "You" / "CPU" / an online opponent's name). */
  names: Readonly<Record<Player, string>>;
  /**
   * The other side in CPU and online games: its side, its label (the CPU's strength or the
   * opponent's name) and whether it is acting now.
   */
  cpu: { side: Player; label: string; acting: boolean; online?: boolean } | null;
  /** Online, after 詰み: the time left to check the board (kept up to date in place). */
  reviewLeft?: string | null;
  /** The player to move is in check (王手): who checks, and (hints on) how many cube moves break it. */
  check: { by: Player; escapes: number | null } | null;
  /** Optional custom Step ② control renderer (used by the Cube Operation UI). */
  customOpBody?: (host: HTMLElement) => void;
}

const AXES: readonly Axis[] = ['X', 'Y', 'Z'];
/** Style of each outcome line (the text is in the dictionaries). */
const OUTCOME_CLASS: Readonly<Record<Outcome, string>> = {
  mate: 'win', check: 'check', escape: 'escape', notBroken: 'self', self: 'self', limit: 'draw',
};

function div(cls: string, text?: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  if (text !== undefined) d.textContent = text;
  return d;
}

/**
 * Right-hand panel. `render()` rebuilds it on phase changes only; selection,
 * hover preview and busy state are applied in place (no DOM rebuild), so
 * pointer events can never race with a re-render.
 * (Whose turn it is, the hands and the clocks are in the top bar.)
 */
export class Controls {
  onEvent?: (e: ControlEvent) => void;

  private readonly moveBtns = new Map<string, { btn: HTMLButtonElement; move: CubeMove }>();
  private opWrap: HTMLElement | null = null;
  private axisTabBtns: Partial<Record<Axis, HTMLButtonElement>> = {};
  private mobAxis: Axis = 'X';
  private selLabel: HTMLElement | null = null;
  private outcomeEl: HTMLElement | null = null;
  private confirmBtn: HTMLButtonElement | null = null;
  private cancelBtn: HTMLButtonElement | null = null;
  private selected: CubeMove | null = null;
  private busy = false;
  private logOpen = false;
  private cpuActing = false;
  private cpuSide: Player | null = null;
  /** The other side is a person playing online (not the CPU). */
  private remote = false;

  constructor(private readonly container: HTMLElement) {}

  private emit(e: ControlEvent): void { this.onEvent?.(e); }

  render(v: ControlsView): void {
    const s = v.state;
    this.container.innerHTML = '';
    this.moveBtns.clear();
    this.selLabel = this.outcomeEl = null;
    this.confirmBtn = this.cancelBtn = null;
    this.cpuActing = !!v.cpu?.acting && s.status === 'playing';
    this.cpuSide = v.cpu?.side ?? null;
    this.remote = !!v.cpu?.online;
    this.container.classList.toggle('cpu-acting', this.cpuActing);

    if (s.status !== 'playing') {
      this.container.appendChild(v.reviewing ? this.reviewCard(v) : this.resultCard(v));
    } else if (v.phase === 'step2') {
      this.container.appendChild(this.opCard(v));
      this.container.appendChild(this.cpuActing ? this.cpuMoveCard() : this.confirmCard());
    }
    this.container.appendChild(this.footCard(v));
    this.applyBusy();
  }

  // ── Cards ────────────────────────────────────────────────────────────────
  private cpuMoveCard(): HTMLElement {
    const el = document.createElement('section');
    el.className = 'card confirm-card cpu-move';
    el.innerHTML = `
      <div class="sel-label empty">${this.remote ? t().online.oppChoosing : t().controls.cpuChoosing}<span class="think-dots"><i></i><i></i><i></i></span></div>
      <div class="outcome" hidden></div>`;
    this.selLabel = el.querySelector<HTMLElement>('.sel-label');
    this.outcomeEl = el.querySelector<HTMLElement>('.outcome');
    return el;
  }

  private opCard(v: ControlsView): HTMLElement {
    const el = document.createElement('section');
    el.className = 'card op-card';
    const C = t().controls;
    el.innerHTML = `<div class="card-title"><span class="step-no">2</span>${C.cubeTitle}</div>`;
    if (v.customOpBody) {
      const box = div('op-custom-host');
      v.customOpBody(box);
      el.appendChild(box);
    } else {
      el.appendChild(this.opGrid());
    }
    if (v.check) {
      const n = v.check.escapes;
      el.querySelector('.card-title')?.insertAdjacentHTML('afterend', `<div class="check-note" role="alert"><b>${C.check}</b>${C.checkStep2(v.names[v.check.by])}${n !== null ? `<span class="check-n">${C.escapes(n)}</span>` : ''}</div>`);
    }
    return el;
  }

  /** The 24 cube moves: 3 axes × (3 layers × 2 directions + 2 slides), with mobile axis tabs and legend. */
  private opGrid(): HTMLElement {
    const C = t().controls;
    const lang = getLang();
    const wrap = div('op-wrap');
    wrap.dataset['mobAxis'] = this.mobAxis;
    this.opWrap = wrap;

    const axTabs = div('mob-axis-tabs');
    axTabs.setAttribute('role', 'tablist');
    axTabs.setAttribute('aria-label', C.gridAria);
    this.axisTabBtns = {};
    for (const a of AXES) {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.setAttribute('role', 'tab');
      tb.className = `mob-axis-btn ax-${a.toLowerCase()}`;
      tb.dataset['ax'] = a;
      tb.setAttribute('aria-selected', String(this.mobAxis === a));
      tb.innerHTML = `<span>${C.axis(a)}</span><i class="ax-dot" aria-hidden="true"></i>`;
      tb.addEventListener('click', () => {
        if (this.mobAxis === a) return;
        this.mobAxis = a;
        this.syncMobAxis();
        this.emit({ type: 'axisSwitch', axis: a });
      });
      this.axisTabBtns[a] = tb;
      axTabs.appendChild(tb);
    }
    wrap.appendChild(axTabs);

    const axesBox = div('op-axes');
    axesBox.setAttribute('role', 'group');
    axesBox.setAttribute('aria-label', C.gridAria);

    for (const a of AXES) {
      const vertical = a === 'Y';
      const sec = div(`op-axis ${vertical ? 'op-axis-v' : 'op-axis-h'} ax-${a.toLowerCase()}`);
      sec.dataset['ax'] = a;

      const bar = div('op-ax-bar');
      bar.appendChild(div('op-ax-title', C.axis(a)));

      if (!vertical) {
        // X & Z: Horizontal layers 1 -> 2 -> 3 (left-to-right), slide − / ＋ inline in bar
        const slideWrap = div('op-ax-slide');
        slideWrap.title = C.slideTip(a);
        slideWrap.appendChild(div('op-ax-k', C.slideRow));
        const slideCell = div('op-cell op-slide-cell');
        slideCell.append(
          this.moveBtn({ kind: 'slide', axis: a, dir: 'forward' }),
          this.moveBtn({ kind: 'slide', axis: a, dir: 'backward' }),
        );
        slideWrap.appendChild(slideCell);
        bar.appendChild(slideWrap);
        sec.appendChild(bar);

        const layers = div('op-h-layers');
        for (const layer of [0, 1, 2] as const) {
          const disp = layer + 1;
          const col = div('op-h-col');
          col.title = C.cellTip(a, disp, layerHint(a, layer, lang));
          const lbl = document.createElement('span');
          lbl.className = 'op-lv-lbl';
          lbl.textContent = C.layer(disp);
          const cell = div('op-cell');
          cell.append(this.moveBtn(rot(a, layer, 'CCW')), this.moveBtn(rot(a, layer, 'CW')));
          col.append(lbl, cell);
          layers.appendChild(col);
        }
        sec.appendChild(layers);
      } else {
        // Y: Vertical layers 3 -> 2 -> 1 (top-to-bottom), vertical slide ＋ (up) / − (down) beside them
        sec.appendChild(bar);
        const body = div('op-v-body');
        const layers = div('op-v-layers');
        for (const layer of [2, 1, 0] as const) {
          const disp = layer + 1;
          const row = div('op-v-row');
          row.title = C.cellTip(a, disp, layerHint(a, layer, lang));
          const lbl = document.createElement('span');
          lbl.className = 'op-lv-lbl';
          lbl.textContent = C.layer(disp);
          const cell = div('op-cell');
          cell.append(this.moveBtn(rot(a, layer, 'CCW')), this.moveBtn(rot(a, layer, 'CW')));
          row.append(lbl, cell);
          layers.appendChild(row);
        }
        const slideCol = div('op-v-slide');
        slideCol.title = C.slideTip(a);
        slideCol.appendChild(div('op-ax-k', C.slideRow));
        const slideCell = div('op-cell op-slide-v');
        slideCell.append(
          this.moveBtn({ kind: 'slide', axis: a, dir: 'backward' }), // ＋ shifts upward (1 -> 2 -> 3)
          this.moveBtn({ kind: 'slide', axis: a, dir: 'forward' }),  // − shifts downward (3 -> 2 -> 1)
        );
        slideCol.appendChild(slideCell);
        body.append(layers, slideCol);
        sec.appendChild(body);
      }
      axesBox.appendChild(sec);
    }
    wrap.appendChild(axesBox);
    wrap.insertAdjacentHTML('beforeend', `<div class="op-legend">
      <span>${icon('rotCCW')}${icon('rotCW')}${C.legendRotate}</span><span><b>−</b><b>＋</b>${C.legendSlide}</span></div>`);
    this.syncMobAxis();
    return wrap;
  }

  private syncMobAxis(): void {
    if (this.opWrap) this.opWrap.dataset['mobAxis'] = this.mobAxis;
    for (const a of AXES) {
      const tb = this.axisTabBtns[a];
      if (!tb) continue;
      tb.setAttribute('aria-selected', String(this.mobAxis === a));
      tb.classList.toggle('has-sel', this.selected?.axis === a);
    }
  }

  private moveBtn(m: CubeMove): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'op-btn';
    b.innerHTML = m.kind === 'rotate'
      ? icon(m.dir === 'CCW' ? 'rotCCW' : 'rotCW')
      : `<span class="op-sl">${m.dir === 'forward' ? '−' : '＋'}</span>`;
    const desc = describeMove(m, getLang());
    b.title = desc;
    b.setAttribute('aria-label', desc);
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('pointerenter', e => { if (!this.busy && e.pointerType !== 'touch') this.emit({ type: 'hoverMove', move: m }); });
    b.addEventListener('pointerleave', () => this.emit({ type: 'hoverMove', move: null }));
    b.addEventListener('focus', () => { if (!this.busy) this.emit({ type: 'hoverMove', move: m }); });
    b.addEventListener('blur', () => this.emit({ type: 'hoverMove', move: null }));
    b.addEventListener('click', () => { if (!this.busy) this.emit({ type: 'selectMove', move: m }); });
    this.moveBtns.set(moveKey(m), { btn: b, move: m });
    return b;
  }

  private confirmCard(): HTMLElement {
    const C = t().controls;
    const el = document.createElement('section');
    el.className = 'card confirm-card';
    el.innerHTML = `
      <div class="sel-label empty">${C.pickMove}</div>
      <div class="outcome" hidden></div>
      <div class="confirm-row">
        <button type="button" class="btn ok big" data-act="confirm">${icon('check')}${C.confirm}<kbd>Enter</kbd></button>
        <button type="button" class="btn ghost" data-act="cancel" title="${C.undoTip}">${icon('undo')}${C.undo}<kbd>Esc</kbd></button>
      </div>`;
    this.selLabel = el.querySelector<HTMLElement>('.sel-label');
    this.outcomeEl = el.querySelector<HTMLElement>('.outcome');
    this.confirmBtn = el.querySelector<HTMLButtonElement>('[data-act="confirm"]');
    this.cancelBtn = el.querySelector<HTMLButtonElement>('[data-act="cancel"]');
    this.confirmBtn?.addEventListener('click', () => { if (!this.busy && this.selected) this.emit({ type: 'confirm' }); });
    this.cancelBtn?.addEventListener('click', () => { if (!this.busy) this.emit({ type: 'cancel' }); });
    return el;
  }

  private resultCard(v: ControlsView): HTMLElement {
    const C = t().controls, common = t().common;
    const el = document.createElement('section');
    el.className = 'card result-card';
    el.innerHTML = `<p class="result-lead">${v.resultText ?? C.gameOver}</p>
      <div class="col-btns">
        <button type="button" class="btn primary" data-act="result">${icon('trophy')}${C.showResult}</button>
        ${v.canReview ? `<button type="button" class="btn ok" data-act="review">${icon('eye')}${C.review}</button>` : ''}
        <button type="button" class="btn" data-act="replay">${icon('refresh')}${common.replay}</button>
        ${v.nextLevel ? `<button type="button" class="btn" data-act="next">${icon('next')}${common.nextLevel}</button>` : ''}
        <button type="button" class="btn ghost" data-act="title">${icon('home')}${common.toTitle}</button>
      </div>`;
    el.querySelector('[data-act="result"]')?.addEventListener('click', () => this.emit({ type: 'showResult' }));
    el.querySelector('[data-act="review"]')?.addEventListener('click', () => this.emit({ type: 'review' }));
    el.querySelector('[data-act="replay"]')?.addEventListener('click', () => this.emit({ type: 'replay' }));
    el.querySelector('[data-act="next"]')?.addEventListener('click', () => this.emit({ type: 'nextLevel' }));
    el.querySelector('[data-act="title"]')?.addEventListener('click', () => this.emit({ type: 'title' }));
    return el;
  }

  /** 「盤面を確認する」: preview any cube move on the final board; 「誤審の訂正」 plays on. */
  private reviewCard(v: ControlsView): HTMLElement {
    const C = t().controls;
    const el = document.createElement('section');
    el.className = 'card review-card';
    el.innerHTML = `<div class="card-title">${icon('eye')}${C.reviewing}${
      v.reviewLeft ? `<span class="review-timer" data-review-left>${v.reviewLeft}</span>` : ''}</div>
      <p class="lead">${C.reviewLead}</p>`;
    if (v.customOpBody) {
      const box = div('op-custom-host');
      v.customOpBody(box);
      el.appendChild(box);
    } else {
      el.appendChild(this.opGrid());
    }
    el.insertAdjacentHTML('beforeend', `
      <div class="sel-label empty">${C.pickMove}</div>
      <div class="outcome" hidden></div>
      <div class="misjudge">
        <button type="button" class="btn ok" data-act="play-on">${icon('flag')}${C.playOn}</button>
        <p>${C.playOnNote}</p>
      </div>
      <button type="button" class="btn ghost" data-act="result">${icon('trophy')}${C.backToResult}</button>`);
    this.selLabel = el.querySelector<HTMLElement>('.sel-label');
    this.outcomeEl = el.querySelector<HTMLElement>('.outcome');
    el.querySelector('[data-act="play-on"]')?.addEventListener('click', () => this.emit({ type: 'playOn' }));
    el.querySelector('[data-act="result"]')?.addEventListener('click', () => this.emit({ type: 'showResult' }));
    return el;
  }

  private footCard(v: ControlsView): HTMLElement {
    const C = t().controls;
    const s = v.state;
    const el = document.createElement('section');
    el.className = 'card foot-card';
    const items = v.log.length
      ? v.log.map(e => this.logItem(e)).join('')
      : `<li class="empty">${C.logEmpty}</li>`;
    const lm = s.status === 'playing' && v.phase !== 'step2' ? s.lastCubeMove : null;
    const lastHtml = lm
      ? `<button type="button" class="last-pill" title="${C.lastMove}: ${describeMove(lm, getLang())} (${C.lastMoveTip})" aria-label="${C.lastMove}: ${describeMove(lm, getLang())}">`
        + `<span class="lp-k">${icon('eye')}${C.lastMoveShort}</span><span class="chip ax-${lm.axis.toLowerCase()}">${shortMove(lm)}</span></button>`
      : '';
    el.innerHTML = `
      <div class="log${this.logOpen ? ' is-open' : ''}">
        <div class="log-head">
          <button type="button" class="log-toggle" aria-expanded="${this.logOpen}">
            ${icon('list')}<span>${C.log}</span><span class="n">${v.log.length}</span><span class="log-caret" aria-hidden="true">▸</span>
          </button>
          ${lastHtml}
        </div>
        <ol${this.logOpen ? '' : ' hidden'}>${items}</ol>
      </div>`;
    const logBox = el.querySelector<HTMLElement>('.log');
    const toggleBtn = el.querySelector<HTMLButtonElement>('.log-toggle');
    const ol = el.querySelector<HTMLElement>('ol');
    const toBottom = (): void => { if (ol) ol.scrollTop = ol.scrollHeight; };
    toggleBtn?.addEventListener('click', () => {
      this.logOpen = !this.logOpen;
      logBox?.classList.toggle('is-open', this.logOpen);
      toggleBtn.setAttribute('aria-expanded', String(this.logOpen));
      if (ol) ol.hidden = !this.logOpen;
      this.emit({ type: 'toggleLog', open: this.logOpen });
      if (this.logOpen) requestAnimationFrame(toBottom);
    });
    if (this.logOpen) requestAnimationFrame(toBottom);
    const lpEl = el.querySelector<HTMLButtonElement>('.last-pill');
    if (lpEl) {
      let pinned = false;
      const setPeek = (on: boolean): void => {
        lpEl.classList.toggle('peeking', on);
        this.emit({ type: 'peekLast', on });
      };
      lpEl.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') setPeek(true); });
      lpEl.addEventListener('pointerleave', () => { if (!pinned) setPeek(false); });
      lpEl.addEventListener('focus', () => setPeek(true));
      lpEl.addEventListener('blur', () => { pinned = false; setPeek(false); });
      lpEl.addEventListener('click', () => {
        pinned = !pinned;
        setPeek(pinned);
      });
    }
    return el;
  }

  private logItem(e: LogEntry): string {
    const C = t().controls;
    const P = PLAYER_COLORS[e.player];
    const them = this.remote ? t().online.opponent : 'CPU';
    const who = this.cpuSide ? `<span class="lg-who">${e.player === this.cpuSide ? them : t().common.you}</span>` : '';
    const res = e.result && e.result !== 'playing'
      ? `<span class="lg-res">${e.result === 'draw' ? C.logDraw : C.logEnd}</span>` : '';
    const cube = e.cube ? `<span class="chip ax-${e.cube.axis.toLowerCase()}">${shortMove(e.cube)}</span>` : '';
    return `<li><span class="lg-n">${e.ply}</span><span class="lg-p ${e.player.toLowerCase()}">${P.glyph}</span>${who}`
      + `<span class="lg-s">${describeStep1(e.step1, getLang())}</span>${cube}${res}</li>`;
  }

  // ── In-place updates ─────────────────────────────────────────────────────
  setSelected(m: CubeMove | null): void {
    this.selected = m;
    if (m) this.mobAxis = m.axis;
    this.applySelected();
    this.syncMobAxis();
  }

  /** Text under the grid: which move is previewed/selected and (optionally) its outcome. */
  setPreviewInfo(move: CubeMove | null, outcome: Outcome | null, labelOverride?: string): void {
    const L = this.selLabel, O = this.outcomeEl;
    if (!L || !O) return;
    if (!move) {
      if (this.cpuActing) return; // keep "CPU が操作を選んでいます…"
      L.className = 'sel-label empty';
      L.textContent = t().controls.pickMove;
      O.hidden = true;
      return;
    }
    const isSel = !!this.selected && movesEqual(move, this.selected);
    const C = t().controls;
    const tag = this.cpuActing ? C.tagCpu : isSel ? C.tagSelected : C.tagPreview;
    L.className = `sel-label ax-${move.axis.toLowerCase()}`;
    L.innerHTML = `<span class="sel-tag">${tag}</span><span class="sel-desc">${labelOverride ?? describeMove(move, getLang())}</span>`;
    if (outcome) {
      O.hidden = false;
      O.className = `outcome ${OUTCOME_CLASS[outcome]}`;
      O.textContent = C.outcome[outcome];
    } else {
      O.hidden = true;
    }
  }

  setBusy(b: boolean): void {
    this.busy = b;
    this.applyBusy();
  }

  /** Update the tooltip of the Step ② cancel button to reflect which single step will be undone. */
  setCancelTip(tip: string): void {
    if (this.cancelBtn) this.cancelBtn.title = tip;
  }

  private applySelected(): void {
    for (const { btn, move } of this.moveBtns.values()) {
      const on = !!this.selected && movesEqual(this.selected, move);
      btn.classList.toggle('selected', on);
      btn.setAttribute('aria-pressed', String(on));
    }
    if (this.confirmBtn) this.confirmBtn.disabled = !this.selected || this.busy;
    // 取消 goes back to step ①, so it works whether or not a move is picked
    if (this.cancelBtn) this.cancelBtn.disabled = this.busy;
  }

  private applyBusy(): void {
    this.container.classList.toggle('busy', this.busy);
    for (const { btn } of this.moveBtns.values()) btn.disabled = this.busy;
    this.applySelected();
  }
}

function rot(axis: Axis, layer: Layer, dir: 'CW' | 'CCW'): CubeMove {
  return { kind: 'rotate', axis, layer, dir };
}
