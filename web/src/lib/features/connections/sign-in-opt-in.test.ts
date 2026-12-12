import { describe, expect, test } from 'bun:test';
import { setSignIn } from './sign-in-opt-in.js';

type Call = { url: string; method?: string; body?: string };

function fetcher(put: Response | 'lost', read: Response | 'lost' = 'lost') {
  const calls: Call[] = [];
  const answer = (value: Response | 'lost') =>
    value === 'lost'
      ? Promise.reject(new TypeError('failed'))
      : Promise.resolve(value);
  const fake = (input: string, init?: RequestInit) => {
    calls.push({
      url: input,
      method: init?.method,
      body: init?.body as string | undefined,
    });
    return answer(init?.method === 'PUT' ? put : read);
  };
  return { calls, fake };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

describe('setSignIn', () => {
  test('sends the choice for that forge', async () => {
    const { calls, fake } = fetcher(new Response(null, { status: 204 }));

    expect(await setSignIn('forgejo', true, fake)).toEqual({ kind: 'saved' });
    expect(calls).toEqual([
      {
        url: '/api/v1/connections/forgejo/sign-in',
        method: 'PUT',
        body: '{"enabled":true}',
      },
    ]);
  });

  test('a 401 is signed out', async () => {
    const { fake } = fetcher(json(401, {}));

    expect(await setSignIn('github', true, fake)).toEqual({
      kind: 'signed-out',
    });
  });

  test("a refusal says why, in the server's words, and what is saved", async () => {
    const { fake } = fetcher(
      json(409, { error: 'register a passkey first' }),
      json(200, { githubSignInEnabled: true }),
    );

    expect(await setSignIn('github', false, fake)).toEqual({
      kind: 'failed',
      enabled: true,
      message: 'Not saved: register a passkey first.',
    });
  });

  test('a lost answer goes by what the server holds', async () => {
    const { fake } = fetcher('lost', json(200, {}));

    expect(await setSignIn('github', true, fake)).toEqual({
      kind: 'failed',
      enabled: false,
      message: 'Not saved. Try again.',
    });
  });

  test('a lost answer to a change that happened is saved', async () => {
    const { fake } = fetcher('lost', json(200, { forgejoSignInEnabled: true }));

    expect(await setSignIn('forgejo', true, fake)).toEqual({ kind: 'saved' });
  });

  test('with nothing readable, it says the outcome is unknown', async () => {
    const { fake } = fetcher('lost');

    expect(await setSignIn('github', true, fake)).toEqual({
      kind: 'failed',
      enabled: null,
      message: 'It is unknown whether this was saved. Reload the page to see.',
    });
  });
});
