// The page's one copy of what the status resource said (#6697), for the layout's
// Reload prompt and for the dashboard's Starting up and Restarting words. It
// asks on a slow timer while the tab is visible, and when something suggests a
// restart: a stream that dropped, a read that failed, a chunk that wouldn't load.

import { firstRefreshPending } from './first-refresh.js';
import {
  createServiceStatus,
  NO_STATUS,
  readStatusResource,
  recheckSoon,
  reloadOffered,
  type ServiceState,
  STATUS_POLL_MS,
} from './service-status.js';

export const service = $state<{ state: ServiceState; reload: boolean }>({
  state: NO_STATUS,
  reload: false,
});

const listeners = new Set<(state: ServiceState) => void>();

const status = createServiceStatus({
  read: readStatusResource,
  onChange: (state) => {
    service.state = state;
    service.reload = reloadOffered(state);
    for (const listener of listeners) listener(state);
  },
});

// While the service is not ready the page asks again soon, so the words go as
// soon as it is. A server that is down answers nothing, so the last phase
// stands and the asking goes on.
const SOON_MS = 2000;
let again: ReturnType<typeof setTimeout> | undefined;

export async function checkServiceStatus(): Promise<void> {
  await status.check();
  if (
    recheckSoon(status.state.phase, document.visibilityState) &&
    again === undefined
  ) {
    again = setTimeout(() => {
      again = undefined;
      void checkServiceStatus();
    }, SOON_MS);
  }
}

// For code that is not a component: told with every answer.
export function onServiceStatus(listener: (state: ServiceState) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Starts the slow timer and the chunk-failure check; returns what stops them.
export function watchServiceStatus(): () => void {
  void checkServiceStatus();
  const timer = setInterval(() => {
    if (document.visibilityState === 'visible') void checkServiceStatus();
  }, STATUS_POLL_MS);
  const onVisible = () => {
    if (document.visibilityState === 'visible') void checkServiceStatus();
  };
  // Vite's event for a lazy chunk that failed to load, which a deploy causes
  // when the old file is gone.
  const onChunk = () => void checkServiceStatus();
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('vite:preloadError', onChunk);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('vite:preloadError', onChunk);
  };
}

export const servicePhase = () => service.state.phase;

// No forge has been asked yet, so none is down: while the service is starting
// the banner for the forges stays quiet and the Starting up words speak.
export const forgesNotAsked = (firstRefreshDone: boolean | undefined) =>
  firstRefreshPending(firstRefreshDone) || service.state.phase === 'starting';
