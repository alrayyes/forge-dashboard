// The way back to Settings after a sign-in or an install on a forge.
import { parseSetupQuery, setupErrorMessage } from '#lib/setup.js';
import { type TabStorage, tabStorage } from '#lib/tab-storage.js';

export type SignInReturn = {
  // The card a failure belongs to.
  forge: 'github' | 'forgejo';
  // What went wrong, or "" when nothing did.
  message: string;
  installRequested: boolean;
  // GitHub's installations could not be read. Settings can check again, so
  // the card says it, not the setup page's wording.
  installationsUnreadable: boolean;
};

// Failures of creating the app that come back to Settings with their own
// codes. app_invalid_state is not one: the state is unknown, so the board
// cannot tell where to return and sends it to the setup page. The app card says
// what each means, and the sign-in's catch-all line ("nothing was saved")
// would be wrong for apply_failed.
// A Forgejo return is not the app's, and the app card ignores it, so the
// sign-in keeps its own line there and a return never shows nothing.
export const APP_CREATION_ERRORS = [
  'app_creation_failed',
  'apply_failed',
  'app_save_failed',
];

export function parseSignInReturn(search: string): SignInReturn {
  const { error, installRequested } = parseSetupQuery(search);
  const forge = new URLSearchParams(search).get('forge');
  const installationsUnreadable = error === 'installations_unavailable';
  const leftToCard =
    installationsUnreadable ||
    (forge !== 'forgejo' && APP_CREATION_ERRORS.includes(error));
  return {
    forge: forge === 'forgejo' ? 'forgejo' : 'github',
    message: error && !leftToCard ? setupErrorMessage(error) : '',
    installRequested,
    installationsUnreadable,
  };
}

// GitHub sends a finished App install to the App's one Setup URL, which lands
// on /setup whichever page it was started from. So the browser notes that
// Settings started it, and /setup sends the person back.
const KEY = 'settings-github-install';
// Long enough to install the app, short enough that a note left behind does
// not take over a later first-run setup. Every other page also drops it.
const FRESH_MS = 30 * 60_000;

type Store = TabStorage;
// A function, because reading window.sessionStorage itself can throw.
type OpenStore = () => Store;

const session: OpenStore = () => {
  const storage = tabStorage();
  if (!storage) throw new Error('sessionStorage is not available');
  return storage;
};

export function rememberInstall(open: OpenStore = session, now = Date.now()) {
  try {
    open().setItem(KEY, String(now));
  } catch {
    // Without storage the install ends on /setup, which works too.
  }
}

export function forgetInstall(open: OpenStore = session) {
  try {
    open().removeItem(KEY);
  } catch {
    // Nothing was stored either.
  }
}

// Creating the app from /setup leaves for GitHub and comes back to /setup with
// no sign of what happened beyond the app being there, so the browser notes
// that it started and the page can say the app was saved. GitHub gives an hour
// to confirm, so a note older than twice that is not about this return.
const CREATION_KEY = 'setup-github-app-creation';
const CREATION_FRESH_MS = 2 * 60 * 60_000;

export function rememberAppCreation(
  open: OpenStore = session,
  now = Date.now(),
) {
  try {
    open().setItem(CREATION_KEY, String(now));
  } catch {
    // Without storage the page still shows the app, only without the line.
  }
}

// Read once, then dropped. True when a creation started here a short while ago.
export function takeAppCreation(
  open: OpenStore = session,
  now = Date.now(),
): boolean {
  try {
    const started = open().getItem(CREATION_KEY);
    if (started === null) return false;
    open().removeItem(CREATION_KEY);
    const age = now - Number(started);
    return age >= 0 && age <= CREATION_FRESH_MS;
  } catch {
    return false;
  }
}

// Disconnecting the last forge leaves Settings for /setup, which has to go on
// saying that GitHub did not confirm the revocation.
const REVOKE_KEY = 'github-revoke-unconfirmed';

// False when it could not be kept, so the caller says it where it is.
export function rememberRevokeUnconfirmed(open: OpenStore = session): boolean {
  try {
    open().setItem(REVOKE_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

// Read once, then dropped.
export function takeRevokeUnconfirmed(open: OpenStore = session): boolean {
  try {
    const held = open().getItem(REVOKE_KEY) !== null;
    if (held) open().removeItem(REVOKE_KEY);
    return held;
  } catch {
    return false;
  }
}

// Where /setup should send the person instead, or null. It drops the note.
export function takeInstallReturn(
  open: OpenStore = session,
  search: string = window.location.search,
  now = Date.now(),
): string | null {
  let started: string | null;
  try {
    started = open().getItem(KEY);
  } catch {
    return null;
  }
  if (started === null) return null;
  forgetInstall(open);
  const age = now - Number(started);
  if (!(age >= 0 && age <= FRESH_MS)) return null;
  const { error, installRequested } = parseSetupQuery(search);
  const query = new URLSearchParams();
  if (error) {
    query.set('error', error);
    query.set('forge', 'github');
  }
  if (installRequested) query.set('install', 'requested');
  const tail = query.size > 0 ? `?${query}` : '';
  return `/settings.html${tail}#connections`;
}

// The page reads its way back once and then drops the query, so a reload does
// not repeat an old failure. The app card mounts later, once its own facts are
// in, and would find nothing. So the query is also kept from when this module
// loaded, for the page it was loaded on.
const landed =
  typeof window === 'undefined'
    ? null
    : { path: window.location.pathname, search: window.location.search };

export function returnSearch(): string {
  if (typeof window === 'undefined') return '';
  if (window.location.search) return window.location.search;
  return landed && landed.path === window.location.pathname
    ? landed.search
    : '';
}
