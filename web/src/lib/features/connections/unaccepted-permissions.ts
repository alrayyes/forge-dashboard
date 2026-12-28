// What the accounts the board reads have not accepted yet, from
// GET /api/v1/connections/github/app/unaccepted, and the words for it on the
// Branches page and in its alerts dialog (#8044).

import type { Schema } from '#lib/data/api.js';

export type UnacceptedAccount = Schema<'GitHubAppUnacceptedAccount'>;

const LABELS: Record<string, string> = {
  organization_administration: 'Organization administration',
  organization_personal_access_tokens: 'Personal access tokens (organization)',
  organization_plan: 'Organization plan',
  repository_advisories: 'Repository security advisories',
  secret_scanning_alerts: 'Secret scanning alerts',
  security_events: 'Code scanning alerts',
  vulnerability_alerts: 'Dependabot alerts',
};

const labelOf = (name: string) => {
  const spaced = name.replaceAll('_', ' ');
  return LABELS[name] ?? spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

// The account may already read deployments, so a write is said as one.
const wanted = ({
  name,
  required,
}: UnacceptedAccount['permissions'][number]) =>
  name === 'deployments' && required === 'write'
    ? `${labelOf(name)} (write)`
    : labelOf(name);

// The words around the account's name in the notice.
export function permissionsIntro({ permissions }: UnacceptedAccount) {
  const kind = permissions.every((p) => p.required === 'read')
    ? 'read-only '
    : '';
  const these =
    permissions.length === 1
      ? `this ${kind}permission`
      : `these ${kind}permissions`;
  return {
    lead: `hasn't accepted ${these}:`,
    list: `${permissions.map(wanted).join(', ')}.`,
  };
}

// The permissions behind the alerts the dialog lists beside the advisories.
const ALERTS: [string, string][] = [
  ['secret_scanning_alerts', 'leaked secrets'],
  ['security_events', 'code scanning'],
  ['repository_advisories', 'reports'],
];

const list = (words: string[]) =>
  words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

// Why the dialog's list may be short, or null when nothing it lists is missing.
export function dialogNote(account: UnacceptedAccount | undefined) {
  if (!account) return null;
  const missing = ALERTS.filter(([name]) =>
    account.permissions.some((p) => p.name === name),
  ).map(([, words]) => words);
  if (missing.length === 0) return null;
  if (missing.length === ALERTS.length) {
    return `Only dependency advisories are listed. ${account.account} hasn't accepted the permissions for ${list(missing)}.`;
  }
  const these = missing.length === 1 ? 'permission' : 'permissions';
  return `${account.account} hasn't accepted the ${these} for ${list(missing)}, so those alerts aren't listed.`;
}

export function accountFor(
  accounts: readonly UnacceptedAccount[],
  forge: string,
  fullName: string,
) {
  const owner = fullName.split('/')[0]?.toLowerCase();
  return accounts.find(
    (a) => a.forge === forge && a.account.toLowerCase() === owner,
  );
}

// Where the permissions are accepted, or the help page when that is unknown.
export const acceptHref = (account: UnacceptedAccount) =>
  account.url || '/help/set-the-github-app-permissions';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const DISMISSED = 'fd-permissions-dismissed';

// Changes with what is left to accept, so a new permission is said again.
export const noticeKey = (a: UnacceptedAccount) =>
  `${a.forge}/${a.account}:${a.permissions
    // A read is its name alone, as it was before levels were told apart.
    .map((p) => (p.required === 'write' ? `${p.name}:write` : p.name))
    .sort()
    .join(',')}`;

export function dismissedNotices(store: Store | undefined): string[] {
  try {
    const held = JSON.parse(store?.getItem(DISMISSED) ?? '[]');
    return Array.isArray(held) ? held : [];
  } catch {
    return [];
  }
}

export function dismissNotice(
  account: UnacceptedAccount,
  store: Store | undefined,
) {
  try {
    store?.setItem(
      DISMISSED,
      JSON.stringify([...dismissedNotices(store), noticeKey(account)]),
    );
  } catch {
    // Storage refused: the notice comes back on the next visit.
  }
}

// An empty list when it can't be read: the notice is extra, never an error.
export async function readUnaccepted(
  get: (url: string, init?: RequestInit) => Promise<Response> = (url, init) =>
    fetch(url, init),
): Promise<UnacceptedAccount[]> {
  try {
    const res = await get('/api/v1/connections/github/app/unaccepted', {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const { accounts } = (await res.json()) as Schema<'GitHubAppUnaccepted'>;
    return Array.isArray(accounts) ? accounts : [];
  } catch {
    return [];
  }
}
