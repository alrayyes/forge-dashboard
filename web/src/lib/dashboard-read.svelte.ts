// The layout's /api/v1/dashboard read, for the pages that need more from it than
// the navigation counts: Insights, Settings and Webhooks. They used to make a
// one-shot read of their own at the same moment as the layout's, and two
// same-URL requests collide in the browser's HTTP cache lock (#1801). The
// layout is now the one reader.
//
// The store follows the layout's answers until one settles the page:
//  - While the first refresh runs the server answers with an empty snapshot
//    that says `firstRefreshDone: false`. Each such answer is shown and the
//    next replaces it, so the pages agree with the nav pills throughout.
//  - The first answer that is done (or carries no flag) latches. From then on
//    a later answer still replaces the data, so the charts, rate limits and
//    filters that read it keep moving (#6201). A page that holds rows a person
//    is changing decides for itself when to take them (RepositoriesSection).
//    A later failure is ignored, so one bad poll does not blank a good page.
//  - A 4xx latches as a failure (the session is gone or the request is wrong,
//    and a retry would say the same). An aborted read, a network error or a
//    5xx settles nothing: the page keeps what it has and the next answer
//    decides.
// A move to another page keeps an answer (renewDashboardRead), so the page draws
// it at once; a failure, or nothing held, starts over as a cold load does. An
// answer older than the one held never replaces it.
// `state` is "pending" until the first answer or latched failure. `status` is
// the HTTP status of a latched failure. `lastError` is the message for the
// latest read that failed (a 5xx, a network error, or a 4xx other than 401,
// which sends the page to sign-in), cleared by the next answer. It does not
// settle anything: it only lets a page say the data did not load (#3212).

import type { Retyped } from './data/api.js';
import { failedRead } from './data/dashboard-read-error.js';
import { type ForgeCapabilities, registerForgeCapabilities } from './forges';

export type DashboardReadData = Retyped<
  'Dashboard',
  {
    repos?: unknown[];
    repoDefaults?: import('./data/api.js').Schema<'RepoDefaults'>;
    forges?: Retyped<
      'ForgeHealth',
      { forge: string; capabilities?: Partial<ForgeCapabilities> }
    >[];
    connectedForges?: Retyped<
      'ConnectedForge',
      { forge: string; capabilities?: Partial<ForgeCapabilities> }
    >[];
    pullRequests?: unknown[];
    issues?: unknown[];
    settingsHiddenIssueCount?: number;
    firstRefreshDone?: boolean;
    // When the server built this answer, to tell a slow one from a newer one.
    generatedAt?: string;
    // What the banner for a forge that is down reads (#7196).
    recentlyStarted?: boolean;
    sharedFailure?: import('./data/api.js').Schema<'SharedFailure'>;
    // Why no hook can be created while the public address stays as it is
    // (#4682).
    webhookOriginProblem?: string;
  }
> & {
  // The schema doesn't list this one yet (#5207).
  hideDependencyDashboard?: boolean;
};

class DashboardRead {
  state = $state<'pending' | 'answered' | 'failed'>('pending');
  // Never changed in place: a new answer replaces it, and so does a page that
  // saved something (RepositoriesSection), since a write to a row of it reaches
  // no one else. Raw, or every field a filter reads of every row goes through
  // a proxy (#8702).
  data = $state.raw<DashboardReadData | null>(null);
  status = $state(0);
  latched = $state(false);
  lastError = $state<string | null>(null);
  // The status behind `lastError`, 0 for a read that got no answer. Kept for
  // the error page's Copy (#6937); it settles nothing either.
  lastErrorStatus = $state(0);
  // The dashboard's X-Request-Id on that answer, when it had one (#6937).
  lastErrorRequestId = $state<string | undefined>(undefined);
}

export const dashboardRead = new DashboardRead();

// The layout owns the read; it registers how to run it again so a page's Retry
// button can ask for one.
let rereader: (() => void) | null = null;

export function setDashboardRereader(fn: (() => void) | null) {
  rereader = fn;
}

export function retryDashboardRead() {
  // A latched failure ignores every later answer, so let this one decide.
  if (dashboardRead.state === 'failed') {
    dashboardRead.state = 'pending';
    dashboardRead.latched = false;
  }
  rereader?.();
}

export function resetDashboardRead() {
  dashboardRead.state = 'pending';
  dashboardRead.data = null;
  dashboardRead.status = 0;
  dashboardRead.latched = false;
  dashboardRead.lastError = null;
  dashboardRead.lastErrorStatus = 0;
  dashboardRead.lastErrorRequestId = undefined;
}

// A move to another page. What the last answer said is what the next page draws
// at once, and the next answer only replaces it, so Branches and Insights show
// no loading state for a read the browser already holds. Nothing held, or a
// latched failure, starts over as a cold load does.
export function renewDashboardRead() {
  if (dashboardRead.state === 'answered') {
    dashboardRead.lastError = null;
    return;
  }
  resetDashboardRead();
}

// An answer older than the one held is a slow read that lost the race with a
// newer one. A time that can't be read counts as newer, so nothing is dropped
// over it.
function olderThanHeld(data: DashboardReadData): boolean {
  const held = dashboardRead.data?.generatedAt;
  if (!held || !data.generatedAt) return false;
  const a = Date.parse(data.generatedAt);
  const b = Date.parse(held);
  return !Number.isNaN(a) && !Number.isNaN(b) && a < b;
}

export function settleDashboardRead(
  data: DashboardReadData | null,
  status = 0,
  error: string | null = null,
  requestId?: string,
) {
  // A latched failure waits for a retry; a latched answer keeps following.
  if (dashboardRead.latched && (!data || dashboardRead.state === 'failed'))
    return;
  if (data) {
    if (olderThanHeld(data)) return;
    // A connected forge's rows can come before its first health entry (#8921).
    registerForgeCapabilities(data.connectedForges);
    registerForgeCapabilities(data.forges);
    dashboardRead.data = data;
    dashboardRead.status = 200;
    dashboardRead.state = 'answered';
    dashboardRead.lastError = null;
    dashboardRead.latched ||= data.firstRefreshDone !== false;
    return;
  }
  if (status !== 401) {
    dashboardRead.lastError = error;
    dashboardRead.lastErrorStatus = status;
    dashboardRead.lastErrorRequestId = requestId;
  }
  if (status < 400 || status >= 500) return;
  dashboardRead.data = null;
  dashboardRead.status = status;
  dashboardRead.state = 'failed';
  dashboardRead.latched = true;
}

// A read the server answered with an error status: what the banner says, and
// the dashboard's X-Request-Id off the answer for the error page's Copy (#6937).
export function settleFailedRead(res: Response) {
  const failed = failedRead(res);
  settleDashboardRead(null, failed.status, failed.message, failed.requestId);
}
