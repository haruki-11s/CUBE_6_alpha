// The element of the page that holds the title screen or the game.

export let root: HTMLElement;

// ── Changed only here ────────────────────────────────────────────────────────
export function setRoot(v: typeof root): void { root = v; }
