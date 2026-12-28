/*
 * Full screen: the page without the browser's bars. It is offered where a page can have it and a finger is the pointer
 * (Android, iPad): not on iPhones, whose browsers have none for pages, and not on PCs with a mouse.
 * It is no setting and is never saved, for the browser ends it whenever the player swipes or goes back. So every button
 * for it shows what is, not what was pressed last.
 */
import { icon } from './icons';
import { t } from './i18n';
import { sound } from './sound';

/** Safari on older iPads has it under names of its own. */
type OldDocument = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type OldElement = HTMLElement & { webkitRequestFullscreen?: () => void };

export function canGoFull(): boolean {
  const doc: OldDocument = document, page: OldElement = document.documentElement;
  const can = (doc.fullscreenEnabled && !!page.requestFullscreen) || (!!doc.webkitFullscreenEnabled && !!page.webkitRequestFullscreen);
  return can && window.matchMedia('(pointer: coarse)').matches;
}

const isFull = (): boolean => !!(document.fullscreenElement ?? (document as OldDocument).webkitFullscreenElement);

async function toggleFull(): Promise<void> {
  const doc: OldDocument = document, page: OldElement = document.documentElement;
  try {
    if (isFull()) await (doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.());
    else await (page.requestFullscreen ? page.requestFullscreen({ navigationUI: 'hide' }) : page.webkitRequestFullscreen?.());
  } catch { /* refused: it stays as it is */ }
  show(document);
}

let watching = false;

/** Makes the buttons for it (data-act="full": in the top bar, on the title, the switch in the settings) work. */
export function wireFull(host: HTMLElement): void {
  const buttons = host.querySelectorAll<HTMLElement>('[data-act="full"]');
  if (!buttons.length) return;
  if (!watching) {
    watching = true;
    for (const e of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(e, () => show(document));
  }
  buttons.forEach(b => {
    if (b instanceof HTMLInputElement) b.addEventListener('change', () => { sound.toggle(b.checked); void toggleFull(); });
    else b.addEventListener('click', () => { sound.click(); void toggleFull(); });
  });
  show(host);
}

function show(within: ParentNode): void {
  const on = isFull(), F = t().full;
  within.querySelectorAll<HTMLElement>('[data-act="full"]').forEach(b => {
    if (b instanceof HTMLInputElement) { b.checked = on; return; }
    const inBar = b.classList.contains('icon-btn');
    const text = on ? F.off : inBar ? F.on : F.play;
    b.innerHTML = icon(on ? 'fullOff' : 'full') + (inBar ? '' : `<span>${text}</span>`);
    if (inBar) {
      b.title = text;
      b.setAttribute('aria-label', text);
    }
  });
}
