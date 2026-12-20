/**
 * Names for what the game keeps in localStorage.
 *
 * A pull request preview (<site>/pr-preview/pr-12/) has the same origin as the release, so it shares
 * the release's localStorage. Its build sets VITE_PREVIEW_PR, and every name then gets a "pr12:"
 * prefix: trying a preview never touches the player's save, records or settings in the release.
 * The release build has no prefix and keeps the names players already have.
 */
export function storageKey(name: string, pr: string | undefined = import.meta.env.VITE_PREVIEW_PR): string {
  return pr ? `pr${pr}:${name}` : name;
}
