import { describe, expect, test } from 'bun:test';
import { disconnect, recheck, savedFields } from './disconnect';

const linked = {
  githubOAuthConnected: true,
  githubTokenSet: true,
  githubAppInstallationId: 7,
  githubUsername: 'octo-demo',
  forgejoOAuthConnected: true,
  forgejoTokenSet: true,
  forgejoUsername: 'octo-demo',
  forgejoUrl: 'https://git.example.com',
};

const githubGone = {
  ...linked,
  githubOAuthConnected: false,
  githubTokenSet: false,
  githubAppInstallationId: 0,
  githubUsername: '',
};

const forgejoGone = {
  ...linked,
  forgejoOAuthConnected: false,
  forgejoTokenSet: false,
  forgejoUsername: '',
  forgejoUrl: '',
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

  test('removed but the settings cannot be read: that forge counts as empty', async () => {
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

// Before the Save that follows a failed disconnect.
describe('recheck', () => {
  const read = (settings: unknown) => server(noContent(), settings).fetcher;

  test('nothing to trust: not read', async () => {
    expect(await recheck('forgejo', linked, read('lost'))).toEqual({
      kind: 'unread',
    });
    const broken = async () => status(500);
    expect(await recheck('forgejo', linked, broken)).toEqual({
      kind: 'unread',
    });
  });

  test('401 is a session that ended', async () => {
    const ended = async () => status(401);
    expect(await recheck('forgejo', linked, ended)).toEqual({
      kind: 'signed-out',
    });
  });

  test('the forge is as it was, whatever else changed', async () => {
    const now = { ...linked, githubUsername: 'someone-else' };
    expect(await recheck('forgejo', linked, read(now))).toEqual({
      kind: 'unchanged',
    });
  });

  test('gone after all: removed, and nobody confirmed a revocation', async () => {
    expect(await recheck('forgejo', linked, read(forgejoGone))).toEqual({
      kind: 'changed',
      removed: true,
      settings: forgejoGone,
      revokeUnconfirmed: false,
    });
    expect(await recheck('github', linked, read(githubGone))).toMatchObject({
      removed: true,
      revokeUnconfirmed: true,
    });
  });

  test('partly gone is a change that removed nothing', async () => {
    const now = { ...linked, forgejoTokenSet: false };
    expect(await recheck('forgejo', linked, read(now))).toEqual({
      kind: 'changed',
      removed: false,
      settings: now,
      revokeUnconfirmed: false,
    });
  });
});

describe('savedFields', () => {
  test('removed: every field of that forge takes what the server holds', () => {
    expect(savedFields('github', true, linked, githubGone)).toEqual({
      githubToken: '',
      githubUsername: '',
      githubAppInstallationId: '',
    });
    expect(savedFields('forgejo', true, linked, forgejoGone)).toEqual({
      forgejoToken: '',
      forgejoUsername: '',
      forgejoUrl: '',
    });
  });

  test('not removed: only what the server changed, so edits stay', () => {
    expect(savedFields('github', false, linked, linked)).toEqual({});
    const after = { ...linked, githubUsername: '' };
    expect(savedFields('github', false, linked, after)).toEqual({
      githubUsername: '',
    });
  });
});
