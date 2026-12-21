// Tells the server about an exception the page caught (#8174), so a 500 a
// visitor reports has a cause in the server's log. Best effort by design: it
// never throws, sends the same exception once, and stops after a few per
// session. The text goes through client-error.ts's scrub, and the server
// masks it again.

import { clientErrorCause, scrubText } from './client-error';
import type { Schema } from './data/api';

const MAX_REPORTS_PER_SESSION = 5;
const COUNT_KEY = 'fd.clientReports';

export type ClientReportDeps = {
  post: (body: Schema<'ClientErrorReport'>) => unknown;
  // The page's route or path now, without query or fragment.
  route: () => string;
  version: () => string | undefined;
  requestId: () => string | undefined;
  // sessionStorage, so a reload loop can't start over. Optional, and one that
  // throws (private mode, disabled storage) is the same as none.
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
};

export function createClientReporter(deps: ClientReportDeps) {
  const seen = new Set<string>();
  let sent = 0;

  function count(): number {
    try {
      const stored = Number(deps.storage?.getItem(COUNT_KEY));
      return Number.isInteger(stored) && stored > 0 ? stored : 0;
    } catch {
      return 0;
    }
  }

  function remember(n: number): void {
    try {
      deps.storage?.setItem(COUNT_KEY, String(n));
    } catch {
      // The in-memory count still holds for this page.
    }
  }

  return function report(error: unknown, route?: string): void {
    try {
      const cause = clientErrorCause(error);
      const key = `${cause.message}|${cause.frame ?? ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      sent = Math.max(sent, count());
      if (sent >= MAX_REPORTS_PER_SESSION) return;
      sent += 1;
      remember(sent);

      const body: Schema<'ClientErrorReport'> = {
        message: cause.message,
        route: scrubText(route ?? deps.route()),
      };
      if (cause.frame) body.frame = cause.frame;
      const version = deps.version();
      if (version) body.appVersion = version;
      const requestId = deps.requestId();
      if (requestId) body.requestId = requestId;

      Promise.resolve(deps.post(body)).catch(() => {});
    } catch {
      // A report that fails is not worth a second exception.
    }
  };
}
