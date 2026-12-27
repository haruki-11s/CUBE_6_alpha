/*
 * The windows of online play before a game: welcome, looking for an opponent, 合言葉, the ranking, errors.
 * Each step closes its window before the next one opens (windows are never stacked).
 */
import type { Player } from '../core/types';
import { fmtClock, newClock } from '../core/clock';
import { sound } from './sound';
import { openModal, type ModalAction, type ModalHandle } from './modal';
import { icon } from './icons';
import { getLang, t } from './i18n';
import { choiceButtons, fmtTime, onChoice, thinkDots } from './parts';
import { PLAYER_COLORS } from './theme';
import {
  formatRoomCode, isRoomCode, normalizeRoomCode, ONLINE_CLOCK, timeUntil, type RankingKind,
} from '../core/online';
import { online } from './online';
import {
  isAbort, NetError, type GameLink, type MatchFound, type NetErrorCode, type RankingData, type RankingRow,
} from './onlineApi';
import { startGame } from './play/flow';
import { setEarlyState } from './play/room';
import { showSettings } from './windows';

/** ランダム対戦 / 合言葉で遊ぶ while online play is not open: "coming soon". */
function showOnline(name: string): void {
  openModal({
    title: name, subtitle: t().title.onlineTag,
    content: t().online.soon,
  });
}

// Each step closes its window before the next one opens (windows are never stacked).

/** The buttons of a window are disabled while it waits; the last one shows what is going on. */
function setActionsBusy(m: ModalHandle, on: boolean, label = ''): void {
  const btns = [...m.el.querySelectorAll<HTMLButtonElement>('.modal-actions .btn')];
  btns.forEach(b => { b.disabled = on; });
  const main = btns[btns.length - 1];
  if (!main) return;
  if (on) {
    main.dataset['label'] = main.dataset['label'] ?? main.textContent ?? '';
    main.innerHTML = `${label}${thinkDots}`;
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

export function wireDocLinks(host: HTMLElement): void {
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
export function startOnline(kind: 'random' | 'code'): void {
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
export function showNetError(e: unknown, retry?: () => void): void {
  if (isAbort(e)) return;
  const O = t().online;
  const err = e instanceof NetError ? e : new NetError('offline');
  if (err.code === 'outdated') {
    openModal({
      title: O.outdatedTitle, content: `<p>${O.outdated}</p>`, stays: true,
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
export function openMatching(): void {
  const O = t().online;
  const ctrl = new AbortController();
  const body = document.createElement('div');
  body.className = 'net-search';
  body.innerHTML = `
    <div class="net-radar" aria-hidden="true"><i></i><i></i><i></i><span>${icon('shuffle')}</span></div>
    <p class="net-status" role="status">${O.searching}${thinkDots}</p>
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
    <p class="net-status" role="status">${O.waiting}${thinkDots}</p>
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
export function announceMatch(found: MatchFound, existing?: GameLink): void {
  const O = t().online;
  const link = existing ?? online.connect(found);
  setEarlyState(null);
  let failed: NetErrorCode | null = null;
  link.on({
    state: s => { setEarlyState(s); },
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
export function openRanking(kind: RankingKind): void {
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
      ${choiceButtons<RankingKind>([['daily', R.daily], ['weekly', R.weekly]], cur)}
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
    listEl.innerHTML = `<p class="rank-loading">${R.loading}${thinkDots}</p>`;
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
  onChoice(body.querySelector('.rank-kind') as HTMLElement, v => {
    if (v === cur) return;
    cur = v as RankingKind;
    sound.click();
    load();
  });
  openModal({
    title: R.title, subtitle: R.tag, content: body, className: 'ranking-modal',
    onClose: () => { window.clearInterval(tick); seq++; },
  });
  load();
}

// ── In the settings window ──────────────────────────────────────────────────
/** 設定 → ネット対戦: your name, the terms, and deleting your online data. */
export function onlineSettingsHTML(): string {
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
export function confirmDeleteOnline(): void {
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
