// Starts a sign-in: the answer is the forge's consent page, which the whole
// browser goes to.
import type { Schema, Unchecked } from '#lib/data/api.js';
import { allowLeaving } from '../../data/settings-leave';

// Goes to the forge and returns null, or returns why it did not, with the
// server's own words when it gave some.
export async function startSignIn(
  forge: 'github' | 'forgejo',
  body:
    | Schema<'StartGitHubConnectionRequest'>
    | Schema<'StartForgejoConnectionRequest'>,
): Promise<{ error?: string } | null> {
  try {
    const res = await fetch(`/api/v1/connections/${forge}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data: Unchecked<'ConnectionAuthorizeResponse'> & Unchecked<'Error'> =
      await res.json().catch(() => ({}));
    if (res.ok && typeof data.authorizeUrl === 'string') {
      allowLeaving();
      window.location.href = data.authorizeUrl;
      return null;
    }
    return typeof data.error === 'string' ? { error: data.error } : {};
  } catch {
    return {};
  }
}
