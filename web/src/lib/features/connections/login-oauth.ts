import type { Loose, Schema, Unchecked } from '#lib/data/api.js';
import { ApiError, failedRequest, waitMessage } from './login-flow.js';

/** A forge the server offers a sign-in button for. */
// The forge and icon ids are the server's to add to: kept as plain strings, so
// an id this page has never seen still draws a button.
export type SignInForge = Loose<
  'AuthMethodForge',
  { forge: string; icon: string }
>;

function isSignInForge(v: unknown): v is SignInForge {
  if (typeof v !== 'object' || v === null) return false;
  const f = v as Unchecked<'AuthMethodForge'>;
  return (
    typeof f.forge === 'string' &&
    typeof f.label === 'string' &&
    typeof f.icon === 'string'
  );
}

/**
 * The forges the server offers to sign in with, exactly as it lists them. The
 * page decides nothing about which: a failed request offers none, so the
 * passkey card shows alone.
 */
export async function fetchSignInForges(
  fetchFn: typeof fetch = fetch,
): Promise<SignInForge[]> {
  try {
    const res = await fetchFn('/api/v1/auth/methods', {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as Unchecked<'AuthMethods'>;
    return Array.isArray(data.oauth) ? data.oauth.filter(isSignInForge) : [];
  } catch {
    return [];
  }
}

/**
 * Starts a sign-in with `forge` and returns the address the browser goes to.
 * `next` is where to land afterwards; the server checks it. Rejects with an
 * ApiError for an answer that isn't a url, and with whatever fetch threw.
 */
export async function beginForgeSignIn(
  forge: string,
  next: string | null,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const body: Schema<'AuthOAuthBeginRequest'> = next ? { next } : {};
  const res = await fetchFn(
    `/api/v1/auth/oauth/${encodeURIComponent(forge)}/begin`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    },
  );
  const data = (await res.json().catch(() => ({}))) as Partial<
    Schema<'Error'> & Schema<'AuthOAuthBeginResponse'>
  >;
  if (!res.ok) {
    throw failedRequest(res, `sign-in failed (${res.status})`, data);
  }
  if (typeof data.url !== 'string' || data.url === '') {
    throw new ApiError('no address to continue to', res.status);
  }
  return data.url;
}

/**
 * What the page says for a `?error=` code the callback sent, or for the same
 * failure met on the begin call. Every code gets a sentence and a way on. The
 * text never repeats anything from the address.
 */
export function signInErrorMessage(
  code: string,
  label: string | undefined,
): string {
  const forge = label ?? 'that forge';
  switch (code) {
    case 'not_linked':
      return "That account isn't linked to this board. Use the account connected in Settings, or a passkey.";
    case 'invalid_state':
      return 'Sign-in timed out. Try again.';
    case 'access_denied':
      return `Sign-in was cancelled on ${forge}.`;
    case 'grant_exists':
      return `${capitalise(forge)} still holds an earlier grant for this board, so nothing changed. Revoke it in the applications settings on ${forge}, then sign in again.`;
    case 'no_account':
      return 'Register a passkey first.';
    case 'rate_limited':
      return waitMessage(new ApiError('', 429));
    case 'not_available':
    case 'exchange_failed':
    case 'account_unreadable':
    case 'forge_unreachable':
      return `${capitalise(forge)} sign-in isn't available right now. Use a passkey.`;
    case 'internal':
    default:
      return "Sign-in didn't work. Try again, or use a passkey.";
  }
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The message for a begin call that failed. */
export function forgeSignInProblem(err: unknown, label: string): string {
  if (err instanceof ApiError && err.status === 429) return waitMessage(err);
  return signInErrorMessage('not_available', label);
}
