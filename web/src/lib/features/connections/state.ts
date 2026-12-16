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

// The forge refused the saved sign-in (revoked, expired or access removed).
// The link is still on file and the card still offers Sign in again.
const rejected = (who: string) =>
  `${who} rejected the saved sign-in, so the board cannot read with it. Use Sign in again.`;

export function githubStatus(
  settings: Pick<
    Settings,
    | 'githubOAuthConnected'
    | 'githubOAuthNeedsSignIn'
    | 'githubLogin'
    | 'githubTokenSet'
    | 'githubAppInstallationId'
  >,
  setupAccount: string,
): ConnectionStatus {
  if (settings.githubOAuthConnected) {
    // githubLogin is empty when GitHub could not be asked just now.
    const account = settings.githubLogin || setupAccount;
    const text = account ? `Connected as ${account}` : 'Connected';
    return {
      connected: true,
      text: settings.githubOAuthNeedsSignIn
        ? `${text}. ${rejected('GitHub')}`
        : text,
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
    | 'forgejoOAuthNeedsSignIn'
    | 'forgejoUsername'
    | 'forgejoUrl'
    | 'forgejoTokenSet'
  >,
): ConnectionStatus {
  if (!settings.forgejoOAuthConnected)
    return signedOut(settings.forgejoTokenSet ? 'token' : '');
  const as = settings.forgejoUsername ? ` as ${settings.forgejoUsername}` : '';
  const on = settings.forgejoUrl ? ` on ${hostOf(settings.forgejoUrl)}` : '';
  const text = `Connected${as}${on}`;
  const host = settings.forgejoUrl ? hostOf(settings.forgejoUrl) : 'Forgejo';
  return {
    connected: true,
    text: settings.forgejoOAuthNeedsSignIn
      ? `${text}. ${rejected(host)}`
      : text,
  };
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

type InstallAccount = { id: number; account: string };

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

// As Go's strings.ToLower: each letter on its own, so a capital sigma is never
// the final one, and İ is i where JavaScript makes it two characters.
const lower = (text: string) =>
  Array.from(text, (c) => (c === '\u0130' ? 'i' : c.toLowerCase())).join('');

// A host name with its percent-encoded non-ASCII bytes decoded, and the %25
// before an IPv6 zone.
function decodeHost(host: string): string {
  const bytes = host.replace(/(?:%[89a-f][0-9a-f])+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
  return bytes.replace(/(\[[^\]]*)%25/i, '$1%');
}

const KEPT_IN_PATH = /[A-Za-z0-9\-._~$&+,/:;=@]/;

// A path that has to be encoded is decoded first, then every byte outside the
// kept set is written as %XX in upper case.
function reencodePath(path: string): string {
  if (!/[^\u0021-\u007e]|[`"<>\\^{|}]/.test(path)) return path;
  const encoder = new TextEncoder();
  let out = '';
  for (let i = 0; i < path.length; ) {
    const hex = /^%([0-9a-f]{2})/i.exec(path.slice(i));
    const bytes = hex
      ? Uint8Array.of(Number.parseInt(hex[1] ?? '', 16))
      : encoder.encode(String.fromCodePoint(path.codePointAt(i) ?? 0));
    i += hex ? 3 : String.fromCodePoint(path.codePointAt(i) ?? 0).length;
    for (const byte of bytes) {
      const char = String.fromCharCode(byte);
      out +=
        byte < 0x80 && KEPT_IN_PATH.test(char)
          ? char
          : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
}

// What the server compares to tell one instance from another
// (InstanceIdentity in internal/settings/choice_instance.go, stated in
// api/openapi.yaml under SetupForgejoChoices.instanceUrl). new URL() is not
// the same: it resolves dot segments and punycodes hosts.
export function forgejoIdentity(address: string): string {
  const typed = address.trim();
  const parts = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)/.exec(typed);
  const authority = parts?.[2]?.slice(parts[2].lastIndexOf('@') + 1 || 0);
  if (!parts || !authority) return typed.replace(/\/+$/, '');
  const scheme = lower(parts[1] ?? '');
  const host = lower(decodeHost(authority));
  const port = /:(\d*)$/.exec(host.replace(/^\[[^\]]*\]/, ''))?.[1];
  const dropPort =
    (scheme === 'https' && port === '443') ||
    (scheme === 'http' && port === '80');
  const shown = dropPort ? host.replace(/:\d+$/, '') : host;
  return `${scheme}://${shown}${reencodePath(parts[3] ?? '').replace(/\/+$/, '')}`;
}

const LOSES_CHOICES =
  'ignored repositories, auto-merge, queued actions, auto-update and rebase bot settings, and hidden pull requests.';

// Saving or signing in to `address` deletes the Forgejo choices when it is
// another instance than the one they were made on. The server says which
// (forgejo.choices in GET /api/v1/setup); an empty owner means any address
// does, and no address deletes nothing.
export function warnForgejoChoices(
  choices: Schema<'SetupForgejo'>['choices'] | undefined,
  address: string,
  doing: 'Saving' | 'Signing in to' = 'Saving',
): string[] {
  const sent = address.trim();
  if (!choices || !sent) return [];
  if (choices.instanceUrl && choices.instanceUrl === forgejoIdentity(sent))
    return [];
  const owner = choices.instanceUrl ? ` for ${choices.instanceUrl}` : '';
  return [
    `${doing} ${sent} deletes your Forgejo choices${owner}: ${LOSES_CHOICES}`,
  ];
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
    choices?: Schema<'SetupForgejo'>['choices'];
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
  if (forgejo)
    said.push(
      ...warnForgejoChoices(forgejo.choices, forgejo.address, 'Signing in to'),
    );
  return said;
}
