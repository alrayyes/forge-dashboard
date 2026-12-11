// The facts the Copy on the error page and on the "filters were not saved"
// notice put on the clipboard (#6937). Each builder takes named fields and
// writes only those, so no filter value, cookie, token or query string can get
// in by accident. The text goes out through loadFailureText, like the Copy
// beside a failed load's Retry.

import type { LoadFailure } from './load-failure-text';
import { cleanRequestId } from './request-id';

// The one read the error page can name. Its route pattern, never the address
// it was reached at.
export const DASHBOARD_READ_ROUTE = 'GET /api/v1/dashboard';

// What a read answered, in words: the status, or that no answer came.
const answered = (status: number) =>
  status > 0 ? String(status) : 'network error';

export type ErrorPageFacts = {
  status: number;
  // The page's path only: no query, no fragment.
  path: string;
  time: Date;
  // The API call that failed on the way here, when one did.
  call?: { status: number };
  // The dashboard's X-Request-Id, only when the response carried one. Dropped
  // here too unless it has the shape the API spec defines.
  requestId?: string;
};

// A page address is whatever the visitor typed, so an email-shaped piece of it
// is replaced. A page name like /releases.html is left as it is.
const EMAIL_IN_PATH = /[^\s/@]+@[^\s/]+/g;

export function errorPageFailure(
  f: ErrorPageFacts,
): Omit<LoadFailure, 'version'> {
  const exact = [
    `Status: ${f.status}`,
    `Page: ${f.path.replace(EMAIL_IN_PATH, '[address]')}`,
    `Time: ${f.time.toISOString()}`,
  ];
  const id = cleanRequestId(f.requestId);
  if (id) exact.push(`Request ID: ${id}`);
  if (f.call)
    exact.push(
      `Failing call: ${DASHBOARD_READ_ROUTE} (${answered(f.call.status)})`,
    );
  return { error: `Error ${f.status}`, exact };
}

export type FilterSaveFacts = {
  // The status the server answered, or null when no answer came.
  status: number | null;
  time: Date;
  requestId?: string;
};

export const FILTER_SAVE_ROUTE = 'PUT /api/v1/settings/filter-state';

export function filterSaveFailure(
  f: FilterSaveFacts,
): Omit<LoadFailure, 'version'> {
  const exact = [
    `Request: ${FILTER_SAVE_ROUTE}`,
    `Status: ${answered(f.status ?? 0)}`,
    `Time: ${f.time.toISOString()}`,
  ];
  const id = cleanRequestId(f.requestId);
  if (id) exact.push(`Request ID: ${id}`);
  return { error: 'Filters were not saved on the server', exact };
}
