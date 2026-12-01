// What Settings says about each forge's connection, read from the facts in
// GET /api/v1/settings and GET /api/v1/setup. The server states facts and
// this decides the wording, as #lib/setup.ts does for the setup page.
import type { Schema } from '#lib/data/api.js';
import { installationName, type SetupInstallation } from '#lib/setup.js';

type Settings = Schema<'SettingsResponse'>;

export type ConnectionStatus = { connected: boolean; text: string };

function signedOut(saved: string): ConnectionStatus {
  return {
    connected: false,
    text: saved ? `Not signed in. Using a saved ${saved}.` : 'Not connected.',
  };
}

export function githubStatus(
  settings: Pick<
    Settings,
    | 'githubOAuthConnected'
    | 'githubLogin'
    | 'githubTokenSet'
    | 'githubAppInstallationId'
  >,
  setupAccount: string,
): ConnectionStatus {
  if (settings.githubOAuthConnected) {
    // githubLogin is empty when GitHub could not be asked just now.
    const account = settings.githubLogin || setupAccount;
    return {
      connected: true,
      text: account ? `Connected as ${account}` : 'Connected',
    };
  }
  // An installation takes precedence over a token, so it is the one named.
  if (settings.githubAppInstallationId)
    return signedOut('GitHub App installation');
  return signedOut(settings.githubTokenSet ? 'token' : '');
}

function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

export function forgejoStatus(
  settings: Pick<
    Settings,
    | 'forgejoOAuthConnected'
    | 'forgejoUsername'
    | 'forgejoUrl'
    | 'forgejoTokenSet'
  >,
): ConnectionStatus {
  if (!settings.forgejoOAuthConnected)
    return signedOut(settings.forgejoTokenSet ? 'token' : '');
  const as = settings.forgejoUsername ? ` as ${settings.forgejoUsername}` : '';
  const on = settings.forgejoUrl ? ` on ${hostOf(settings.forgejoUrl)}` : '';
  return { connected: true, text: `Connected${as}${on}` };
}

export type Forge = 'github' | 'forgejo';

export const FORGE_NAMES = { github: 'GitHub', forgejo: 'Forgejo' } as const;

// What the server holds about each forge's connection.
export type SavedConnection = Pick<
  Settings,
  | 'githubOAuthConnected'
  | 'githubTokenSet'
  | 'githubAppInstallationId'
  | 'githubUsername'
  | 'forgejoOAuthConnected'
  | 'forgejoTokenSet'
  | 'forgejoUsername'
  | 'forgejoUrl'
>;

// Whether disconnecting this forge would remove anything.
export function hasSaved(forge: Forge, s: SavedConnection): boolean {
  if (forge === 'github')
    return Boolean(
      s.githubOAuthConnected ||
        s.githubTokenSet ||
        s.githubAppInstallationId ||
        s.githubUsername,
    );
  return Boolean(
    s.forgejoOAuthConnected ||
      s.forgejoTokenSet ||
      s.forgejoUsername ||
      s.forgejoUrl,
  );
}

const LAST_FORGE =
  'If this leaves the board with nothing to read, the setup page opens.';

// The paragraphs a person reads before confirming a disconnect.
export function disconnectConfirmation(
  forge: Forge,
  s: SavedConnection,
): string[] {
  const signedIn =
    forge === 'github' ? s.githubOAuthConnected : s.forgejoOAuthConnected;
  const account = signedIn ? 'the linked account, ' : '';
  if (forge === 'github')
    return [
      `This removes from Forge Board: ${account}the saved installation ID, any saved token and the saved username. The App stays installed on GitHub. ${LAST_FORGE}`,
    ];
  const host = s.forgejoUrl ? hostOf(s.forgejoUrl) : 'your Forgejo';
  return [
    `This removes from Forge Board: ${account}the instance address, the Client ID you entered to connect, any saved token and the saved username. Webhooks on ${host} stay. ${LAST_FORGE}`,
    `Forge Board cannot revoke access on ${host}. The grant stays there until you remove it under Settings, Applications.`,
  ];
}

export type InstallAccount = { id: number; account: string };

export type GitHubInstall = {
  state:
    | 'installed'
    | 'suspended'
    | 'waiting'
    | 'not-installed'
    | 'unavailable';
  // The saved installations GitHub confirmed and has not suspended.
  accounts: InstallAccount[];
  // The suspended ones, as last stored when GitHub could not be asked.
  suspended: InstallAccount[];
  // The App's page on GitHub, "" when the server has none to give.
  url: string;
};

const asAccount = (i: SetupInstallation): InstallAccount => ({
  id: i.id,
  account: installationName(i),
});

// Where the GitHub App is installed. Settings shows one installation; picking
// among several stays with #4588.
export function githubInstall(
  github: Pick<
    Schema<'SetupGitHub'>,
    'installUrl' | 'installations' | 'installationsUnavailable'
  >,
  installRequested: boolean,
): GitHubInstall {
  const suspended = github.installations
    .filter((i) => i.suspended)
    .map(asAccount);
  const url = github.installUrl;
  // The list then holds what the server stored, which confirms no install.
  if (github.installationsUnavailable)
    return { state: 'unavailable', accounts: [], suspended, url };
  const accounts = github.installations
    .filter((i) => i.saved && !i.suspended)
    .map(asAccount);
  const without = () => {
    if (installRequested) return 'waiting';
    return suspended.length > 0 ? 'suspended' : 'not-installed';
  };
  return {
    state: accounts.length > 0 ? 'installed' : without(),
    accounts,
    suspended,
    url,
  };
}

// As the server's strings.TrimSuffix: one slash at most.
const trimSlash = (address: string) => address.replace(/\/$/, '');

// The server drops a pasted Forgejo token when a sign-in finishes on another
// instance than the one saved with it (saveForgejoLink and sameInstance in
// internal/api/connections.go, and Begin in internal/oauth/forgejo.go). It
// compares text: one slash comes off the typed address when the sign-in
// starts, then one off each side. Host case, scheme and port all count.
function dropsForgejoToken(
  saved: Pick<Settings, 'forgejoTokenSet' | 'forgejoUrl'>,
  address: string,
): boolean {
  const sent = address.trim();
  // The server refuses a start with no address, so nothing is dropped.
  if (!saved.forgejoTokenSet || !sent) return false;
  return trimSlash(saved.forgejoUrl) !== trimSlash(trimSlash(sent));
}

// The paragraphs a person reads before leaving Settings to sign in or install,
// or none when nothing would be lost.
export function signInWarnings(
  to: (typeof FORGE_NAMES)[Forge],
  // The Settings groups holding changes that are not saved.
  unsaved: string[],
  // For a Forgejo sign-in: what is saved, and the address it goes to.
  forgejo?: {
    saved: Pick<Settings, 'forgejoTokenSet' | 'forgejoUrl'>;
    address: string;
  },
  // For a GitHub sign-in: something is typed in the Forgejo sign-in fields.
  typedForgejo = false,
): string[] {
  const said: string[] = [];
  if (unsaved.length > 0)
    said.push(
      `This leaves Settings for ${to} and discards your unsaved changes in ${unsaved.join(' and ')}. To keep them, cancel, then save.`,
    );
  if (typedForgejo)
    said.push(
      `This leaves Settings for ${to} and discards what you typed in the Forgejo sign-in fields.`,
    );
  if (forgejo && dropsForgejoToken(forgejo.saved, forgejo.address))
    said.push(
      `The saved Forgejo token belongs to ${forgejo.saved.forgejoUrl}. Signing in to ${forgejo.address.trim()} removes it.`,
    );
  return said;
}
