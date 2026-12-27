import { keptSnapshot } from '../kept-snapshot.svelte';
import { clearNavCountsHint } from '../nav-counts-hint';
import { allowLeaving } from '../settings-leave';

// Going to the sign-in page and coming back from it. Where to return travels as
// ?next=, which anyone can write into a link, so it is only ever rebuilt from a
// page named here (OWASP, Unvalidated Redirects and Forwards).

const SIGN_IN = '/login.html';

// The pages behind a session, with the name the sign-in card calls each. The
// front page has none: going there is what happens anyway.
const PAGES = new Map<string, string | null>([
  ['/', null],
  ['/pull-requests.html', 'Pull requests'],
  ['/releases.html', 'Releases'],
  ['/bots.html', 'Bots'],
  ['/issues.html', 'Issues'],
  ['/insights.html', 'Insights'],
  ['/needs-you.html', 'Needs you'],
  ['/milestones.html', 'Milestones'],
  ['/audit-log.html', 'Audit log'],
  ['/settings.html', 'Settings'],
  ['/account', 'Account'],
  ['/account.html', 'Account'],
  ['/changelog.html', 'Release history'],
  ['/setup', 'board setup'],
  ['/setup.html', 'board setup'],
]);

/** The page to open after signing in: `next` rebuilt, or the front page. */
export function returnPath(next: string | null, origin: string): string {
  if (!next?.startsWith('/') || next.startsWith('//')) return '/';
  let url: URL;
  try {
    url = new URL(next, origin);
  } catch {
    // `/\` and the like read as a host that isn't one.
    return '/';
  }
  if (url.origin !== origin || !PAGES.has(url.pathname)) return '/';
  // The one section carried over: where a forge connect ends.
  const section =
    url.pathname === '/settings.html' && url.hash === '#connections'
      ? url.hash
      : '';
  return url.pathname + url.search + section;
}

/** What the card says about `?expired=`, or null. */
export function expiredNotice(expired: string | null): string | null {
  return expired === 'connect'
    ? 'Your session ended before the connection was saved. Sign in and try again.'
    : null;
}

/** What to call the page at `path`, or null when there's nothing to say. */
export function returnPageName(path: string): string | null {
  return PAGES.get(path.split(/[?#]/)[0]) ?? null;
}

/** The sign-in address that leads back to the page at `from`. */
export function signInPath(from: {
  origin: string;
  pathname: string;
  search: string;
}): string {
  const path = returnPath(from.pathname + from.search, from.origin);
  return path === '/' ? SIGN_IN : `${SIGN_IN}?next=${encodeURIComponent(path)}`;
}

/** Opens `to` in the sign-in page's place, so back doesn't return to it. */
export function leaveSignIn(to: string): void {
  allowLeaving();
  window.location.replace(to);
}

// Set while the owner signs out, so that a read refused in the meantime doesn't
// ask to come back here.
let signingOut = false;

/** What a 401 does. */
export function goToSignIn(): void {
  keptSnapshot.forget();
  allowLeaving();
  window.location.href = signingOut ? SIGN_IN : signInPath(window.location);
}

/** Forgets that the owner is signing out. For tests, which share the module. */
export function resetSigningOut(): void {
  signingOut = false;
}

export function signOut(): void {
  signingOut = true;
  // The next visitor of this tab has no counts to be shown.
  clearNavCountsHint();
  keptSnapshot.forget();
  fetch('/api/v1/auth/logout', { method: 'POST' }).finally(() => {
    allowLeaving();
    window.location.href = SIGN_IN;
  });
}
