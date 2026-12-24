import { describe, expect, test } from 'bun:test';
import {
  appBody,
  appFormProblems,
  differentAppConfirmation,
  differentSavedAppConfirmation,
  missingPermissionLines,
  optionalPermissionLines,
  viewOf as parse,
  readGitHubApp,
  recheckNotice,
  removeConfirmation,
  removedNotice,
  removeGitHubApp,
  savedNotice,
  saveGitHubApp,
  webhookNotice,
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
      urls: { homepage: '', callback: '', setup: '' },
    });
  });

  test('the three addresses to set on GitHub are read as strings', () => {
    const urls = {
      homepage: 'https://board.example.com',
      callback: 'https://board.example.com/api/v1/connections/github/callback',
      setup: 'https://board.example.com/api/v1/connections/github/installed',
    };
    expect(viewOf(status({ urls })).urls).toEqual(urls);
    expect(viewOf(status({ urls: { homepage: 5 } })).urls).toEqual({
      homepage: '',
      callback: '',
      setup: '',
    });
    expect(viewOf(status({ urls: null })).urls.callback).toBe('');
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

describe('differentAppConfirmation', () => {
  const c = differentAppConfirmation('demo-server-app');
  const text = c.paragraphs.join(' ');

  test('names the app and says nothing changes yet', () => {
    expect(c.heading).toBe('Use a different app instead of demo-server-app?');
    expect(c.confirm).toBe('Continue');
    expect(text).toContain('Nothing changes until');
  });

  test('says what another app removes and what stays', () => {
    expect(text).toContain('sign-in and installations');
    expect(text).toContain("server's configuration is not changed");
  });

  test('says the same App ID keeps the sign-in', () => {
    expect(text).toMatch(/same App ID.*keeps your sign-in and installations/);
  });
});

describe('differentSavedAppConfirmation', () => {
  const c = differentSavedAppConfirmation('demo-forge-board');
  const text = c.paragraphs.join(' ');

  test('names the app and says nothing changes yet', () => {
    expect(c.heading).toBe('Use a different app instead of demo-forge-board?');
    expect(c.confirm).toBe('Continue');
    expect(text).toContain('Nothing changes until');
    expect(text).toContain('keeps this one');
  });

  test('says what a saved app loses and that it stays on GitHub', () => {
    expect(text).toContain('forgets this app and its secrets');
    expect(text).toContain('sign-in and installations');
    expect(text).toContain('demo-forge-board stays on GitHub');
  });

  test('has nothing to say about a server configuration to go back to', () => {
    expect(text).not.toMatch(/server/i);
  });
});

describe('recheckNotice', () => {
  const read = (over: Record<string, unknown>) =>
    parse({
      app: { ...savedApp, ...over },
      savedUnreadable: false,
      canSave: true,
      publicAddress: true,
    })?.app;
  const lacking = {
    name: 'webhooks',
    required: 'write',
    granted: 'read',
    optional: false,
  };

  test('says the app has everything once nothing is missing', () => {
    const app = read({ missingPermissions: [], installations: [] });
    expect(app && recheckNotice(app)).toBe(
      'Checked again. The app has every permission the board needs.',
    );
  });

  test('counts what the app still lacks', () => {
    const one = read({ missingPermissions: [lacking] });
    expect(one && recheckNotice(one)).toBe(
      'Checked again. The app still lacks 1 permission the board needs.',
    );
    const two = read({
      missingPermissions: [lacking, { ...lacking, name: 'checks' }],
    });
    expect(two && recheckNotice(two)).toBe(
      'Checked again. The app still lacks 2 permissions the board needs.',
    );
  });

  test('says an installation still lacks one, and when it could not be checked', () => {
    const inst = read({
      missingPermissions: [],
      installations: [
        { id: 1, accountLogin: 'acme-demo', missingPermissions: [lacking] },
      ],
    });
    expect(inst && recheckNotice(inst)).toBe(
      'Checked again. An installation still lacks a permission the board needs.',
    );
    const unknown = read({ missingPermissions: null });
    expect(unknown && recheckNotice(unknown)).toBe(
      "Checked again. GitHub could not be asked, so the app's permissions are unknown.",
    );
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

const PEM =
  '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\n';
const fields = {
  appId: '42',
  clientId: 'Iv1.demo',
  clientSecret: 'shh',
  privateKey: PEM,
  webhook: false,
};

describe('appFormProblems', () => {
  test('accepts a complete form', () => {
    expect(appFormProblems(fields)).toEqual({});
  });

  test('names each empty field', () => {
    const p = appFormProblems({
      appId: ' ',
      clientId: '',
      clientSecret: '',
      privateKey: '',
      webhook: false,
    });
    expect(Object.keys(p).sort((a, b) => a.localeCompare(b))).toEqual([
      'appId',
      'clientId',
      'clientSecret',
      'privateKey',
    ]);
  });

  test('wants a whole number for the App ID, and says where to find it', () => {
    for (const bad of [
      'abc',
      '4.2',
      '-1',
      '0',
      '1e3',
      '99999999999999999999',
    ]) {
      expect(appFormProblems({ ...fields, appId: bad }).appId).toContain(
        'number',
      );
    }
    expect(appFormProblems({ ...fields, appId: ' 42 ' })).toEqual({});
  });

  test('catches the Client ID pasted as the App ID', () => {
    expect(appFormProblems({ ...fields, clientId: '42' }).clientId).toContain(
      'That is the App ID',
    );
  });

  test('wants a PEM private key, not a file name', () => {
    expect(
      appFormProblems({ ...fields, privateKey: 'my-app.private-key.pem' })
        .privateKey,
    ).toContain('.pem');
  });

  test('keeps the lengths the server accepts', () => {
    expect(
      appFormProblems({ ...fields, clientId: 'x'.repeat(256) }).clientId,
    ).toBeDefined();
    expect(
      appFormProblems({ ...fields, clientSecret: 'x'.repeat(1025) })
        .clientSecret,
    ).toBeDefined();
    expect(
      appFormProblems({ ...fields, privateKey: PEM + 'x'.repeat(16384) })
        .privateKey,
    ).toBeDefined();
  });
});

describe('the webhook state', () => {
  const of = (webhook: unknown) =>
    viewOf(status({ app: { ...savedApp, webhook } })).app?.webhook;

  test('set and not_set are kept, unmanaged and anything else is nothing', () => {
    expect(of('set')).toBe('set');
    expect(of('not_set')).toBe('not_set');
    expect(of('unmanaged')).toBe('');
    expect(of('something-new')).toBe('');
    expect(of(undefined)).toBe('');
  });

  test('unmanaged says nothing', () => {
    const app = viewOf(status()).app;
    expect(app && webhookNotice(app, true)).toBeNull();
  });

  test('set says instant updates are on, with no retry', () => {
    const app = viewOf(status({ app: { ...savedApp, webhook: 'set' } })).app;
    const n = app && webhookNotice(app, true);
    expect(n?.text).toContain('Instant updates are on');
    expect(n?.retry).toBe(false);
  });

  test('not_set on a public address says what still works and offers a retry', () => {
    const app = viewOf(
      status({ app: { ...savedApp, webhook: 'not_set' } }),
    ).app;
    const n = app && webhookNotice(app, true);
    expect(n?.text).toContain('could not be set');
    expect(n?.text).toContain('still works');
    expect(n?.retry).toBe(true);
  });

  test('not_set on a private address explains it and offers no retry', () => {
    const app = viewOf(
      status({ app: { ...savedApp, webhook: 'not_set' } }),
    ).app;
    const n = app && webhookNotice(app, false);
    expect(n?.text).toContain("can't reach");
    expect(n?.retry).toBe(false);
  });

  const notSet = () =>
    viewOf(status({ app: { ...savedApp, webhook: 'not_set' } })).app;

  test.each([
    ['bad_credentials', /private key/i, /App ID/],
    ['not_found', /find this app/i, /App ID/],
    ['unavailable', /GitHub had a problem/i, /try again/i],
    ['network', /could not reach GitHub/i, /network/i],
    ['other', /refused/i, /settings on GitHub/i],
  ] as const)(
    'a %s failure says why and what to check',
    (failure, why, check) => {
      const app = notSet();
      const n = app && webhookNotice(app, true, failure);
      expect(n?.text).toMatch(why);
      expect(n?.text).toMatch(check);
      expect(n?.text).toContain('could not be set');
      expect(n?.retry).toBe(true);
    },
  );

  test('a failure is ignored once the webhook is set', () => {
    const app = viewOf(status({ app: { ...savedApp, webhook: 'set' } })).app;
    const n = app && webhookNotice(app, true, 'network');
    expect(n?.text).toContain('Instant updates are on');
  });

  test('a server app has no webhook to retry', () => {
    const app = viewOf(
      status({ app: { ...serverApp, webhook: 'not_set' } }),
    ).app;
    expect(app && webhookNotice(app, true)?.retry).toBe(false);
  });
});

describe('missing permissions', () => {
  const perm = (over: Record<string, unknown>) => ({
    name: 'pull_requests',
    required: 'write',
    granted: 'read',
    optional: false,
    ...over,
  });
  const lines = (missing: unknown) => {
    const app = viewOf(
      status({ app: { ...savedApp, missingPermissions: missing } }),
    ).app;
    return app ? missingPermissionLines(app) : null;
  };

  test('null means not checked and says nothing', () => {
    expect(lines(null)).toEqual([]);
  });

  test('an empty list says nothing', () => {
    expect(lines([])).toEqual([]);
  });

  test('names each required one in plain words, with what it needs and has', () => {
    expect(
      lines([
        perm({}),
        perm({ name: 'checks', required: 'read', granted: 'none' }),
        perm({ name: 'repository_hooks', required: 'write', granted: 'none' }),
      ]),
    ).toEqual([
      'Pull requests: needs write access, has read access',
      'Checks: needs read access, has no access',
      'Repository hooks: needs write access, has no access',
    ]);
  });

  test('optional ones are not warned about', () => {
    expect(
      lines([
        perm({ name: 'workflows', optional: true, granted: 'none' }),
        perm({ name: 'vulnerability_alerts', optional: true }),
      ]),
    ).toEqual([]);
  });

  test('optional ones the app lacks are listed apart, with what they unlock', () => {
    const optional = (missing: unknown) => {
      const app = viewOf(
        status({ app: { ...savedApp, missingPermissions: missing } }),
      ).app;
      return app ? optionalPermissionLines(app) : null;
    };
    expect(
      optional([
        perm({}),
        perm({
          name: 'secret_scanning_alerts',
          optional: true,
          granted: 'none',
        }),
        perm({ name: 'security_events', optional: true, granted: 'none' }),
        perm({ name: 'deployments', optional: true, granted: 'read' }),
        perm({ name: 'workflows', optional: true, granted: 'none' }),
      ]),
    ).toEqual([
      'Secret scanning alerts: leaked secrets',
      'Security events: code scanning alerts',
      'Deployments: failed deployments',
      'Workflows',
    ]);
    expect(optional([perm({})])).toEqual([]);
    expect(optional(null)).toEqual([]);
  });

  test('an entry this page cannot read is skipped, not guessed', () => {
    expect(lines([perm({ required: 'admin' }), 'x', perm({})])).toEqual([
      'Pull requests: needs write access, has read access',
    ]);
  });
});

describe('installations', () => {
  const perm = {
    name: 'contents',
    required: 'read',
    granted: 'none',
    optional: false,
  };
  const installations = (list: unknown) =>
    viewOf(status({ app: { ...savedApp, installations: list } })).app
      ?.installations;

  test('keeps each one that lacks something, under its account', () => {
    expect(
      installations([
        { id: 1, accountLogin: 'octo-demo', missingPermissions: [] },
        { id: 2, accountLogin: 'acme-demo', missingPermissions: [perm] },
      ]),
    ).toEqual([
      {
        id: 2,
        name: 'acme-demo',
        missing: [{ name: 'contents', need: 'read', have: 'none' }],
      },
    ]);
  });

  test('one that could not be checked is kept with no verdict', () => {
    expect(
      installations([
        { id: 3, accountLogin: 'acme-demo', missingPermissions: null },
      ]),
    ).toEqual([{ id: 3, name: 'acme-demo', missing: null }]);
  });

  test('an account never recorded is named by the installation ID', () => {
    expect(
      installations([
        { id: 4, accountLogin: '', missingPermissions: [perm] },
      ])?.[0]?.name,
    ).toBe('Installation 4');
  });

  test('optional permissions alone are nothing to say', () => {
    expect(
      installations([
        {
          id: 5,
          accountLogin: 'acme-demo',
          missingPermissions: [{ ...perm, optional: true }],
        },
      ]),
    ).toEqual([]);
  });

  test('a list or entry this page cannot read is left out', () => {
    expect(installations(undefined)).toEqual([]);
    expect(
      installations([
        'x',
        { accountLogin: 'acme-demo', missingPermissions: [perm] },
        { id: 6, accountLogin: 'acme-demo', missingPermissions: 'all' },
      ]),
    ).toEqual([]);
  });
});

describe('appBody', () => {
  test('sends webhook only when the box is ticked', () => {
    expect(appBody(fields)).not.toHaveProperty('webhook');
    expect(appBody({ ...fields, webhook: true })).toMatchObject({
      webhook: true,
    });
  });

  test('sends the App ID as a number and trims the plain fields', () => {
    expect(
      appBody({ ...fields, appId: ' 42 ', clientId: ' Iv1.demo ' }),
    ).toEqual({
      appId: 42,
      clientId: 'Iv1.demo',
      clientSecret: 'shh',
      privateKey: PEM.trim(),
    });
  });
});

describe('saveGitHubApp', () => {
  const change = (over: Record<string, unknown> = {}) => ({
    status: status({ app: savedApp }),
    signInRemoved: false,
    revoked: null,
    ...over,
  });

  test('puts the body as JSON for the session', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const r = await saveGitHubApp(fields, async (url, init) => {
      calls.push({ url, init });
      return json(change({ signInRemoved: true, revoked: true }));
    });
    expect(calls[0]?.url).toBe('/api/v1/connections/github/app');
    expect(calls[0]?.init?.method).toBe('PUT');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual(appBody(fields));
    expect(r).toMatchObject({
      kind: 'saved',
      signInRemoved: true,
      revoked: 'revoked',
    });
    if (r.kind === 'saved') expect(r.view.app?.name).toBe('demo-forge-board');
  });

  test.each([
    ['bad_credentials', 'bad_credentials'],
    ['not_found', 'not_found'],
    ['unavailable', 'unavailable'],
    ['network', 'network'],
    ['other', 'other'],
    ['something-new', 'other'],
    [undefined, ''],
    [42, ''],
  ])('a save answering webhookFailure %p reads as %p', async (sent, read) => {
    const r = await saveGitHubApp(fields, async () =>
      json(change({ webhookFailure: sent })),
    );
    expect(r).toMatchObject({ kind: 'saved', webhookFailure: read });
  });

  test('a 400 names the field it is about', async () => {
    const r = await saveGitHubApp(fields, async () =>
      json({ error: 'private key is not this app', field: 'privateKey' }, 400),
    );
    expect(r).toEqual({
      kind: 'invalid',
      field: 'privateKey',
      message: 'private key is not this app',
    });
  });

  test('a 400 shows the form labels, not the API names', async () => {
    const r = await saveGitHubApp(fields, async () =>
      json(
        {
          error:
            'privateKey is not a private key; check appId, clientId and clientSecret',
          field: 'privateKey',
        },
        400,
      ),
    );
    expect(r).toEqual({
      kind: 'invalid',
      field: 'privateKey',
      message:
        'Private key is not a private key; check App ID, Client ID and Client secret',
    });
  });

  test('a 400 for a field this page does not have is a form-wide message', async () => {
    const r = await saveGitHubApp(fields, async () =>
      json({ error: 'nope', field: 'webhook' }, 400),
    );
    expect(r).toEqual({ kind: 'invalid', field: null, message: 'nope' });
  });

  test('a 400 without a message still says nothing was saved', async () => {
    const r = await saveGitHubApp(fields, async () => json({}, 400));
    expect(r.kind).toBe('invalid');
    if (r.kind === 'invalid') expect(r.message).toContain('Nothing was saved');
  });

  test('409 says the server cannot store secrets', async () => {
    const r = await saveGitHubApp(fields, async () => json({}, 409));
    expect(r).toMatchObject({ kind: 'failed', applied: false });
    if (r.kind === 'failed') expect(r.message).toContain('encryption key');
  });

  test('502 says GitHub could not be asked and nothing was saved', async () => {
    const r = await saveGitHubApp(fields, async () => json({}, 502));
    expect(r).toMatchObject({ kind: 'failed', applied: false });
    if (r.kind === 'failed') {
      expect(r.message).toContain('GitHub');
      expect(r.message).toContain('Nothing was saved');
    }
  });

  test('500 and a lost answer say it may already be in effect', async () => {
    for (const answer of [
      async () => json({}, 500),
      async () => {
        throw new TypeError('network');
      },
      async () => json({ hello: 1 }),
    ]) {
      const r = await saveGitHubApp(fields, answer);
      expect(r).toMatchObject({ kind: 'failed', applied: true });
      if (r.kind === 'failed') {
        expect(r.message).toContain('may already');
        expect(r.message).toContain('again');
      }
    }
  });

  test('reads what happened to the sign-in the replaced app had', async () => {
    const answer = async (revoked: unknown) =>
      saveGitHubApp(fields, async () => json(change({ revoked })));
    expect(await answer(false)).toMatchObject({ revoked: 'not-revoked' });
    expect(await answer(null)).toMatchObject({ revoked: 'not-tried' });
  });

  test('another refusal says nothing was saved', async () => {
    const r = await saveGitHubApp(fields, async () => json({}, 403));
    expect(r).toMatchObject({ kind: 'failed', applied: false });
    if (r.kind === 'failed') {
      expect(r.message).toContain('refused');
    }
  });

  test('a timeout answer may already be in effect', async () => {
    const r = await saveGitHubApp(fields, async () => json({}, 408));
    expect(r).toMatchObject({ kind: 'failed', applied: true });
  });

  test('401 sends the person to sign in', async () => {
    expect((await saveGitHubApp(fields, async () => json({}, 401))).kind).toBe(
      'signed-out',
    );
  });

  test('never echoes a secret in a message', async () => {
    const r = await saveGitHubApp(fields, async () => json({}, 500));
    expect(JSON.stringify(r)).not.toContain('shh');
  });
});

describe('savedNotice', () => {
  test('says the app is in effect and what GitHub cannot check', () => {
    const n = savedNotice('demo-forge-board', {
      signInRemoved: false,
      revoked: 'not-tried',
    });
    expect(n).toContain('Saved demo-forge-board');
    expect(n).toContain('in effect');
    expect(n).toContain('client secret');
    expect(n).toContain('sign in');
    expect(n).not.toContain('revoke');
  });

  test('says what became of the sign-in of the app it replaced', () => {
    expect(
      savedNotice('a', { signInRemoved: true, revoked: 'revoked' }),
    ).toContain('GitHub revoked its access');
    expect(
      savedNotice('a', { signInRemoved: true, revoked: 'not-revoked' }),
    ).toContain('did not confirm');
  });
});
