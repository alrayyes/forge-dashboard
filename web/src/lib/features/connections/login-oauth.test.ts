/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  beginForgeSignIn,
  fetchSignInForges,
  forgeSignInProblem,
  signInErrorMessage,
} from './login-oauth.js';

const forges = [{ forge: 'github', label: 'GitHub', icon: 'github' }];

function reply(status: number, body: unknown, headers: HeadersInit = {}) {
  return (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers,
    })) as unknown as typeof fetch;
}

describe('signInErrorMessage', () => {
  const codes: [string, string][] = [
    [
      'not_linked',
      "That account isn't linked to this board. Use the account connected in Settings, or a passkey.",
    ],
    ['invalid_state', 'Sign-in timed out. Try again.'],
    [
      'grant_exists',
      'GitHub still holds an earlier grant for this board, so nothing changed. Revoke it in the applications settings on GitHub, then sign in again.',
    ],
    ['access_denied', 'Sign-in was cancelled on GitHub.'],
    ['no_account', 'Register a passkey first.'],
    [
      'not_available',
      "GitHub sign-in isn't available right now. Use a passkey.",
    ],
    [
      'exchange_failed',
      "GitHub sign-in isn't available right now. Use a passkey.",
    ],
    [
      'account_unreadable',
      "GitHub sign-in isn't available right now. Use a passkey.",
    ],
    [
      'forge_unreachable',
      "GitHub sign-in isn't available right now. Use a passkey.",
    ],
    [
      'rate_limited',
      'Too many sign-in attempts. Wait a moment, then try again.',
    ],
    ['internal', "Sign-in didn't work. Try again, or use a passkey."],
  ];
  for (const [code, text] of codes) {
    test(`${code} has its own sentence`, () => {
      expect(signInErrorMessage(code, 'GitHub')).toBe(text);
    });
  }

  test('an unknown code still says something and a way on', () => {
    expect(signInErrorMessage('surprise', 'GitHub')).toBe(
      "Sign-in didn't work. Try again, or use a passkey.",
    );
  });

  test('without a label the forge is called "That forge"', () => {
    expect(signInErrorMessage('access_denied', undefined)).toBe(
      'Sign-in was cancelled on that forge.',
    );
  });

  test('not_linked never repeats anything from the address', () => {
    expect(signInErrorMessage('not_linked', 'mallory')).not.toContain(
      'mallory',
    );
  });
});

describe('fetchSignInForges', () => {
  test('returns the forges the server offers, as sent', async () => {
    const got = await fetchSignInForges(
      reply(200, { passkey: true, registrationOpen: false, oauth: forges }),
    );
    expect(got).toEqual(forges);
  });

  test('an empty list stays empty', async () => {
    const got = await fetchSignInForges(
      reply(200, { passkey: true, registrationOpen: true, oauth: [] }),
    );
    expect(got).toEqual([]);
  });

  test('a failed request offers nothing', async () => {
    expect(await fetchSignInForges(reply(500, { error: 'x' }))).toEqual([]);
    const down = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await fetchSignInForges(down)).toEqual([]);
  });

  test('entries that are not whole are dropped', async () => {
    const got = await fetchSignInForges(
      reply(200, { oauth: [{ forge: 'github' }, ...forges, 'x'] }),
    );
    expect(got).toEqual(forges);
  });
});

describe('beginForgeSignIn', () => {
  test('posts to the forge route with next and returns the url', async () => {
    let seen: { url: string; init?: RequestInit } | undefined;
    const fetchFn = (async (url: string, init?: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ url: 'https://forge.example/x' }));
    }) as unknown as typeof fetch;
    const got = await beginForgeSignIn('github', '/pulls', fetchFn);
    expect(got).toBe('https://forge.example/x');
    expect(seen?.url).toBe('/api/v1/auth/oauth/github/begin');
    expect(seen?.init?.method).toBe('POST');
    expect(seen?.init?.credentials).toBe('same-origin');
    expect(JSON.parse(String(seen?.init?.body))).toEqual({ next: '/pulls' });
  });

  test('sends no next when there is none', async () => {
    let body = '';
    const fetchFn = (async (_: string, init?: RequestInit) => {
      body = String(init?.body);
      return new Response(JSON.stringify({ url: 'https://f.example' }));
    }) as unknown as typeof fetch;
    await beginForgeSignIn('forgejo', null, fetchFn);
    expect(JSON.parse(body)).toEqual({});
  });

  test('a 429 carries Retry-After', async () => {
    const err = await beginForgeSignIn(
      'github',
      null,
      reply(429, { error: 'rate_limited' }, { 'Retry-After': '30' }),
    ).catch((e) => e);
    expect(forgeSignInProblem(err, 'GitHub')).toBe(
      'Too many sign-in attempts. Try again in 30 seconds.',
    );
  });

  test('a 404 reads as not available', async () => {
    const err = await beginForgeSignIn(
      'github',
      null,
      reply(404, { error: 'not_available' }),
    ).catch((e) => e);
    expect(forgeSignInProblem(err, 'GitHub')).toBe(
      "GitHub sign-in isn't available right now. Use a passkey.",
    );
  });

  test('a 500, a network failure and a reply without a url all read as not available', async () => {
    const down = (async () => {
      throw new TypeError('offline');
    }) as unknown as typeof fetch;
    for (const fetchFn of [reply(500, {}), down, reply(200, {})]) {
      const err = await beginForgeSignIn('github', null, fetchFn).catch(
        (e) => e,
      );
      expect(forgeSignInProblem(err, 'GitHub')).toBe(
        "GitHub sign-in isn't available right now. Use a passkey.",
      );
    }
  });
});
