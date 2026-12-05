import { describe, expect, test } from 'bun:test';
import {
  viewOf as parse,
  readGitHubApp,
  removeConfirmation,
  removedNotice,
  removeGitHubApp,
} from './github-app';

const savedApp = {
  source: 'saved',
  active: true,
  appId: 42,
  clientId: 'Iv1.demo',
  slug: 'demo-forge-board',
  name: 'demo-forge-board',
  owner: 'octo-demo',
  settingsUrl: 'https://github.com/apps/demo-forge-board',
  fallback: { source: 'server', appId: 7, name: 'demo-server-app' },
  missingPermissions: null,
  webhook: 'unmanaged',
};

const serverApp = {
  ...savedApp,
  source: 'server',
  appId: 7,
  slug: '',
  name: '',
  owner: '',
  settingsUrl: '',
  fallback: null,
};

const status = (over: Record<string, unknown> = {}) => ({
  app: savedApp,
  canSave: true,
  savedUnreadable: false,
  publicAddress: true,
  urls: { homepage: '', callback: '', setup: '' },
  ...over,
});

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { 'Content-Type': 'application/json' },
  });

// The view of a status that is one, or a failure of the test.
function viewOf(body: unknown) {
  const view = parse(body);
  if (!view) throw new Error('not a status');
  return view;
}

describe('viewOf', () => {
  test('names a saved app and says it was saved here', () => {
    const view = viewOf(status());
    expect(view.app?.name).toBe('demo-forge-board');
    expect(view.app?.source).toBe('saved');
    expect(view.app?.settingsUrl).toBe(
      'https://github.com/apps/demo-forge-board',
    );
    expect(view.app?.remove).toEqual({
      label: 'Reset to default',
      fallback: 'demo-server-app',
    });
  });

  test('a saved app with no fallback can only be removed', () => {
    const view = viewOf(status({ app: { ...savedApp, fallback: null } }));
    expect(view.app?.remove).toEqual({
      label: 'Remove saved app',
      fallback: null,
    });
  });

  test('a server app has nothing to remove and no name to guess', () => {
    const view = viewOf(status({ app: serverApp }));
    expect(view.app?.source).toBe('server');
    expect(view.app?.name).toBe('App ID 7');
    expect(view.app?.remove).toBeNull();
    expect(view.app?.settingsUrl).toBe('');
  });

  test('an unknown name falls back to the slug, then the ID', () => {
    const view = viewOf(
      status({ app: { ...savedApp, name: '', slug: 'a-slug' } }),
    );
    expect(view.app?.name).toBe('a-slug');
  });

  test('no app and nothing saved is nothing to show', () => {
    expect(viewOf(status({ app: null }))).toEqual({
      app: null,
      unreadable: false,
      canSave: true,
      publicAddress: true,
    });
  });

  test('what the server can do is read as stated, and anything else is no', () => {
    const view = viewOf(status({ canSave: 'yes', publicAddress: 1 }));
    expect(view.canSave).toBe(false);
    expect(view.publicAddress).toBe(false);
  });

  test('an unreadable saved app is a recovery, with the server app beside it', () => {
    const view = viewOf(status({ savedUnreadable: true, app: serverApp }));
    expect(view.unreadable).toBe(true);
    expect(view.app?.source).toBe('server');
  });

  test('a link that is not https is dropped', () => {
    const view = viewOf(
      status({
        app: { ...savedApp, settingsUrl: 'javascript:alert(1)' },
      }),
    );
    expect(view.app?.settingsUrl).toBe('');
  });

  test('an unknown source claims nothing', () => {
    const view = viewOf(status({ app: { ...savedApp, source: 'cloud' } }));
    expect(view.app?.source).toBe('');
    expect(view.app?.remove).toBeNull();
  });

  test('a body that is not a status shows nothing', () => {
    expect(parse(null)).toBeNull();
    expect(parse({ app: 'x' })).toBeNull();
    expect(
      parse({ app: { source: 'saved' }, savedUnreadable: false }),
    ).toBeNull();
  });
});

describe('removeConfirmation', () => {
  test('a reset names the app it returns to and what stays', () => {
    const c = removeConfirmation({
      name: 'demo-forge-board',
      fallback: 'demo-server-app',
    });
    expect(c.heading).toBe('Reset to demo-server-app?');
    const text = c.paragraphs.join(' ');
    expect(text).toContain('goes back to demo-server-app');
    expect(text).toContain('including its secrets');
    expect(text).toContain('demo-forge-board stays on GitHub');
    expect(text).toContain('applies at once');
    expect(text).not.toMatch(/restart/i);
    expect(c.confirm).toBe('Confirm reset');
  });

  test('a removal says there is nothing to go back to', () => {
    const c = removeConfirmation({ name: 'demo-forge-board', fallback: null });
    expect(c.heading).toBe('Remove demo-forge-board?');
    expect(c.paragraphs.join(' ')).toContain('no other app to go back to');
    expect(c.confirm).toBe('Confirm removal');
  });

  test('with no readable app it still names what is lost', () => {
    const c = removeConfirmation({ name: null, fallback: null });
    expect(c.heading).toBe('Remove the saved app?');
    expect(c.paragraphs.join(' ')).toContain('including its secrets');
  });
});

describe('readGitHubApp', () => {
  test('reads the status', async () => {
    const r = await readGitHubApp(async () => json(status()));
    expect(r.kind).toBe('read');
  });

  test('a signed-out answer is its own result', async () => {
    expect(
      (await readGitHubApp(async () => json({ error: 'x' }, 401))).kind,
    ).toBe('signed-out');
  });

  test('a refusal, a lost answer or a strange body is a failure', async () => {
    expect((await readGitHubApp(async () => json({}, 500))).kind).toBe(
      'failed',
    );
    expect(
      (
        await readGitHubApp(async () => {
          throw new TypeError('network');
        })
      ).kind,
    ).toBe('failed');
    expect((await readGitHubApp(async () => json({ nope: 1 }))).kind).toBe(
      'failed',
    );
  });
});

describe('removeGitHubApp', () => {
  test('sends DELETE with the session and returns the status it left', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const r = await removeGitHubApp(async (url, init) => {
      calls.push({ url, init });
      return json({
        status: status({ app: serverApp }),
        signInRemoved: false,
        revoked: null,
      });
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/v1/connections/github/app');
    expect(calls[0]?.init?.method).toBe('DELETE');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(r.kind).toBe('removed');
    if (r.kind === 'removed') expect(r.view.app?.source).toBe('server');
  });

  test('reads what happened to the sign-in', async () => {
    const answer = (signInRemoved: boolean, revoked: unknown) =>
      removeGitHubApp(async () =>
        json({ status: status({ app: serverApp }), signInRemoved, revoked }),
      );
    expect(await answer(true, true)).toMatchObject({
      signInRemoved: true,
      revoked: 'revoked',
    });
    expect(await answer(true, false)).toMatchObject({ revoked: 'not-revoked' });
    expect(await answer(true, null)).toMatchObject({ revoked: 'not-tried' });
    // A value this page does not know reads as not tried.
    expect(await answer(true, 'maybe')).toMatchObject({ revoked: 'not-tried' });
    expect(await answer(false, null)).toMatchObject({ signInRemoved: false });
  });

  test('401 sends the person to sign in', async () => {
    expect((await removeGitHubApp(async () => json({}, 401))).kind).toBe(
      'signed-out',
    );
  });

  test('a refusal says it did not happen', async () => {
    const r = await removeGitHubApp(async () => json({}, 500));
    expect(r).toEqual({
      kind: 'failed',
      message: 'Could not remove the saved app. Try again.',
    });
  });

  test('a lost answer says nothing is known', async () => {
    const r = await removeGitHubApp(async () => {
      throw new TypeError('network');
    });
    expect(r.kind).toBe('failed');
    if (r.kind === 'failed') expect(r.message).toContain('Reload the page');
  });

  test('a 200 that is not a change says nothing is known', async () => {
    const r = await removeGitHubApp(async () => json({ hello: 1 }));
    expect(r.kind).toBe('failed');
  });
});

describe('removedNotice', () => {
  test('says nothing of a sign-in that was not linked', () => {
    expect(
      removedNotice({ signInRemoved: false, revoked: 'not-tried' }, false),
    ).toBe('Removed the saved app.');
    expect(
      removedNotice({ signInRemoved: false, revoked: 'not-tried' }, true),
    ).toBe("Reset to the server's app.");
  });

  test('says whether GitHub revoked the access', () => {
    expect(
      removedNotice({ signInRemoved: true, revoked: 'revoked' }, false),
    ).toContain('GitHub revoked its access');
    expect(
      removedNotice({ signInRemoved: true, revoked: 'not-revoked' }, false),
    ).toContain('did not confirm');
    expect(
      removedNotice({ signInRemoved: true, revoked: 'not-tried' }, false),
    ).toContain('was not asked to revoke');
  });
});
