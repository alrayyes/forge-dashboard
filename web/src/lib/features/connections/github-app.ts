// The GitHub App card on Settings → Connections (#5341): which app the board
// uses, and removing the one saved in the board. The server states facts
// (GET and DELETE /api/v1/connections/github/app) and this decides the
// wording. Anything it does not recognise renders nothing rather than a guess.
import type { Retyped, Schema, Unchecked } from '#lib/data/api.js';
import { hasKeyHeader } from './pem-file';
import { wayInRefusal } from './refusal';
import { type Replacement, replacementOf } from './replacement';

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const URL_PATH = '/api/v1/connections/github/app';

// A permission the board has less of than it asks for, with the level to set.
export type MissingPermission = { name: string; need: 'read' | 'write' };

// Where one installation accepts a permission; '' when there is no https link.
export type InstallationPage = {
  id: number;
  name: string;
  settingsUrl: string;
};

export type InstallationView = {
  id: number;
  // The account or organization, else the installation's ID.
  name: string;
  // Null when its permissions could not be checked.
  missing: MissingPermission[] | null;
  // The optional permissions the app has and this installation has not
  // accepted.
  optional: MissingPermission[];
  // Its settings page on GitHub; '' when unknown, or not an https link.
  settingsUrl: string;
};

export type AppView = {
  // Never empty: the name, else the slug, else the App ID.
  name: string;
  // The server gave a name or slug, so `name` is not just the App ID.
  named: boolean;
  appId: number;
  // '' when GitHub gave none.
  slug: string;
  // '' when unknown, or when it is not an https link.
  settingsUrl: string;
  // Where the app's permissions are changed; '' likewise.
  permissionsUrl: string;
  // Whether the board set the app's webhook: '' when it was never asked, or
  // the server said something this page does not know.
  webhook: 'set' | 'not_set' | '';
  // The permissions the app has less of than the board needs, optional ones
  // left out. Empty when none, or when they could not be checked.
  missing: MissingPermission[];
  // The optional permissions the app has less of, for a quiet note apart from
  // the warning. Empty when none, or when not checked.
  optionalMissing: MissingPermission[];
  // The server could check the app's permissions: false for `null`, which is
  // not the same as none missing.
  checked: boolean;
  // The installations there is something to say about: each one lacking a
  // permission, or that could not be checked.
  installations: InstallationView[];
  // Every saved installation, whether or not it lacks anything: a permission
  // the app gains is accepted on each.
  installationPages: InstallationPage[];
};

export type CardView = {
  app: AppView | null;
  // A saved app exists that this server can't open.
  unreadable: boolean;
  // The server can keep an app's secrets (it has an ENCRYPTION_KEY).
  canSave: boolean;
  // GitHub can reach the board, which instant updates need.
  publicAddress: boolean;
  // The three addresses the owner sets on GitHub when entering an app by hand,
  // from the board's configured origin. Empty when the server didn't say.
  urls: AppUrls;
  // An unfinished replacement of the saved app.
  replacement: Replacement | null;
};

export type AppUrls = { homepage: string; callback: string; setup: string };

// The type says which names a body may be read by, checked against the
// contract; the values stay unknown until checked.
const isObject = <T extends object = Record<string, unknown>>(
  v: unknown,
): v is T => typeof v === 'object' && v !== null && !Array.isArray(v);

const text = (v: unknown) => (typeof v === 'string' ? v : '');

function nameOf(name: unknown, slug: unknown, appId: number): string {
  return text(name) || text(slug) || `App ID ${appId}`;
}

// Only a link to a web page is offered, whatever the server sent.
function httpsOnly(v: unknown): string {
  const raw = text(v);
  try {
    return new URL(raw).protocol === 'https:' ? raw : '';
  } catch {
    return '';
  }
}

// One row, or null for the other kind or an entry this page can't read, which is
// skipped rather than guessed at.
function missingEntry(p: unknown, optional: boolean): MissingPermission | null {
  if (!isObject<Unchecked<'GitHubAppPermission'>>(p)) return null;
  if (p.optional !== optional) return null;
  if (typeof p.name !== 'string' || !p.name) return null;
  if (p.required !== 'read' && p.required !== 'write') return null;
  if (p.granted !== 'none' && p.granted !== 'read') return null;
  return { name: p.name, need: p.required };
}

// The permissions the app has less of than asked, the ones the board warns
// about (`optional` false) or the ones it can do without.
function missingOf(raw: unknown, optional = false): MissingPermission[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((p) => missingEntry(p, optional) ?? []);
}

const installationName = (accountLogin: unknown, id: number) =>
  text(accountLogin) || `Installation ${id}`;

function installationPagesOf(raw: unknown): InstallationPage[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((i) => {
    if (!isObject<Unchecked<'GitHubAppInstallation'>>(i)) return [];
    if (typeof i.id !== 'number') return [];
    const name = installationName(i.accountLogin, i.id);
    return [{ id: i.id, name, settingsUrl: httpsOnly(i.settingsUrl) }];
  });
}

// An installation with everything the board needs is left out, and so is an
// entry this page can't read.
function installationsOf(
  raw: unknown,
  // What the app as a whole lacks: no installation can accept that.
  appLacks: MissingPermission[],
): InstallationView[] {
  if (!Array.isArray(raw)) return [];
  // By level too: an app without write can still have a read to accept.
  const lacked = new Set(appLacks.map((p) => `${p.name}:${p.need}`));
  const appAsks = (p: MissingPermission) => !lacked.has(`${p.name}:${p.need}`);
  const out: InstallationView[] = [];
  for (const i of raw) {
    if (!isObject<Unchecked<'GitHubAppInstallation'>>(i)) continue;
    if (typeof i.id !== 'number') continue;
    const read = i.missingPermissions;
    if (read !== null && !Array.isArray(read)) continue;
    const missing = read === null ? null : missingOf(read).filter(appAsks);
    const optional = missingOf(read, true).filter(appAsks);
    if (missing?.length === 0 && optional.length === 0) continue;
    const name = installationName(i.accountLogin, i.id);
    const settingsUrl = httpsOnly(i.settingsUrl);
    out.push({ id: i.id, name, missing, optional, settingsUrl });
  }
  return out;
}

function appOf(raw: unknown): AppView | null {
  if (!isObject<Unchecked<'GitHubApp'>>(raw) || typeof raw.appId !== 'number')
    return null;
  const missing = missingOf(raw.missingPermissions);
  const optionalMissing = missingOf(raw.missingPermissions, true);
  return {
    name: nameOf(raw.name, raw.slug, raw.appId),
    named: text(raw.name) !== '' || text(raw.slug) !== '',
    appId: raw.appId,
    slug: text(raw.slug),
    settingsUrl: httpsOnly(raw.settingsUrl),
    permissionsUrl: httpsOnly(raw.permissionsUrl),
    webhook:
      raw.webhook === 'set' || raw.webhook === 'not_set' ? raw.webhook : '',
    missing,
    optionalMissing,
    checked: Array.isArray(raw.missingPermissions),
    installations: installationsOf(raw.installations, [
      ...missing,
      ...optionalMissing,
    ]),
    installationPages: installationPagesOf(raw.installations),
  };
}

// Each permission under the name GitHub's own settings page gives it, and what
// the board uses it for.
const PERMISSIONS: Record<string, { label: string; gives: string }> = {
  contents: {
    label: 'Contents',
    gives: 'Merge pull requests and update branches',
  },
  issues: { label: 'Issues', gives: 'Close, reopen and comment on issues' },
  pull_requests: {
    label: 'Pull requests',
    gives: 'Merge and close pull requests',
  },
  repository_hooks: { label: 'Webhooks', gives: 'Instant updates' },
  actions: { label: 'Actions', gives: 'See, start, rerun and cancel runs' },
  workflows: {
    label: 'Workflows',
    gives: 'Update a branch that changes workflow files',
  },
  checks: { label: 'Checks', gives: 'Check results' },
  statuses: {
    label: 'Commit statuses',
    gives: 'Check results from other services',
  },
  administration: {
    label: 'Administration',
    gives: 'Branch protection and required checks',
  },
  vulnerability_alerts: {
    label: 'Dependabot alerts',
    gives: 'Security alerts on the Branches page',
  },
  secret_scanning_alerts: {
    label: 'Secret scanning alerts',
    gives: 'Leaked secrets under Needs you',
  },
  repository_advisories: {
    label: 'Repository security advisories',
    gives: 'Vulnerability reports under Needs you',
  },
  security_events: {
    label: 'Code scanning alerts',
    gives: 'Code scanning findings',
  },
  deployments: {
    label: 'Deployments',
    gives: 'What was deployed, and failed deployments',
  },
  organization_administration: {
    label: 'Organization administration',
    gives: 'Included Actions use on Insights',
  },
  organization_personal_access_tokens: {
    label: 'Personal access tokens (organization)',
    gives: 'Expiring access tokens under Needs you',
  },
  organization_plan: {
    label: 'Organization plan',
    gives: "The organization's plan, for what is left of that use",
  },
  plan: {
    label: 'Plan (account permission)',
    gives: 'Included Actions use of your own account on Insights',
  },
  metadata: { label: 'Metadata', gives: 'The list of your repositories' },
};

// A permission this page does not know is said as words, with no claim about
// what it is for.
export function permissionInfo(
  name: string,
  need?: MissingPermission['need'],
): { label: string; gives: string } {
  // Reading deployments and approving them are turned on apart.
  if (name === 'deployments' && need === 'write') {
    return { label: 'Deployments', gives: 'Approve waiting deployments' };
  }
  const words = name.replace(/_/g, ' ');
  return (
    PERMISSIONS[name] ?? {
      label: words.charAt(0).toUpperCase() + words.slice(1),
      gives: '',
    }
  );
}

// One thing to set on GitHub's permissions page, in that page's own words.
export type PermissionSetting = {
  key: string;
  section: 'Repository' | 'Organization' | 'Account';
  label: string;
  level: 'Read-only' | 'Read and write';
};

function sectionOf(name: string): PermissionSetting['section'] {
  if (name === 'plan') return 'Account';
  return name === 'members' || name.startsWith('organization_')
    ? 'Organization'
    : 'Repository';
}

// The names that differ from the row's, which has to say what the section
// otherwise says.
const SECTION_LABELS: Record<string, string> = {
  plan: 'Plan',
  organization_administration: 'Administration',
  organization_personal_access_tokens: 'Personal access tokens',
};

// The steps for turning permissions on. Repository and organization ones are
// then accepted on each installation; the account one is granted by the person,
// by linking GitHub again.
export function permissionSteps(items: MissingPermission[]): {
  set: PermissionSetting[];
  accept: boolean;
  relink: boolean;
} {
  const set = items.map(
    ({ name, need }): PermissionSetting => ({
      key: `${name}:${need}`,
      section: sectionOf(name),
      label: SECTION_LABELS[name] ?? permissionInfo(name, need).label,
      level: need === 'write' ? 'Read and write' : 'Read-only',
    }),
  );
  return {
    set,
    accept: set.some((s) => s.section !== 'Account'),
    relink: set.some((s) => s.section === 'Account'),
  };
}

// What to announce after Check again: whether the app, and each installation
// of it, now has what the board needs. Said as a fact, never as a verdict on
// the app.
export function recheckNotice(app: {
  missing: MissingPermission[];
  checked: boolean;
  installations: InstallationView[];
}): string {
  const checked = 'Checked again.';
  if (!app.checked) {
    return `${checked} GitHub could not be asked, so the app's permissions are unknown.`;
  }
  if (app.missing.length > 0) {
    const n = app.missing.length;
    return `${checked} The app still lacks ${n} permission${n === 1 ? '' : 's'} the board needs.`;
  }
  if (app.installations.some((i) => i.missing === null || i.missing.length)) {
    return `${checked} An installation still lacks a permission the board needs.`;
  }
  return `${checked} The app has every permission the board needs.`;
}

// Why GitHub did not take the webhook, as the server's fixed category. '' when
// there is none to give, such as after a reload.
export type WebhookFailure =
  '' | 'bad_credentials' | 'not_found' | 'unavailable' | 'network' | 'other';

// A value this page does not know reads as 'other'; a non-string as none.
function webhookFailureOf(value: unknown): WebhookFailure {
  if (typeof value !== 'string' || value === '') return '';
  switch (value) {
    case 'bad_credentials':
    case 'not_found':
    case 'unavailable':
    case 'network':
      return value;
    default:
      return 'other';
  }
}

// The reason in plain words and what to check. Fixed text: nothing GitHub said
// is shown.
const WEBHOOK_REASON: Record<Exclude<WebhookFailure, ''>, string> = {
  bad_credentials:
    "GitHub did not accept the app's private key. Check that the App ID and the private key belong to the same app, and that the key was not deleted on GitHub.",
  not_found:
    'GitHub could not find this app, or would not let it change its webhook. Check the App ID, and that the app still exists on GitHub.',
  unavailable:
    'GitHub had a problem on its side. Wait a few minutes, then try again.',
  network:
    "The board could not reach GitHub. Check the board's network connection, then try again.",
  other:
    "GitHub refused the change. Check the app's settings on GitHub, then try again.",
};

// What to say about the app's webhook, or null when there is nothing to say
// (never asked). `retry` is whether entering the app again can fix it.
// `failure` is why it failed just now, when the server said.
export function webhookNotice(
  app: AppView,
  publicAddress: boolean,
  failure: WebhookFailure = '',
): { text: string; retry: boolean } | null {
  if (app.webhook === 'set') {
    return {
      text: "Instant updates are on. GitHub tells the board about changes as they happen. If they don't arrive, check that the webhook is switched on (Active) in the app's settings on GitHub.",
      retry: false,
    };
  }
  if (app.webhook !== 'not_set') return null;
  if (!publicAddress) {
    return {
      text: "The webhook could not be set, because GitHub can't reach this board's address. The board checks for changes on its own schedule instead. Everything else still works.",
      retry: false,
    };
  }
  const why = failure ? ` ${WEBHOOK_REASON[failure]}` : '';
  return {
    text: `The webhook could not be set, so instant updates are off.${why} The board checks for changes on its own schedule instead, and everything else still works. You can try again.`,
    retry: true,
  };
}

// What to draw from a GitHubAppStatus, or null when it is not one.
export function viewOf(body: unknown): CardView | null {
  if (!isObject<Unchecked<'GitHubAppStatus'>>(body)) return null;
  if (typeof body.savedUnreadable !== 'boolean') return null;
  if (body.app !== null && !isObject(body.app)) return null;
  const app = body.app === null ? null : appOf(body.app);
  // An app that is there but has no ID is not one to show.
  if (body.app !== null && app === null) return null;
  return {
    app,
    unreadable: body.savedUnreadable,
    canSave: body.canSave === true,
    publicAddress: body.publicAddress === true,
    urls: urlsOf(body.urls),
    replacement: replacementOf(body.replacement),
  };
}

function urlsOf(v: unknown): AppUrls {
  const u: Partial<Record<keyof Schema<'GitHubAppStatus'>['urls'], unknown>> =
    isObject(v) ? v : {};
  return {
    homepage: text(u.homepage),
    callback: text(u.callback),
    setup: text(u.setup),
  };
}

export type ReadResult =
  | { kind: 'read'; view: CardView }
  | { kind: 'failed' }
  | { kind: 'signed-out' };

export async function readGitHubApp(
  fetcher: Fetcher = fetch,
): Promise<ReadResult> {
  try {
    const res = await fetcher(URL_PATH, {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401) return { kind: 'signed-out' };
    if (!res.ok) return { kind: 'failed' };
    const view = viewOf(await res.json());
    return view ? { kind: 'read', view } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

// What happened to the sign-in the removed app had granted. 'not-tried' covers
// a null and any value this page does not know.
export type Revocation = 'revoked' | 'not-revoked' | 'not-tried';

export type RemoveResult =
  | {
      kind: 'removed';
      view: CardView;
      signInRemoved: boolean;
      revoked: Revocation;
    }
  | { kind: 'failed'; message: string }
  | { kind: 'signed-out' };

function revocationOf(revoked: unknown): Revocation {
  if (revoked === true) return 'revoked';
  return revoked === false ? 'not-revoked' : 'not-tried';
}

// What a removal or a save answers with, or null when the body is not one.
function changeOf(
  body: unknown,
): { view: CardView; signInRemoved: boolean; revoked: Revocation } | null {
  if (!isObject<Unchecked<'GitHubAppChange'>>(body)) return null;
  const view = viewOf(body.status);
  if (!view) return null;
  return {
    view,
    signInRemoved: body.signInRemoved === true,
    revoked: revocationOf(body.revoked),
  };
}

// No timeout of its own, as disconnecting has none: giving up would not stop
// the server.
export async function removeGitHubApp(
  fetcher: Fetcher = fetch,
): Promise<RemoveResult> {
  let res: Response | null = null;
  try {
    res = await fetcher(URL_PATH, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
  } catch {
    // The answer was lost, which says nothing about what the server did.
  }
  if (res?.status === 401) return { kind: 'signed-out' };
  if (res?.ok) {
    const change = changeOf(await res.json().catch(() => null));
    if (change) return { kind: 'removed', ...change };
  }
  const reason = wayInRefusal(await res?.json().catch(() => null));
  if (reason !== null) {
    return { kind: 'failed', message: `Not removed: ${reason}.` };
  }
  const refused =
    res !== null && res.status >= 400 && ![502, 503, 504].includes(res.status);
  return {
    kind: 'failed',
    message: refused
      ? 'Could not remove the saved app. Try again.'
      : 'It is unknown whether the saved app was removed. Reload the page to see.',
  };
}

// What became of the sign-in of the app that was replaced or removed, or ''
// when none was linked.
export function signInSentence(result: {
  signInRemoved: boolean;
  revoked: Revocation;
}): string {
  if (!result.signInRemoved) return '';
  const signIn = 'The GitHub sign-in it was linked to was removed';
  if (result.revoked === 'revoked') {
    return `${signIn}, and GitHub revoked its access.`;
  }
  if (result.revoked === 'not-revoked') {
    return `${signIn}, but GitHub did not confirm it revoked the access. Revoke it in your GitHub settings.`;
  }
  return `${signIn}. GitHub was not asked to revoke the access, so revoke it in your GitHub settings.`;
}

// The line announced after a removal. The sign-in is mentioned only when one
// was linked and removed.
export function removedNotice(result: {
  signInRemoved: boolean;
  revoked: Revocation;
}): string {
  return ['Removed the saved app.', signInSentence(result)]
    .filter(Boolean)
    .join(' ');
}

export type Confirmation = {
  heading: string;
  paragraphs: string[];
  confirm: string;
  busy: string;
};

// What removing the saved app loses and keeps. The name is null when the saved
// app can't be opened, so it has none to give.
export type RemoveTarget = { name: string | null };

export function removeConfirmation(app: RemoveTarget): Confirmation {
  const stays = app.name
    ? `${app.name} stays on GitHub, installed. Delete it there if you no longer want it.`
    : 'The app stays on GitHub, installed. Delete it there if you no longer want it.';
  return {
    heading: app.name ? `Remove ${app.name}?` : 'Remove the saved app?',
    paragraphs: [
      `The board forgets the ${app.name ? 'app' : 'saved app'}, including its secrets, and has no GitHub App until you add one.`,
      'The change applies at once.',
      stays,
    ],
    confirm: 'Confirm removal',
    busy: 'Removing…',
  };
}

// What moving off the app loses and keeps (#5341). The same App ID, entered on
// the next screen, is Replace secret or key and keeps the sign-in; a different
// one ends it (ApplyGitHubApp).
export function differentAppConfirmation(name: string): Confirmation {
  return {
    heading: `Use a different app instead of ${name}?`,
    paragraphs: [
      'Nothing changes until the new app is created or saved. Cancelling on the next screen keeps this one.',
      `When the new app is saved, the board forgets this app and its secrets, and your sign-in and installations for it. You connect and install again.`,
      `${name} stays on GitHub, installed. Delete it there if you no longer want it.`,
    ],
    confirm: 'Continue',
    busy: 'Continue',
  };
}

// Saving an app entered by hand (#5338). The form holds text; the server's
// limits are the OpenAPI ones (GitHubAppInput).
export type AppFields = Retyped<
  'GitHubAppInput',
  {
    // Undefined when the form doesn't ask for it: GitHub says it (#8409).
    appId: string | undefined;
    clientId: string;
    clientSecret: string;
    privateKey: string;
    // Ask the board to set the app's webhook on GitHub. Off unless ticked.
    webhook: boolean;
  }
>;
export type AppField = Exclude<keyof AppFields, 'webhook'>;
const APP_FIELDS: readonly AppField[] = [
  'appId',
  'clientId',
  'clientSecret',
  'privateKey',
];

// The names the form shows, for the API's field names.
const LABELS: Record<AppField, string> = {
  appId: 'App ID',
  clientId: 'Client ID',
  clientSecret: 'Client secret',
  privateKey: 'Private key',
};

// A server message may name a field by its API name; the page says it by its
// label.
function labelled(message: string): string {
  return message.replace(
    /\b(appId|clientId|clientSecret|privateKey)\b/g,
    (name) => LABELS[name as AppField],
  );
}

const isField = (v: unknown): v is AppField =>
  APP_FIELDS.includes(v as AppField);

// What is wrong with the form before anything is sent, per field. GitHub's own
// answer settles the rest (a key that is not this app's, a wrong Client ID).
export function appFormProblems(
  f: AppFields,
): Partial<Record<AppField, string>> {
  const problems: Partial<Record<AppField, string>> = {};
  const appId = f.appId?.trim();
  if (appId === undefined) {
    // Not asked for.
  } else if (!appId) problems.appId = 'Enter the App ID.';
  else if (
    !/^\d+$/.test(appId) ||
    !Number.isSafeInteger(Number(appId)) ||
    Number(appId) < 1
  ) {
    problems.appId =
      'The App ID is a whole number, such as 123456. The Client ID goes in its own field.';
  }
  const clientId = f.clientId.trim();
  if (!clientId) problems.clientId = 'Enter the Client ID.';
  else if (clientId === appId) {
    problems.clientId =
      'That is the App ID. The Client ID is a different value, such as Iv1.abc123.';
  } else if (clientId.length > 255)
    problems.clientId = 'The Client ID is too long.';
  const secret = f.clientSecret.trim();
  if (!secret) problems.clientSecret = 'Enter the client secret.';
  else if (secret.length > 1024)
    problems.clientSecret = 'The client secret is too long.';
  const key = f.privateKey.trim();
  if (!key) problems.privateKey = 'Paste the private key.';
  else if (!hasKeyHeader(key)) {
    problems.privateKey =
      "Paste the text of the .pem file, starting with -----BEGIN, not the file's name.";
  } else if (key.length > 16384)
    problems.privateKey = 'The private key is too long.';
  return problems;
}

// The request body for a form that has no problems.
// With an App ID, `webhook` is sent only when ticked: left out, nothing changes
// on GitHub. Without one the server reads "left out" as yes, so it is said.
export function appBody(f: AppFields) {
  // The generated type requires `webhook`, which has a default.
  const body: Omit<Schema<'GitHubAppInput'>, 'webhook'> &
    Partial<Pick<Schema<'GitHubAppInput'>, 'webhook'>> = {
    clientId: f.clientId.trim(),
    clientSecret: f.clientSecret.trim(),
    privateKey: f.privateKey.trim(),
  };
  if (f.appId !== undefined) body.appId = Number(f.appId.trim());
  if (f.webhook || f.appId === undefined) body.webhook = f.webhook;
  return body;
}

export type SaveResult =
  | {
      kind: 'saved';
      view: CardView;
      signInRemoved: boolean;
      revoked: Revocation;
      webhookFailure: WebhookFailure;
    }
  // The server refused the content; `field` is the input to mark, or null.
  | { kind: 'invalid'; field: AppField | null; message: string }
  // `applied` is whether the change may already be in effect.
  | { kind: 'failed'; message: string; applied: boolean }
  | { kind: 'signed-out' };

const NOTHING = 'Nothing was saved.';

// No timeout of its own: the server asks GitHub, and giving up would not stop
// it. The body is never logged or put in a message.
export async function saveGitHubApp(
  f: AppFields,
  fetcher: Fetcher = fetch,
): Promise<SaveResult> {
  let res: Response | null = null;
  try {
    res = await fetcher(URL_PATH, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      credentials: 'same-origin',
      body: JSON.stringify(appBody(f)),
    });
  } catch {
    // The answer was lost, which says nothing about what the server did.
  }
  if (res?.status === 401) return { kind: 'signed-out' };
  const body: unknown = res ? await res.json().catch(() => null) : null;
  const change = res?.ok ? changeOf(body) : null;
  if (change) {
    return {
      kind: 'saved',
      ...change,
      webhookFailure: webhookFailureOf(
        isObject<Unchecked<'GitHubAppChange'>>(body) ? body.webhookFailure : '',
      ),
    };
  }
  return saveFailure(res?.status, body);
}

// Why a save did not answer with the new state. `status` is undefined when the
// answer was lost.
function saveFailure(status: number | undefined, body: unknown): SaveResult {
  const reason = wayInRefusal(body);
  if (reason !== null) {
    return {
      kind: 'failed',
      applied: false,
      message: `Nothing was saved: ${reason}.`,
    };
  }
  if (status === 400) {
    const refusal: Unchecked<'Error'> = isObject(body) ? body : {};
    const message = text(refusal.error);
    return {
      kind: 'invalid',
      field: isField(refusal.field) ? refusal.field : null,
      message:
        labelled(message) ||
        `The server did not accept these details. ${NOTHING}`,
    };
  }
  if (status === 409) {
    return {
      kind: 'failed',
      applied: false,
      message: `This server has no encryption key, so the app's secrets can't be stored. ${NOTHING}`,
    };
  }
  if (status === 502) {
    return {
      kind: 'failed',
      applied: false,
      message: `GitHub could not be reached, so the app was not checked. ${NOTHING} Try again.`,
    };
  }
  if (status !== undefined && status >= 400 && status < 500 && status !== 408) {
    return {
      kind: 'failed',
      applied: false,
      message: `The server refused this change. ${NOTHING}`,
    };
  }
  return {
    kind: 'failed',
    applied: true,
    message:
      'The app may already be saved and in effect. Check the app shown above, reload the page if it is not there, and save again if needed.',
  };
}

// The line announced after a save. GitHub can't check the client secret, so a
// wrong one is only found at sign-in, and this says so.
export function savedNotice(
  name: string,
  result: { signInRemoved: boolean; revoked: Revocation },
  held = false,
): string {
  return [
    // A held app is saved only when the sign-in that claims the board ends.
    held ? `Saved ${name}.` : `Saved ${name}. It is in effect now.`,
    signInSentence(result),
    "GitHub can't check the client secret, so a wrong one only shows when you sign in.",
  ]
    .filter(Boolean)
    .join(' ');
}
