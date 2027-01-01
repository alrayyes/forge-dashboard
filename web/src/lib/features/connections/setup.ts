// The first-login setup page's own reading of GET /api/v1/setup. The server
// states facts (who has linked, which installations exist, how many
// repositories the board sees) and this module decides what they mean: which
// step is current, which state a row is in, whether Continue is enabled, and
// what a failure says. The facts are never turned into a verdict on the
// server, so a client that wants other wording has everything it needs.
import type { Schema } from '#lib/data/api.js';
import type { SignInForge } from './login-oauth.js';

// What a board with no owner can be set up with instead of a passkey.
export const SETUP_FORGES: SignInForge[] = [
  { forge: 'github', label: 'GitHub', icon: 'github' },
  { forge: 'forgejo', label: 'Forgejo', icon: 'forgejo' },
];
export const SETUP_LABELS = SETUP_FORGES.map((f) => f.label).join(' or ');

export type SetupInstallation = Schema<'SetupInstallation'>;
export type SetupGitHub = Schema<'SetupGitHub'>;
type SetupForgejo = Schema<'SetupForgejo'>;
export type SetupFacts = Schema<'SetupResponse'>;

// The server's error codes are an extensible enum, so a code this table has
// never heard of still earns a plain sentence. Nothing here echoes the forge's
// own text: the redirect carries a code and no more.
const ERROR_MESSAGES: Record<string, string> = {
  access_denied:
    'Linking was cancelled or denied, so nothing was saved. Start again when you are ready.',
  invalid_state:
    'That sign-in link had expired or was not started here, so nothing was saved. Start again.',
  grant_exists:
    'Forgejo still has the board’s old access, so nothing changed. Revoke the board’s access in Forgejo first, then sign in again.',
  exchange_failed:
    'The forge did not accept the sign-in, so nothing was saved. Check the Client ID and the redirect URI, then try again.',
  account_unreadable:
    'The sign-in worked but the account could not be read, so nothing was saved. Try again.',
  // Not a failure: the forge sign-in worked and the session started, but the
  // connection stored for it was rejected by the forge earlier.
  needs_reconnect:
    'You are signed in, but the forge rejected the saved connection. Use Sign in again below to reconnect it.',
  last_way_in:
    'Saving that would have left no way to sign in, so it was not saved. Add a passkey or allow another account first, then try again. A GitHub App just created for this can be deleted on GitHub.',
  save_failed:
    'Something went wrong saving the link. Nothing was saved. Try again.',
  not_connected:
    'Link your GitHub account first, then install the app. Nothing was saved.',
  installation_unverified:
    'That installation could not be matched to your account, so it was not saved. Install the app on your own account or an organization you belong to.',
  installations_unavailable:
    'Your installations could not be read from GitHub just now. Use Check again in a moment.',
  // The create-the-app redirect lands here when the board holds no app yet. The
  // same codes on Settings are worded by create-app.ts, which knows an app may
  // already be in use there.
  app_creation_failed:
    'The board could not finish creating the app, so nothing was saved here. GitHub may still have created it: check your GitHub Apps, delete it there or enter it by hand, then try again.',
  app_invalid_state:
    'That link to create the app had expired or was not started here, so nothing was saved. Start again with Create a GitHub App.',
  app_save_failed:
    'GitHub created the app but the board could not save it, so the board holds nothing. Delete the app on GitHub (its settings page has a Delete button), then start again with Create a GitHub App.',
  // The app is saved here, unlike every other code on this page.
  apply_failed:
    'The app was created and saved, but the board could not apply it yet. Reload this page in a moment: if it still asks you to set up, start again with Create a GitHub App.',
};

export const UNKNOWN_ERROR_MESSAGE =
  'Something went wrong and nothing was saved. Try again.';

export function setupErrorMessage(code: string): string {
  const known = Object.hasOwn(ERROR_MESSAGES, code)
    ? ERROR_MESSAGES[code]
    : undefined;
  return known ?? UNKNOWN_ERROR_MESSAGE;
}

export type SetupQuery = {
  // The code of a failed attempt, or "" when there was none.
  error: string;
  // An organization owner still has to approve the install request.
  installRequested: boolean;
};

export function parseSetupQuery(search: string): SetupQuery {
  const params = new URLSearchParams(search);
  return {
    error: params.get('error') ?? '',
    installRequested: params.get('install') === 'requested',
  };
}

type StepState = 'done' | 'current' | 'todo';

type InstallState = 'not-installed' | 'waiting' | 'connected' | 'suspended';

export type InstallRow = {
  key: string;
  account: string;
  state: InstallState;
  // An organization is not the signed-in account, so its icon differs.
  organization: boolean;
};

type RepoState =
  // The board has not finished a refresh, so zero means "not known yet".
  'counting' | 'none' | 'ready' | 'blocked';

export type ForgeView = {
  // GitHub has four steps (the app, linking, installing, repositories),
  // Forgejo three.
  steps: StepState[];
  // The step the person acts on next, counting from 1, or the last one when
  // everything is done.
  current: number;
  repos: RepoState;
  ready: boolean;
  // The steps still open, for the hint beside a disabled Continue.
  open: number[];
};

function repoState(
  reachedStep3: boolean,
  count: number,
  refreshed: boolean,
): RepoState {
  if (!reachedStep3) return 'blocked';
  if (count > 0) return 'ready';
  return refreshed ? 'none' : 'counting';
}

function toSteps(done: boolean[]): ForgeView['steps'] {
  const firstOpen = done.indexOf(false);
  return done.map((d, i) =>
    d ? 'done' : i === firstOpen ? 'current' : 'todo',
  );
}

function viewOf(done: boolean[], repos: RepoState): ForgeView {
  const steps = toSteps(done);
  return {
    steps,
    current: steps.indexOf('current') + 1 || steps.length,
    repos,
    ready: done.at(-1) === true,
    open: done.flatMap((d, i) => (d ? [] : [i + 1])),
  };
}

// Saved here and not suspended on GitHub, so the board can read it.
function isReadable(i: SetupInstallation): boolean {
  return i.saved && !i.suspended;
}

// The server may hold no account name for a saved installation it could not
// ask GitHub about.
export function installationName(i: SetupInstallation): string {
  return i.accountLogin || `Installation ${i.id}`;
}

// When GitHub could not be asked, a suspension is only what the server stored.
export function suspendedLabel(unavailable: boolean): string {
  return unavailable ? 'Suspended when last checked' : 'Suspended';
}

// The installations listed when a person came back from asking for an install:
// the first listing GitHub answered, or null while there is none.
export function listedInstallations(
  before: readonly number[] | null,
  gh: Pick<SetupGitHub, 'installations' | 'installationsUnavailable'>,
): readonly number[] | null {
  if (before || gh.installationsUnavailable) return before;
  return gh.installations.map((i) => i.id);
}

// Whether the notice that GitHub could not list installations is over: a read
// lists them, all saved. Any other failure stays.
export function installationsFailureOver(
  gh: Pick<SetupGitHub, 'installations' | 'installationsUnavailable'>,
  failure: string,
): boolean {
  return (
    !gh.installationsUnavailable &&
    gh.installations.every((i) => i.saved) &&
    failure === setupErrorMessage('installations_unavailable')
  );
}

// Whether an install request is still waiting on an owner. The redirect names no
// account, so the one sign of an approval is an installation the board can read
// that was not listed before.
export function awaitsApproval(
  requested: boolean,
  before: readonly number[] | null,
  gh: Pick<SetupGitHub, 'installations' | 'installationsUnavailable'>,
): boolean {
  if (!requested) return false;
  if (!before || gh.installationsUnavailable) return true;
  return !gh.installations.some((i) => isReadable(i) && !before.includes(i.id));
}

export function installRows(gh: SetupGitHub, awaiting: boolean): InstallRow[] {
  // When GitHub could not be asked, the list is what the server stored. None
  // of it is confirmed, so only a suspension gets a row.
  const shown = gh.installationsUnavailable
    ? gh.installations.filter((i) => i.suspended)
    : gh.installations;
  const rows: InstallRow[] = shown.map((i) => ({
    key: `i${i.id}`,
    account: installationName(i),
    state: i.suspended ? 'suspended' : i.saved ? 'connected' : 'not-installed',
    organization: i.accountLogin !== gh.account,
  }));
  // The signed-in account always has a row, so "Not installed" has somewhere
  // to show and Install on GitHub something to belong to. Not when GitHub
  // could not be asked, since nobody knows then.
  if (
    !gh.installationsUnavailable &&
    gh.authorized &&
    gh.account &&
    !rows.some((r) => r.account === gh.account)
  ) {
    rows.unshift({
      key: 'own',
      account: gh.account,
      state: 'not-installed',
      organization: false,
    });
  }
  // GitHub gives no name for a request still waiting on an owner, so it is
  // one row for "an organization".
  if (awaiting) {
    rows.push({
      key: 'requested',
      account: 'An organization',
      state: 'waiting',
      organization: true,
    });
  }
  return rows;
}

// Linked, with no installation anywhere and no Forgejo to read instead. A
// suspended installation has its own words, and while an owner has yet to
// approve one the page says to wait.
export function boardHasNothingToRead(
  facts: SetupFacts,
  awaiting: boolean,
): boolean {
  const gh = facts.github;
  return (
    gh.authorized &&
    !awaiting &&
    !gh.installationsUnavailable &&
    !gh.installations.some((i) => i.saved) &&
    !facts.forgejo.linked
  );
}

export function githubView(facts: SetupFacts): ForgeView {
  const gh = facts.github;
  const authorized = gh.authorized;
  const installed =
    !gh.installationsUnavailable && gh.installations.some(isReadable);
  const repos = repoState(installed, gh.repositoryCount, facts.refreshed);
  return viewOf(
    [
      // An authorized account came through an app, whoever holds it.
      gh.configured || authorized,
      authorized,
      installed,
      installed && (repos === 'ready' || repos === 'counting'),
    ],
    repos,
  );
}

export function forgejoView(facts: SetupFacts): ForgeView {
  const fj = facts.forgejo;
  const linked = fj.linked;
  const repos = repoState(linked, fj.repositoryCount, facts.refreshed);
  return viewOf(
    [linked, linked, linked && (repos === 'ready' || repos === 'counting')],
    repos,
  );
}

export type Continue = { enabled: boolean; hint: string };

function stepList(open: number[]): string {
  if (open.length === 1) return `step ${open[0]}`;
  return `steps ${open.slice(0, -1).join(', ')} and ${open.at(-1)}`;
}

function stillOpen(forge: string, open: number[]): string {
  const verb = open.length === 1 ? 'is' : 'are';
  const list = stepList(open);
  return `${list[0].toUpperCase()}${list.slice(1)} ${verb} still open for ${forge}.`;
}

// Continue shows once one forge is at its last step. Until then the page
// offers to skip, and the hint says what is left for a forge the person has
// started, or that either can wait.
export function continueState(facts: SetupFacts): Continue {
  const gh = githubView(facts);
  const fj = forgejoView(facts);
  if (gh.ready || fj.ready) return { enabled: true, hint: '' };
  const left: { text: string; steps: number }[] = [];
  if (facts.github.authorized)
    left.push({ text: stillOpen('GitHub', gh.open), steps: gh.open.length });
  if (facts.forgejo.linked)
    left.push({ text: stillOpen('Forgejo', fj.open), steps: fj.open.length });
  if (left.length === 0)
    return {
      enabled: false,
      hint: 'You can connect either one later in Settings.',
    };
  const many = left.length > 1 || left[0].steps > 1;
  return {
    enabled: false,
    hint: `${left.map((l) => l.text).join(' ')} You can finish ${many ? 'them' : 'it'} later in Settings.`,
  };
}

// The install link from the setup page says where the install started. GitHub
// hands `state` back to the App's one Setup URL, which the server reads.
export function setupInstallUrl(installUrl: string): string {
  if (!URL.canParse(installUrl)) return installUrl;
  const url = new URL(installUrl);
  url.searchParams.set('state', 'setup');
  return url.toString();
}

// Parses an answer from GET /api/v1/setup, or null when it is not one, so a
// stand-in answer never sends anybody anywhere.
export function readSetupFacts(body: unknown): SetupFacts | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Partial<SetupFacts>;
  if (!b.github || !b.forgejo || !Array.isArray(b.github.installations)) {
    return null;
  }
  return {
    github: b.github,
    forgejo: b.forgejo,
    refreshed: b.refreshed === true,
    ...(b.holding === true ? { holding: true } : {}),
  };
}

// Where the person creates the OAuth app on their own Forgejo, from the
// address they typed. Empty for anything that is not an http(s) address, so a
// link is never built from text like `javascript:`.
export function forgejoAppsUrl(instanceUrl: string): string {
  try {
    const u = new URL(instanceUrl.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}/user/settings/applications`;
  } catch {
    return '';
  }
}
