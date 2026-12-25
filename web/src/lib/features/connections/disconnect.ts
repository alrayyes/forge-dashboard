// Disconnecting a forge, and what the Settings form believes of the server.

import type { Unchecked } from '#lib/data/api.js';
import type { paths } from '#lib/data/api-schema.js';
import { wayInRefusal } from './refusal.js';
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

// How long a read of the settings may take. Writes are held off meanwhile.
const READ_TIMEOUT_MS = 15_000;

async function readSettings<S extends SavedConnection>(
  fetcher: Fetcher,
  signal: AbortSignal = AbortSignal.timeout(READ_TIMEOUT_MS),
): Promise<S | null> {
  try {
    const res = await fetcher('/api/v1/settings', {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Unchecked<'SettingsResponse'> | null;
    return typeof body?.githubOAuthConnected === 'boolean' ? (body as S) : null;
  } catch {
    return null;
  }
}

function without<S extends SavedConnection>(forge: Forge, before: S): S {
  return forge === 'github'
    ? { ...before, githubOAuthConnected: false }
    : { ...before, forgejoOAuthConnected: false };
}

// What a disconnect that left the grant standing answers with.
type Unrevoked = Partial<
  Record<
    keyof paths['/api/v1/connections/github']['delete']['responses'][200]['content']['application/json'],
    unknown
  >
>;

// Whether GitHub confirmed the revocation, or null when what came back does
// not say that anything happened.
async function readAnswer(
  res: Response,
): Promise<{ revokeUnconfirmed: boolean } | null> {
  if (res.status === 204) return { revokeUnconfirmed: false };
  if (res.status !== 200) return null;
  const body: Unrevoked | null = await res.json().catch(() => null);
  return body?.revoked === false ? { revokeUnconfirmed: true } : null;
}

// A refusal says it did not happen. A gateway's answer, or none, says nothing.
function refused(res: Response | null): boolean {
  return (
    res !== null && res.status >= 400 && ![502, 503, 504].includes(res.status)
  );
}

// Why the server said no, when its own words are the ones to show.
async function refusalReason(res: Response | null): Promise<string | null> {
  if (!res || res.ok) return null;
  const body: Unchecked<'Error'> | null = await res
    .clone()
    .json()
    .catch(() => null);
  return body?.code === 'passkey_required'
    ? String(body.error)
    : wayInRefusal(body);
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
  const reason = await refusalReason(res);
  if (reason !== null) {
    const now = await readSettings<S>(fetcher);
    return { kind: 'failed', settings: now, message: reason };
  }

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

// The Settings form's fields for a forge.
export type ConnectionFields = Partial<{
  forgejoUrl: string;
}>;

// The form's fields to overwrite with what the server now says, since a stale
// one would put the old value back on the next Save. A forge disconnected
// since, from the Account page say, overwrites them whatever they were.
// Otherwise only what the server changed, so unsaved edits stay. `before` is
// what the page last heard. GitHub has no field on the form.
export function follow(
  before: SavedConnection | null,
  after: SavedConnection,
): ConnectionFields {
  const gone =
    before !== null &&
    hasSaved('forgejo', before) &&
    !hasSaved('forgejo', after);
  return gone || before?.forgejoUrl !== after.forgejoUrl
    ? { forgejoUrl: after.forgejoUrl }
    : {};
}
