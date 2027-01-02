import {
  reloadForStaleDeploy,
  startChunkReloadGuard,
} from './lib/data/chunk-reload-browser';
import { recordClientError } from './lib/data/client-error';
import {
  reportClientException,
  startClientReporting,
} from './lib/data/client-report-browser';

// SvelteKit calls this once when the app starts in the browser.
export function init() {
  startClientReporting();
  startChunkReloadGuard();
}

// An unexpected error shows the visitor a generic message, never the thrown
// error's own text (#1175, rules/error-pages.md): that can carry a path, a
// query or a stack. The detail goes to the console for whoever has it open,
// and its message and first frame are kept for the error page's Copy, which
// the visitor chooses to press (#8173). It also goes to the server's log, as
// one scrubbed line, so the cause is there beside the request id (#8174).
// A failed chunk load after a deploy reloads the page once instead, and only
// shows this page if the reload didn't help.
export function handleError({
  error,
  status,
  event,
}: {
  error: unknown;
  status?: number;
  event?: { route?: { id: string | null }; url?: URL };
}) {
  if (reloadForStaleDeploy(error)) {
    return { message: 'Something went wrong on our side' };
  }
  console.error(error);
  recordClientError(error, status ?? 500);
  if (status !== 404) {
    reportClientException(error, event?.route?.id ?? event?.url?.pathname);
  }
  return { message: 'Something went wrong on our side' };
}
