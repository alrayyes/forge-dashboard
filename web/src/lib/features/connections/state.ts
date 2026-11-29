// What Settings says about each forge's connection, read from the facts in
// GET /api/v1/settings and GET /api/v1/setup. The server states facts and
// this decides the wording, as #lib/setup.ts does for the setup page.
import type { Schema } from '#lib/data/api.js';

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

export type GitHubInstall = {
  state: 'installed' | 'waiting' | 'not-installed' | 'unavailable';
  accounts: string[];
  // The App's page on GitHub, "" when the server has none to give.
  url: string;
};

// Where the GitHub App is installed. Settings shows one installation; picking
// among several stays with #4588.
export function githubInstall(
  github: Pick<
    Schema<'SetupGitHub'>,
    'installUrl' | 'installations' | 'installationsUnavailable'
  >,
  installRequested: boolean,
): GitHubInstall {
  const accounts = github.installations
    .filter((i) => i.saved)
    .map((i) => i.accountLogin);
  const url = github.installUrl;
  if (accounts.length > 0) return { state: 'installed', accounts, url };
  if (github.installationsUnavailable)
    return { state: 'unavailable', accounts, url };
  return {
    state: installRequested ? 'waiting' : 'not-installed',
    accounts,
    url,
  };
}
