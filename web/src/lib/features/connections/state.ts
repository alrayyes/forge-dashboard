// What Settings says about each forge's connection, read from the facts in
// GET /api/v1/settings and GET /api/v1/setup. The server states facts and
// this decides the wording, as #lib/setup.ts does for the setup page.
import type { Schema } from '#lib/data/api.js';
import { installationName, type SetupInstallation } from '#lib/setup.js';

type Settings = Schema<'SettingsResponse'>;

export type ConnectionStatus = { connected: boolean; text: string };

const NOT_CONNECTED: ConnectionStatus = {
  connected: false,
  text: 'Not connected.',
};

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
    | 'githubAppInstalled'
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
  return settings.githubAppInstalled
    ? {
        connected: false,
        text: 'Not signed in. Using a saved GitHub App installation.',
      }
    : NOT_CONNECTED;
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
    | 'forgejoLogin'
    | 'forgejoUrl'
  >,
): ConnectionStatus {
  if (!settings.forgejoOAuthConnected) return NOT_CONNECTED;
  const as = settings.forgejoLogin ? ` as ${settings.forgejoLogin}` : '';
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
  | 'githubAppInstalled'
  | 'forgejoOAuthConnected'
  | 'forgejoUrl'
>;

// Whether disconnecting this forge would remove anything.
export function hasSaved(forge: Forge, s: SavedConnection): boolean {
  // Disconnecting unlinks the account. GitHub's App installations, and
  // Forgejo's address and Client ID, stay.
  return forge === 'github' ? s.githubOAuthConnected : s.forgejoOAuthConnected;
}

// What the confirmation names besides what is saved.
export type Confirming = SavedConnection &
  Partial<
    Pick<Settings, 'githubLogin' | 'githubSignInEnabled' | 'forgejoLogin'>
  >;

// The paragraphs a person reads before confirming a disconnect.
export function disconnectConfirmation(forge: Forge, s: Confirming): string[] {
  if (forge === 'github') {
    const who = s.githubLogin || 'your GitHub account';
    const signIn = s.githubSignInEnabled
      ? ", and you can't sign in with GitHub"
      : '';
    return [
      `This unlinks ${who} from Forge Board. The GitHub App and its installations stay, so the board keeps reading your repositories.`,
      `Until you link an account again, the board can't post Rebase and Recreate on Dependabot pull requests${signIn}.`,
    ];
  }
  const who = s.forgejoLogin || 'your Forgejo account';
  const host = s.forgejoUrl ? hostOf(s.forgejoUrl) : 'your Forgejo';
  return [
    `This unlinks ${who}, and the board stops reading your Forgejo repositories. The instance address and the Client ID stay, ready to link again. Webhooks on ${host} stay.`,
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
  // For a Forgejo sign-in: the address it goes to.
  forgejo?: {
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
  if (forgejo)
    said.push(
      ...warnForgejoChoices(forgejo.choices, forgejo.address, 'Signing in to'),
    );
  return said;
}
