// Windows opened from the title screen or during a game: records, the CPU game setup, rules, settings, leaving.
import type { MatchInfo } from '../core/save';
import type { CpuLevel } from '../core/ai';
import { CLOCK_PRESETS, newClock, presetLabel, type ClockPreset } from '../core/clock';
import { sound } from './sound';
import { settings, TURN_LIMITS, type AnimSpeed, type FirstPlayer, type CpuOrder } from './settings';
import { openModal } from './modal';
import { icon } from './icons';
import { rulesHTML } from './rules';
import { getLang, t } from './i18n';
import { canGoFull, wireFull } from './fullscreen';
import { choiceButtons, levelMeter, onChoice } from './parts';
import { HIDDEN_LEVEL, levelLabel, loadProgress, openLevels, resetRecords } from './cpuProfile';
import { online } from './online';
import { confirmDeleteOnline, onlineSettingsHTML, wireDocLinks } from './onlineWindows';
import { clockFaces } from './play/clock';
import { startGame } from './play/flow';
import { unhideHelp } from './play/help';
import { confirmResign } from './play/room';
import { readSave } from './play/saved';
import { gs, match, nameOf } from './play/session';
import { setSetting, turnSoundOff } from './prefs';
import { renderTitle } from './titleScreen';

/** 戦績: wins / losses / draws against each CPU level (kept in this browser). */
export function showRecords(note?: string): void {
  const R = t().records;
  const prog = loadProgress();
  const rate = (w: number, n: number): string => (n ? `${Math.round((w / n) * 100)}%` : '—');
  let tw = 0, tl = 0, td = 0;
  const rows = openLevels(prog).map(l => {
    const r = prog.records[l];
    tw += r.w; tl += r.l; td += r.d;
    return `<tr class="${l === HIDDEN_LEVEL ? 'secret' : ''}">
      <th scope="row"><span class="rec-lv"><span class="lv-num">Lv.${l}</span>${levelMeter(l)}</span></th>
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

export function requestNewGame(m: MatchInfo): void {
  if (readSave()?.gameState.status === 'playing') {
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
export function openCpuSetup(): void {
  const S = t().cpuSetup;
  // The grid has six places. Until the hidden level is unlocked, the one next to Lv.5 stays empty:
  // that gap and the six-part bar are the only hints, so nothing here may name the level.
  const levels = openLevels(loadProgress());
  let level: CpuLevel = levels.includes(settings.cpuLevel) ? settings.cpuLevel : 1;
  let order: CpuOrder = settings.cpuOrder;
  let clockSel: ClockPreset = settings.cpuClock;
  const card = (l: CpuLevel): string =>
    `<button type="button" role="radio" class="lv-card${l === HIDDEN_LEVEL ? ' secret' : ''}" data-v="${l}" aria-checked="${l === level}">
      <span class="lv-num">Lv.${l}</span>${levelMeter(l)}
    </button>`;
  const body = document.createElement('div');
  body.className = 'cpu-setup';
  body.innerHTML = `
    <section>
      <h3>${S.strength}</h3>
      <div class="lv-grid" role="radiogroup" aria-label="${S.strengthAria}">${levels.map(card).join('')}</div>
    </section>
    <section>
      <h3>${S.order}</h3>
      <div class="seg full order" role="radiogroup" aria-label="${S.orderAria}" data-seg="order">
        ${choiceButtons<CpuOrder>([['human', S.first], ['cpu', S.second], ['random', t().common.random]], order)}
      </div>
      <p class="setup-note">${S.sides}</p>
    </section>
    <section>
      <h3>${S.clock}</h3>
      <div class="seg full" role="radiogroup" aria-label="${S.clock}" data-seg="clock">
        ${choiceButtons<ClockPreset>([
          ['3m30s', presetLabel('3m30s', getLang())], ['3m10s', presetLabel('3m10s', getLang())], ['off', S.clockOff],
        ], clockSel)}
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
  body.querySelectorAll('.lv-card').forEach(b => b.addEventListener('pointerenter', () => sound.hover()));
  onChoice(body.querySelector('.lv-grid') as HTMLElement, v => { level = Number(v) as CpuLevel; sound.select(); });
  body.querySelectorAll<HTMLElement>('.seg').forEach(g => onChoice(g, v => {
    if (g.dataset['seg'] === 'clock') { clockSel = v as ClockPreset; syncClockNote(); }
    else order = v as CpuOrder;
    sound.click();
  }));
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

export function showRules(): void {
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

/** 設定. `note` is a short message shown in the online card (after deleting the online data). */
export function showSettings(note?: string): void {
  const S = t().settings;
  const net = online.available();
  const body = document.createElement('div');
  body.className = `settings${net ? ' has-online' : ''}`;
  const seg = <T extends string>(name: string, opts: [T, string][], cur: T): string =>
    `<div class="seg" role="radiogroup" data-seg="${name}">${choiceButtons(opts, cur)}</div>`;
  body.innerHTML = `
    <section class="set-card sound">
      <h3>${icon('soundOn')}${S.sound}</h3>
      <label class="row"><span>${S.sfx}</span><input type="checkbox" class="switch" data-k="sound" ${settings.sound ? 'checked' : ''}></label>
      <label class="row"><span>${S.volume}</span><input type="range" min="0" max="100" step="5" data-k="volume" value="${Math.round(settings.volume * 100)}"></label>
    </section>
    <section class="set-card disp">
      <h3>${icon('eye')}${S.display}</h3>
      ${canGoFull() ? `<label class="row"><span>${t().full.row}<small>${t().full.rowSub}</small></span><input type="checkbox" class="switch" data-act="full"></label>` : ''}
      <div class="row"><span>${S.anim}</span>${seg<AnimSpeed>('animSpeed', [['slow', S.slow], ['normal', S.normal], ['fast', S.fast]], settings.animSpeed)}</div>
      <label class="row"><span>${S.symbols}<small>${S.symbolsSub}</small></span><input type="checkbox" class="switch" data-k="showSymbols" ${settings.showSymbols ? 'checked' : ''}></label>
      <label class="row"><span>${S.hints}<small>${S.hintsSub}</small></span><input type="checkbox" class="switch" data-k="showHints" ${settings.showHints ? 'checked' : ''}></label>
      <label class="row"><span>${S.step1Help}<small>${S.step1HelpSub}</small></span><input type="checkbox" class="switch" data-k="showStep1Help" ${settings.showStep1Help ? 'checked' : ''}></label>
      <label class="row"><span>${S.step2Help}<small>${S.step2HelpSub}</small></span><input type="checkbox" class="switch" data-k="showStep2Help" ${settings.showStep2Help ? 'checked' : ''}></label>
      <label class="row auto-scroll"><span>${S.autoScroll}<small>${S.autoScrollSub}</small></span><input type="checkbox" class="switch" data-k="autoScroll" ${settings.autoScroll ? 'checked' : ''}></label>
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

  wireFull(body);
  body.querySelectorAll<HTMLInputElement>('input.switch[data-k]').forEach(inp => {
    inp.addEventListener('change', () => {
      const k = inp.dataset['k'] as 'sound' | 'showSymbols' | 'showHints' | 'showStep1Help' | 'showStep2Help' | 'autoScroll' | 'explode';
      if (k === 'sound' && !inp.checked) {
        turnSoundOff();
      } else {
        if (k === 'showStep1Help' && inp.checked) unhideHelp(1);
        if (k === 'showStep2Help' && inp.checked) unhideHelp(2);
        setSetting(k, inp.checked);
        sound.unlock();
        sound.toggle(inp.checked);
      }
    });
  });
  const vol = body.querySelector<HTMLInputElement>('input[data-k="volume"]');
  vol?.addEventListener('input', () => setSetting('volume', Number(vol.value) / 100));
  vol?.addEventListener('change', () => { sound.unlock(); sound.place('O'); });
  body.querySelectorAll<HTMLElement>('.seg').forEach(g => onChoice(g, v => {
    if (g.dataset['seg'] === 'animSpeed') setSetting('animSpeed', v as AnimSpeed);
    else setSetting('firstPlayer', v as FirstPlayer);
    sound.click();
  }));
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

/** The figures in the PAUSE window: who plays, the move number, whose turn it is and your time. */
function pauseSummary(): string {
  const P = t().pause;
  const vs = match.mode === 'cpu' ? P.vsCpu(levelLabel(match.level)) : P.two;
  const clock = clockFaces();
  return `<span>${vs}</span><span>${P.ply(gs.ply)}</span><span>${P.turn(nameOf(gs.current))}</span>${
    clock && match.mode === 'cpu' ? `<span>${icon('timer')}${clock[match.human].text}</span>` : ''}`;
}

export function confirmQuit(): void {
  if (gs.status !== 'playing') { renderTitle(); return; }
  // an online game cannot be paused: leaving it means resigning
  if (match.mode === 'online') { confirmResign(); return; }
  const P = t().pause;
  let shown = pauseSummary();
  let tick = 0;
  const m = openModal({
    title: P.title, subtitle: P.tag,
    content: `<div class="pause-sum">${shown}</div>
      <p>${P.ask}</p>
      <p class="pause-note">${icon('check')}${P.saved}</p>`,
    actions: [
      { label: t().common.toTitle, kind: 'ghost', onClick: () => { renderTitle(); } },
      { label: P.keep, kind: 'primary', autofocus: true },
    ],
    onClose: () => window.clearInterval(tick),
  });
  // your clock goes on behind the window, and a move being shown is still finished: the figures follow
  const sum = m.el.querySelector<HTMLElement>('.pause-sum');
  tick = window.setInterval(() => {
    const now = pauseSummary();
    if (sum && now !== shown) sum.innerHTML = shown = now;
  }, 100);
}
