// Disconnecting a forge from Settings, and what to believe afterwards.
import {
  FORGE_NAMES,
  type Forge,
  hasSaved,
  type SavedConnection,
} from './state.js';

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export type DisconnectResult<S extends SavedConnection = SavedConnection> =
  // `settings` is what the server holds now.
  | { kind: 'removed'; settings: S; revokeUnconfirmed: boolean }
  // `settings` is null when they could not be read either.
  | { kind: 'failed'; settings: S | null; message: string }
  | { kind: 'signed-out' };

// What a card hands the page: anything but being sent to sign in.
export type Disconnected = Exclude<DisconnectResult, { kind: 'signed-out' }>;

async function readSettings<S extends SavedConnection>(
  fetcher: Fetcher,
): Promise<S | null> {
  try {
    const res = await fetcher('/api/v1/settings', {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = await res.json();
    return typeof body?.githubTokenSet === 'boolean' ? (body as S) : null;
  } catch {
    return null;
  }
}

function without<S extends SavedConnection>(forge: Forge, before: S): S {
  return forge === 'github'
    ? {
        ...before,
        githubOAuthConnected: false,
        githubTokenSet: false,
        githubAppInstallationId: 0,
        githubUsername: '',
      }
    : {
        ...before,
        forgejoOAuthConnected: false,
        forgejoTokenSet: false,
        forgejoUsername: '',
        forgejoUrl: '',
      };
}

// Whether GitHub confirmed the revocation, or null when what came back does
// not say that anything happened.
async function readAnswer(
  res: Response,
): Promise<{ revokeUnconfirmed: boolean } | null> {
  if (res.status === 204) return { revokeUnconfirmed: false };
  if (res.status !== 200) return null;
  const body = await res.json().catch(() => null);
  return body?.revoked === false ? { revokeUnconfirmed: true } : null;
}

// A refusal says it did not happen. A gateway's answer, or none, says nothing.
function refused(res: Response | null): boolean {
  return (
    res !== null && res.status >= 400 && ![502, 503, 504].includes(res.status)
  );
}

// No timeout of its own: with the forge hanging the server can take well over
// 45 seconds, and giving up would not stop it.
export async function disconnect<S extends SavedConnection>(
  forge: Forge,
  before: S,
  fetcher: Fetcher = fetch,
): Promise<DisconnectResult<S>> {
  let res: Response | null = null;
  try {
    res = await fetcher(`/api/v1/connections/${forge}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
  } catch {
    // The answer was lost, which says nothing about what the server did.
  }
  if (res?.status === 401) return { kind: 'signed-out' };

  const answer = res ? await readAnswer(res) : null;
  const now = await readSettings<S>(fetcher);
  if (answer) {
    const settings = now ?? without(forge, before);
    return { kind: 'removed', settings, ...answer };
  }

  const name = FORGE_NAMES[forge];
  if (!now)
    return {
      kind: 'failed',
      settings: null,
      message: `It is unknown whether ${name} was disconnected. Reload the page to see.`,
    };
  // Gone with no answer to say so, so nobody confirmed a revocation either.
  if (!hasSaved(forge, now))
    return {
      kind: 'removed',
      settings: now,
      revokeUnconfirmed: forge === 'github' && before.githubOAuthConnected,
    };
  return {
    kind: 'failed',
    settings: now,
    message: refused(res)
      ? 'Could not disconnect. Try again.'
      : `No answer came back, and ${name} is still saved here. Try again.`,
  };
}

export type Recheck<S extends SavedConnection = SavedConnection> =
  | { kind: 'unread' }
  | { kind: 'signed-out' }
  | { kind: 'unchanged' }
  | {
      kind: 'changed';
      settings: S;
      removed: boolean;
      revokeUnconfirmed: boolean;
    };

const KEPT: Record<Forge, (keyof SavedConnection)[]> = {
  github: [
    'githubOAuthConnected',
    'githubTokenSet',
    'githubAppInstallationId',
    'githubUsername',
  ],
  forgejo: [
    'forgejoOAuthConnected',
    'forgejoTokenSet',
    'forgejoUsername',
    'forgejoUrl',
  ],
};

// A disconnect that seemed to fail may have happened since, and a Save of what
// the form still holds would then put the connection back. So the page reads
// again before saving.
export async function recheck<S extends SavedConnection>(
  forge: Forge,
  before: S,
  fetcher: Fetcher = fetch,
): Promise<Recheck<S>> {
  let status = 0;
  const now = await readSettings<S>(async (url, init) => {
    const res = await fetcher(url, init);
    status = res.status;
    return res;
  });
  if (status === 401) return { kind: 'signed-out' };
  if (!now) return { kind: 'unread' };
  if (KEPT[forge].every((key) => before[key] === now[key]))
    return { kind: 'unchanged' };
  const removed = !hasSaved(forge, now);
  return {
    kind: 'changed',
    settings: now,
    removed,
    revokeUnconfirmed:
      removed && forge === 'github' && before.githubOAuthConnected,
  };
}

// The Settings form's fields for a forge.
export type ConnectionFields = Partial<{
  githubToken: string;
  githubUsername: string;
  githubAppInstallationId: string;
  forgejoToken: string;
  forgejoUsername: string;
  forgejoUrl: string;
}>;

// The fields to overwrite after a disconnect, since a stale one would put the
// value back on the next Save. When nothing was removed, only those the server
// no longer holds as before, so unsaved edits stay.
export function savedFields(
  forge: Forge,
  removed: boolean,
  before: SavedConnection | null,
  after: SavedConnection,
): ConnectionFields {
  const changed = (key: keyof SavedConnection) =>
    removed || before?.[key] !== after[key];
  const out: ConnectionFields = {};
  if (forge === 'github') {
    if (removed) out.githubToken = '';
    if (changed('githubUsername')) out.githubUsername = after.githubUsername;
    if (changed('githubAppInstallationId'))
      out.githubAppInstallationId = after.githubAppInstallationId
        ? String(after.githubAppInstallationId)
        : '';
  } else {
    if (removed) out.forgejoToken = '';
    if (changed('forgejoUsername')) out.forgejoUsername = after.forgejoUsername;
    if (changed('forgejoUrl')) out.forgejoUrl = after.forgejoUrl;
  }
  return out;
}
