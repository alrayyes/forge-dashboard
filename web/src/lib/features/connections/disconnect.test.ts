import { describe, expect, test } from 'bun:test';
import { disconnect, follow, recheck, savedFields } from './disconnect';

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
  const both = ['github', 'forgejo'] as const;

  test('nothing to trust: not read', async () => {
    expect(await recheck(['forgejo'], linked, read('lost'))).toEqual({
      kind: 'unread',
    });
    const broken = async () => status(500);
    expect(await recheck(['forgejo'], linked, broken)).toEqual({
      kind: 'unread',
    });
  });

  // A Save waits on this read, with every other write held off.
  test('a read that never answers is given up on', async () => {
    const hangs = (_: string, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error()));
      });
    const gaveUp = new AbortController();
    const answer = recheck(['forgejo'], linked, hangs, gaveUp.signal);
    gaveUp.abort();
    expect(await answer).toEqual({ kind: 'unread' });
  });

  test('and it sets a time limit of its own', async () => {
    const { calls, fetcher } = server(noContent(), linked);
    await recheck(['forgejo'], linked, fetcher);
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
  });

  test('401 is a session that ended', async () => {
    const ended = async () => status(401);
    expect(await recheck(['forgejo'], linked, ended)).toEqual({
      kind: 'signed-out',
    });
  });

  test('the doubted forges are as they were, whatever else changed', async () => {
    const now = { ...linked, githubUsername: 'someone-else' };
    expect(await recheck(['forgejo'], linked, read(now))).toEqual({
      kind: 'unchanged',
    });
  });

  test('names each doubted forge that changed, partly or wholly', async () => {
    const now = { ...githubGone, forgejoTokenSet: false };
    expect(await recheck(both, linked, read(now))).toEqual({
      kind: 'changed',
      settings: now,
      forges: ['github', 'forgejo'],
    });
  });
});

describe('follow', () => {
  // One answer can carry news of both: all of it lands on the form at once.
  test('every forge the server changed has its fields follow', () => {
    const neither = {
      ...githubGone,
      forgejoOAuthConnected: false,
      forgejoTokenSet: false,
      forgejoUsername: '',
      forgejoUrl: '',
    };
    expect(follow(linked, neither, [], 'github').fields).toEqual({
      githubToken: '',
      githubUsername: '',
      githubAppInstallationId: '',
      forgejoToken: '',
      forgejoUsername: '',
      forgejoUrl: '',
    });
  });

  test('an answer that changed nothing touches no field', () => {
    expect(follow(linked, linked, ['github', 'forgejo'])).toEqual({
      fields: {},
      gone: [],
      revokeUnconfirmed: false,
    });
  });

  test('a doubted forge found gone is settled, GitHub unconfirmed', () => {
    expect(follow(linked, githubGone, ['github'])).toMatchObject({
      gone: ['github'],
      revokeUnconfirmed: true,
    });
    expect(follow(linked, forgejoGone, ['forgejo'])).toMatchObject({
      gone: ['forgejo'],
      revokeUnconfirmed: false,
    });
    const token = { ...linked, githubOAuthConnected: false };
    expect(follow(token, githubGone, ['github']).revokeUnconfirmed).toBe(false);
  });
});

// Save never sends a value the server has removed, whatever order two
// disconnects, their late finishes and the Saves come in.
describe('two forges', () => {
  type Name = 'github' | 'forgejo';
  type Answer = 'done' | 'lost' | 'refused';
  const gone = { github: githubGone, forgejo: forgejoGone };
  const keys = {
    github: ['githubUsername', 'githubAppInstallationId'],
    forgejo: ['forgejoUsername', 'forgejoUrl'],
  } as const;

  // The server's copy, the form, and what the page last knew, with the
  // disconnects that finish late.
  function world() {
    const w = {
      held: { ...linked } as typeof linked,
      known: { ...linked },
      doubted: new Set<Name>(),
      late: [] as [number, Name][],
      form: {
        githubUsername: linked.githubUsername,
        githubAppInstallationId: String(linked.githubAppInstallationId),
        forgejoUsername: linked.forgejoUsername,
        forgejoUrl: linked.forgejoUrl,
      } as Record<string, unknown>,
    };
    const remove = (forge: Name) => {
      const empty = Object.fromEntries(
        Object.entries(gone[forge]).filter(([key]) => key.startsWith(forge)),
      );
      w.held = { ...w.held, ...empty };
    };
    const take = (after: typeof linked, removed?: Name) => {
      const taken = follow(w.known, after, w.doubted, removed);
      w.known = after;
      Object.assign(w.form, taken.fields);
      for (const forge of taken.gone) w.doubted.delete(forge);
    };
    const finish = (at: number) => {
      for (const [when, forge] of w.late) if (when === at) remove(forge);
    };
    const answerDelete = (answer: Answer, url: string) => {
      if (answer === 'refused') return status(500);
      if (answer === 'lost') throw new TypeError('network');
      remove(url.endsWith('github') ? 'github' : 'forgejo');
      return noContent();
    };
    const fetcher = (answer: Answer) => async (url: string, i?: RequestInit) =>
      i?.method === 'DELETE'
        ? answerDelete(answer, url)
        : Response.json(w.held);
    return { w, take, finish, fetcher };
  }

  async function disconnectAll(
    ctx: ReturnType<typeof world>,
    order: Name[],
    answers: Answer[],
    finishes: number[],
  ) {
    const { w, take, finish, fetcher } = ctx;
    for (const [turn, forge] of order.entries()) {
      if (turn === 1) finish(0);
      const answer = answers[turn] as Answer;
      if (answer === 'lost') w.late.push([finishes[turn] as number, forge]);
      const result = await disconnect(forge, w.known, fetcher(answer));
      settle(ctx, forge, result);
    }
  }

  function settle(
    ctx: ReturnType<typeof world>,
    forge: Name,
    result: Awaited<ReturnType<typeof disconnect>>,
  ) {
    if (result.kind === 'signed-out') throw new Error('signed out');
    const removed = result.kind === 'removed';
    if (removed) ctx.w.doubted.delete(forge);
    else ctx.w.doubted.add(forge);
    if (result.settings) ctx.take(result.settings, removed ? forge : undefined);
  }

  function expectNoRemovedValue(ctx: ReturnType<typeof world>, order: Name[]) {
    for (const name of order)
      for (const key of keys[name])
        if (!ctx.w.held[key]) expect(ctx.w.form[key] || '').toBe('');
  }

  async function play(
    order: Name[],
    answers: Answer[],
    // When each lost one finishes: before the second disconnect, before the
    // first Save, or before the second.
    finishes: number[],
  ) {
    const ctx = world();
    await disconnectAll(ctx, order, answers, finishes);

    let sent = 0;
    for (const at of [1, 2, 3]) {
      ctx.finish(at);
      const now = await recheck(
        ctx.w.doubted,
        ctx.w.known,
        ctx.fetcher('done'),
      );
      if (now.kind === 'changed') {
        ctx.take(now.settings as typeof linked);
        continue;
      }
      sent += 1;
      expectNoRemovedValue(ctx, order);
    }
    expect(sent).toBeGreaterThan(0);
  }

  const answers: Answer[] = ['done', 'lost', 'refused'];
  const times = (answer: Answer) => (answer === 'lost' ? [0, 1, 2] : [0]);
  const cases = (
    [
      ['github', 'forgejo'],
      ['forgejo', 'github'],
    ] as Name[][]
  ).flatMap((order) =>
    answers.flatMap((a) =>
      answers.flatMap((b) =>
        times(a).flatMap((at) =>
          times(b).map((bt) => ({ order, given: [a, b], when: [at, bt] })),
        ),
      ),
    ),
  );

  test.each(cases)('$order, answered $given, finishing $when', async (c) => {
    await play(c.order, c.given, c.when);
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
