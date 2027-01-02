// What the banner says when the /api/v1/dashboard read fails. An HTTP error
// means the backend was reached and answered; "could not reach" is only true
// for a network failure or the read timeout. Kept in its own module so the
// Insights page and Settings' Repositories can reuse the wording.
// https://github.com/alrayyes/forge-dashboard/issues/3211

import { requestIdOf } from './request-id.js';

export class BackendStatusError extends Error {
  readonly status: number;
  // The dashboard's own id for the request (X-Request-Id), when it sent a
  // well-formed one. Not the forge's id, which ActionError carries (#6937).
  readonly requestId?: string;

  constructor(status: number, requestId?: string) {
    super(`backend answered ${status}`);
    this.name = 'BackendStatusError';
    this.status = status;
    this.requestId = requestId;
  }
}

// What a failed read hands to the page: the status, the banner's words and the
// request id the answer carried.
export function failedRead(res: Response) {
  const err = new BackendStatusError(res.status, requestIdOf(res.headers));
  return {
    status: res.status,
    message: dashboardReadFailureMessage(err, false),
    requestId: err.requestId,
  };
}

export function dashboardReadFailureMessage(
  err: Error,
  timedOut: boolean,
): string {
  if (err instanceof BackendStatusError) {
    return `The backend answered with an error (${err.status}).`;
  }
  return `Could not reach the backend: ${
    timedOut ? 'it did not answer in time' : err.message
  }`;
}
