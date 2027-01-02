// The X-Request-Id of the last 5xx answer the page got from its own API, kept
// so the error page's Copy and a client exception report can name the answer
// that probably led to them (#8174). Only the id is kept, never the address,
// body or headers; a header is untrusted input, so cleanRequestId has the say
// on its shape.

import { cleanRequestId, requestIdOf } from './request-id';

const API = '/api/';
// The report's own answer must not replace the id it is trying to send.
const REPORT = '/api/v1/client-errors';

let last: string | undefined;

export const lastFailedRequestId = (): string | undefined => last;

export function resetFailedRequestId(): void {
  last = undefined;
}

function note(res: Response): void {
  if (res.status < 500) return;
  let path = '';
  try {
    path = new URL(res.url, 'http://localhost').pathname;
  } catch {
    return;
  }
  if (!path.startsWith(API) || path === REPORT) return;
  const id = cleanRequestId(requestIdOf(res.headers));
  if (id) last = id;
}

// Wraps target.fetch so every answer is looked at on its way past. The caller
// gets the same Response, and a failed fetch rejects as before.
export function traceFailedResponses(target: {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}): void {
  const original = target.fetch.bind(target);
  target.fetch = async (input, init) => {
    const res = await original(input, init);
    try {
      note(res);
    } catch {
      // Looking must never break the call.
    }
    return res;
  };
}
