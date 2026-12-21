// The browser side of chunk-reload.ts: the real sessionStorage, clock and
// location (#8174).

import {
  CHUNK_RELOAD_WINDOW_MS,
  clearChunkReloadFlag,
  type ReloadDeps,
  reloadOnceForChunkError,
} from './chunk-reload';

function deps(): ReloadDeps {
  let storage: ReloadDeps['storage'];
  try {
    storage = sessionStorage;
  } catch {
    storage = undefined;
  }
  return { storage, now: Date.now, reload: () => location.reload() };
}

// True when the error was a stale-deploy chunk failure and the page is
// reloading.
export function reloadForStaleDeploy(error: unknown): boolean {
  if (typeof window === 'undefined') return false;
  return reloadOnceForChunkError(error, deps());
}

// After the app has loaded, forget the flag once its minute is up.
export function startChunkReloadGuard(): void {
  clearChunkReloadFlag(deps());
  window.setTimeout(() => clearChunkReloadFlag(deps()), CHUNK_RELOAD_WINDOW_MS);
  // A rejected import nobody awaited never reaches handleError. One a component
  // catches itself (a details dialog's lazy chunk) never gets here either, so
  // it keeps its own error and Try again; vite:preloadError is not used for the
  // same reason, as it fires for caught imports too.
  window.addEventListener('unhandledrejection', (event) => {
    if (reloadForStaleDeploy(event.reason)) event.preventDefault();
  });
}
