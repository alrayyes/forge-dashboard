import { describe, expect, test } from 'bun:test';
import { disconnect, follow } from './disconnect';

const linked = {
  githubOAuthConnected: true,
  githubAppInstalled: true,
  forgejoOAuthConnected: true,
  forgejoUrl: 'https://git.example.com',
};

// The installation outlives the account.
const githubGone = {
  ...linked,
  githubOAuthConnected: false,
};

// The address outlives the sign-in.
const forgejoGone = {
  ...linked,
  forgejoOAuthConnected: false,
};

// The DELETE answer, then what GET /api/v1/settings says.
function server(del: Response | 'lost', settings: unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (init?.method === 'DELETE') {
      if (del === 'lost') throw new TypeError('network');
      return del;
    }
    if (settings === 'lost') throw new TypeError('network');
    return Response.json(settings);
  };
  return { calls, fetcher };
}

const noContent = () => new Response(null, { status: 204 });
const status = (code: number) => new Response('{}', { status: code });

describe('disconnect', () => {
  test("403 passkey_required says why, in the server's words", async () => {
    const refusal = Response.json(
      { error: 'sign in with a passkey to do this', code: 'passkey_required' },
      { status: 403 },
    );
    const { fetcher } = server(refusal, linked);
    expect(await disconnect('github', linked, fetcher)).toEqual({
      kind: 'failed',
      settings: linked,
      message: 'sign in with a passkey to do this',
    });
  });

  test.each([
    [409, 'last_way_in', 'add a passkey or allow another account first'],
    [503, 'ways_in_unreadable', 'the ways to sign in could not be read'],
  ])("%s %s says why, in the server's words", async (code, name, error) => {
    const refusal = Response.json({ error, code: name }, { status: code });
    const { fetcher } = server(refusal, linked);
    expect(await disconnect('github', linked, fetcher)).toEqual({
      kind: 'failed',
      settings: linked,
      message: error,
    });
  });

  test('204 removes, with the settings read again', async () => {
    const { calls, fetcher } = server(noContent(), githubGone);
    expect(await disconnect('github', linked, fetcher)).toEqual({
      kind: 'removed',
      settings: githubGone,
      revokeUnconfirmed: false,
    });
    expect(calls[0]?.url).toBe('/api/v1/connections/github');
    expect(calls[0]?.init?.method).toBe('DELETE');
    // The server can take longer than any timeout worth guessing.
    expect(calls[0]?.init?.signal).toBeUndefined();
  });

  test('200 revoked:false removes and says it is unconfirmed', async () => {
    const { fetcher } = server(Response.json({ revoked: false }), githubGone);
    expect(await disconnect('github', linked, fetcher)).toMatchObject({
      kind: 'removed',
      revokeUnconfirmed: true,
    });
  });

  test('removed but the settings cannot be read: the sign-in counts as gone', async () => {
    const { fetcher } = server(noContent(), 'lost');
    expect(await disconnect('forgejo', linked, fetcher)).toEqual({
      kind: 'removed',
      settings: forgejoGone,
      revokeUnconfirmed: false,
    });
  });

  test('401 is a session that ended', async () => {
    const { fetcher } = server(status(401), linked);
    expect(await disconnect('github', linked, fetcher)).toEqual({
      kind: 'signed-out',
    });
  });

  test('an error with the connection still saved', async () => {
    const { fetcher } = server(status(500), linked);
    expect(await disconnect('forgejo', linked, fetcher)).toEqual({
      kind: 'failed',
      settings: linked,
      message: 'Could not disconnect. Try again.',
    });
  });

  test.each([
    ['no answer', () => 'lost' as const],
    ['a gateway timeout', () => status(504)],
    ['a page in place of the answer', () => new Response('<html>')],
  ])('%s, and it is gone: removed, revocation unconfirmed', async (_, del) => {
    const { fetcher } = server(del(), githubGone);
    expect(await disconnect('github', linked, fetcher)).toEqual({
      kind: 'removed',
      settings: githubGone,
      revokeUnconfirmed: true,
    });
  });

  test('a lost answer with no GitHub sign-in had nothing to revoke', async () => {
    const { fetcher } = server('lost', githubGone);
    const before = { ...linked, githubOAuthConnected: false };
    expect(await disconnect('github', before, fetcher)).toMatchObject({
      kind: 'removed',
      revokeUnconfirmed: false,
    });
  });

  test('a lost answer with it still saved says exactly that', async () => {
    const { fetcher } = server('lost', linked);
    expect(await disconnect('github', linked, fetcher)).toEqual({
      kind: 'failed',
      settings: linked,
      message:
        'No answer came back, and GitHub is still saved here. Try again.',
    });
  });

  test('when nothing can be read, it claims neither', async () => {
    const { fetcher } = server('lost', 'lost');
    expect(await disconnect('forgejo', linked, fetcher)).toEqual({
      kind: 'failed',
      settings: null,
      message:
        'It is unknown whether Forgejo was disconnected. Reload the page to see.',
    });
  });
});

describe('follow', () => {
  test('a forge disconnected since overwrites its fields', () => {
    const token = { ...linked, forgejoOAuthConnected: true };
    const gone = { ...token, forgejoOAuthConnected: false, forgejoUrl: '' };
    expect(follow(token, gone)).toEqual({ forgejoUrl: '' });
    // The address can outlive the sign-in.
    expect(follow(linked, { ...forgejoGone, forgejoUrl: '' })).toEqual({
      forgejoUrl: '',
    });
  });

  test('an address the server changed follows', () => {
    const after = { ...linked, forgejoUrl: 'https://other.example.com' };
    expect(follow(linked, after)).toEqual({
      forgejoUrl: 'https://other.example.com',
    });
  });

  test('an answer that changed no address touches no field', () => {
    expect(follow(linked, linked)).toEqual({});
    expect(follow(linked, githubGone)).toEqual({});
  });
});
