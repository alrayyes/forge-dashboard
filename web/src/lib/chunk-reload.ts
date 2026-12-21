// A deploy replaces the app's script files, so a page opened before it asks
// for chunks that no longer exist and the dynamic import fails (#8174). That
// is not a fault in the dashboard, so the page reloads once to pick up the new
// version instead of showing the Error 500 page. A flag with the time of the
// reload keeps it from ever looping: a second chunk failure within a minute
// falls through to the normal error page.

const KEY = 'fd.chunkReloadAt';

// How long the flag holds the reload back.
export const CHUNK_RELOAD_WINDOW_MS = 60_000;

// What browsers say when a dynamic import fails: Chrome, Firefox and Safari.
const CHUNK_MESSAGE =
  /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed/i;

export function isChunkLoadError(error: unknown): boolean {
  const message =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object' && 'message' in error
        ? (error as { message: unknown }).message
        : undefined;
  return typeof message === 'string' && CHUNK_MESSAGE.test(message);
}

export type ReloadDeps = {
  // Storage that lasts for the tab; none (or one that throws) means no reload,
  // since the loop guard could not be kept.
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  now: () => number;
  reload: () => void;
};

function flaggedAt(deps: ReloadDeps): number | undefined {
  const raw = deps.storage?.getItem(KEY);
  const at = raw === null || raw === undefined ? NaN : Number(raw);
  return Number.isFinite(at) ? at : undefined;
}

// True when it started a reload, so the caller can skip the error page and
// the report. False for any other error, and for a chunk error that already
// got its one reload.
export function reloadOnceForChunkError(
  error: unknown,
  deps: ReloadDeps,
): boolean {
  if (!isChunkLoadError(error)) return false;
  const now = deps.now();
  const at = flaggedAt(deps);
  if (at !== undefined && now - at < CHUNK_RELOAD_WINDOW_MS) return false;
  try {
    deps.storage?.setItem(KEY, String(now));
  } catch {
    return false;
  }
  if (!deps.storage) return false;
  deps.reload();
  return true;
}

// Drops the flag once it has expired, so it doesn't outlive the window.
export function clearChunkReloadFlag(deps: ReloadDeps): void {
  const at = flaggedAt(deps);
  if (at === undefined) return;
  const left = CHUNK_RELOAD_WINDOW_MS - (deps.now() - at);
  if (left <= 0) deps.storage?.removeItem(KEY);
}
