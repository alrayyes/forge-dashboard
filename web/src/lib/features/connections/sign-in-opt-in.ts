import type { Unchecked } from '#lib/data/api.js';
import type { Forge } from './state.js';

// The owner's opt-in to sign in to the dashboard with a connected account.

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export type SignInChange =
  | { kind: 'saved' }
  | { kind: 'signed-out' }
  // `enabled` is what the server holds now, null when it could not be read.
  | { kind: 'failed'; enabled: boolean | null; message: string };

async function readEnabled(
  forge: Forge,
  fetcher: Fetcher,
): Promise<boolean | null> {
  try {
    // The summary creates nothing, unlike GET /api/v1/settings.
    const res = await fetcher('/api/v1/settings/summary', {
      credentials: 'same-origin',
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Unchecked<'SettingsSummary'>;
    return body[`${forge}SignInEnabled`] === true;
  } catch {
    return null;
  }
}

export async function setSignIn(
  forge: Forge,
  enabled: boolean,
  fetcher: Fetcher = fetch,
): Promise<SignInChange> {
  let res: Response | null = null;
  try {
    res = await fetcher(`/api/v1/connections/${forge}/sign-in`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ enabled }),
    });
  } catch {
    // The answer was lost, which says nothing about what the server did.
  }
  if (res?.status === 204) return { kind: 'saved' };
  if (res?.status === 401) return { kind: 'signed-out' };
  const reason = await res
    ?.json()
    .then((body: Unchecked<'Error'>) => String(body.error ?? ''))
    .catch(() => '');

  const now = await readEnabled(forge, fetcher);
  if (now === null) {
    return {
      kind: 'failed',
      enabled: null,
      message: 'It is unknown whether this was saved. Reload the page to see.',
    };
  }
  if (!res && now === enabled) return { kind: 'saved' };
  return {
    kind: 'failed',
    enabled: now,
    message: reason ? `Not saved: ${reason}.` : 'Not saved. Try again.',
  };
}
