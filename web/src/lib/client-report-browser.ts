// The browser side of client-report.ts: the real fetch, storage, location and
// window listeners (#8174). Covered by the unit tests of the two pieces it
// joins; the listeners are a few lines of wiring.

import { appVersion } from './app-version';
import { createClientReporter } from './client-report';
import type { Schema } from './data/api';
import { lastFailedRequestId, traceFailedResponses } from './failed-response';

const reporter = createClientReporter({
  post: (body: Schema<'ClientErrorReport'>) =>
    fetch('/api/v1/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
    }),
  route: () => location.pathname,
  version: appVersion,
  requestId: lastFailedRequestId,
  get storage() {
    try {
      return sessionStorage;
    } catch {
      return undefined;
    }
  },
});

// What handleError calls with the exception SvelteKit caught.
export function reportClientException(error: unknown, route?: string): void {
  if (typeof window === 'undefined') return;
  reporter(error, route);
}

// Reports what no handler caught: an error thrown in a stream or timer
// callback, and a rejected promise nobody awaited. Neither reaches
// handleError. Also notes the request id of a failed API answer.
export function startClientReporting(): void {
  traceFailedResponses(window);
  window.addEventListener('error', (event) => {
    reporter(event.error ?? event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    reporter(event.reason);
  });
}
