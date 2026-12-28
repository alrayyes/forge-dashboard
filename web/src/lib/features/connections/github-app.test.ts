import { describe, expect, test } from 'bun:test';
import {
  appBody,
  appFormProblems,
  differentAppConfirmation,
  viewOf as parse,
  permissionInfo,
  permissionSteps,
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
  active: true,
  appId: 42,
  clientId: 'Iv1.demo',
  slug: 'demo-forge-board',
  name: 'demo-forge-board',
  owner: 'octo-demo',
  settingsUrl: 'https://github.com/apps/demo-forge-board',
  missingPermissions: null,
  webhook: 'unmanaged',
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
  test('names the saved app and links to its settings', () => {
    const view = viewOf(status());
    expect(view.app?.name).toBe('demo-forge-board');
    expect(view.app?.settingsUrl).toBe(
      'https://github.com/apps/demo-forge-board',
    );
  });

  test('an app with no name, slug or settings is named by its ID', () => {
    const view = viewOf(
      status({
        app: { ...savedApp, name: '', slug: '', settingsUrl: '' },
      }),
    );
    expect(view.app?.name).toBe('App ID 42');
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
      replacement: null,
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

  test('an unreadable saved app is a recovery, with no app', () => {
    const view = viewOf(status({ savedUnreadable: true, app: null }));
    expect(view.unreadable).toBe(true);
    expect(view.app).toBeNull();
  });

  test('a link that is not https is dropped', () => {
    const view = viewOf(
      status({
        app: { ...savedApp, settingsUrl: 'javascript:alert(1)' },
      }),
    );
    expect(view.app?.settingsUrl).toBe('');
  });

  test('a body that is not a status shows nothing', () => {
    expect(parse(null)).toBeNull();
    expect(parse({ app: 'x' })).toBeNull();
    expect(parse({ app: { name: 'x' }, savedUnreadable: false })).toBeNull();
  });
});

describe('differentAppConfirmation', () => {
  const c = differentAppConfirmation('demo-forge-board');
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
    const quiet = read({
      missingPermissions: [],
      installations: [
        {
          id: 1,
          accountLogin: 'acme-demo',
          missingPermissions: [
            { ...lacking, name: 'deployments', optional: true },
          ],
        },
      ],
    });
    expect(quiet && recheckNotice(quiet)).toBe(
      'Checked again. The app has every permission the board needs.',
    );
    const unknown = read({ missingPermissions: null });
    expect(unknown && recheckNotice(unknown)).toBe(
      "Checked again. GitHub could not be asked, so the app's permissions are unknown.",
    );
  });
});

describe('removeConfirmation', () => {
  test('a removal names the app, what is lost and what stays', () => {
    const c = removeConfirmation({ name: 'demo-forge-board' });
    expect(c.heading).toBe('Remove demo-forge-board?');
    const text = c.paragraphs.join(' ');
    expect(text).toContain('including its secrets');
    expect(text).toContain('no GitHub App');
    expect(text).toContain('demo-forge-board stays on GitHub');
    expect(text).toContain('applies at once');
    expect(text).not.toMatch(/restart|server/i);
    expect(c.confirm).toBe('Confirm removal');
  });

  test('with no readable app it still names what is lost', () => {
    const c = removeConfirmation({ name: null });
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
        status: status({ app: null }),
        signInRemoved: false,
        revoked: null,
      });
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/v1/connections/github/app');
    expect(calls[0]?.init?.method).toBe('DELETE');
    expect(calls[0]?.init?.credentials).toBe('same-origin');
    expect(r.kind).toBe('removed');
    if (r.kind === 'removed') expect(r.view.app).toBeNull();
  });

  test('reads what happened to the sign-in', async () => {
    const answer = (signInRemoved: boolean, revoked: unknown) =>
      removeGitHubApp(async () =>
        json({ status: status({ app: null }), signInRemoved, revoked }),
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
    expect(removedNotice({ signInRemoved: false, revoked: 'not-tried' })).toBe(
      'Removed the saved app.',
    );
  });

  test('says whether GitHub revoked the access', () => {
    expect(
      removedNotice({ signInRemoved: true, revoked: 'revoked' }),
    ).toContain('GitHub revoked its access');
    expect(
      removedNotice({ signInRemoved: true, revoked: 'not-revoked' }),
    ).toContain('did not confirm');
    expect(
      removedNotice({ signInRemoved: true, revoked: 'not-tried' }),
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
});

describe('missing permissions', () => {
  const perm = (over: Record<string, unknown>) => ({
    name: 'pull_requests',
    required: 'write',
    granted: 'read',
    optional: false,
    ...over,
  });
  const appWith = (missing: unknown) =>
    viewOf(status({ app: { ...savedApp, missingPermissions: missing } })).app;
  const required = (missing: unknown) => appWith(missing)?.missing;
  const optional = (missing: unknown) => appWith(missing)?.optionalMissing;

  test('null means not checked and says nothing', () => {
    expect(required(null)).toEqual([]);
    expect(optional(null)).toEqual([]);
  });

  test('an empty list says nothing', () => {
    expect(required([])).toEqual([]);
  });

  test('keeps each required one with the level it needs', () => {
    expect(
      required([
        perm({}),
        perm({ name: 'checks', required: 'read', granted: 'none' }),
      ]),
    ).toEqual([
      { name: 'pull_requests', need: 'write' },
      { name: 'checks', need: 'read' },
    ]);
  });

  test('optional ones are kept apart from the required, with their level', () => {
    const missing = [
      perm({ name: 'workflows', optional: true, granted: 'none' }),
      perm({
        name: 'deployments',
        required: 'read',
        optional: true,
        granted: 'none',
      }),
    ];
    expect(required(missing)).toEqual([]);
    expect(optional(missing)).toEqual([
      { name: 'workflows', need: 'write' },
      { name: 'deployments', need: 'read' },
    ]);
  });

  test('an entry this page cannot read is skipped, not guessed', () => {
    expect(required([perm({ required: 'admin' }), 'x', perm({})])).toEqual([
      { name: 'pull_requests', need: 'write' },
    ]);
  });
});

describe('permissionInfo', () => {
  test.each([
    ['repository_hooks', 'Webhooks'],
    ['security_events', 'Code scanning alerts'],
    ['vulnerability_alerts', 'Dependabot alerts'],
    ['statuses', 'Commit statuses'],
  ])('%s is called what GitHub settings call it', (name, label) => {
    expect(permissionInfo(name).label).toBe(label);
  });

  test('says what a permission is for', () => {
    expect(permissionInfo('actions').gives).toBe(
      'See, start, rerun and cancel runs',
    );
    // The board cannot create or edit an issue.
    expect(permissionInfo('issues').gives).toBe(
      'Close, reopen and comment on issues',
    );
  });

  test('one this page does not know is said as words, with no claim', () => {
    expect(permissionInfo('some_new_thing')).toEqual({
      label: 'Some new thing',
      gives: '',
    });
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
        missing: [{ name: 'contents', need: 'read' }],
        optional: [],
        settingsUrl: '',
      },
    ]);
  });

  test('one that could not be checked is kept with no verdict', () => {
    expect(
      installations([
        { id: 3, accountLogin: 'acme-demo', missingPermissions: null },
      ]),
    ).toEqual([
      {
        id: 3,
        name: 'acme-demo',
        missing: null,
        optional: [],
        settingsUrl: '',
      },
    ]);
  });

  test('an account never recorded is named by the installation ID', () => {
    expect(
      installations([
        { id: 4, accountLogin: '', missingPermissions: [perm] },
      ])?.[0]?.name,
    ).toBe('Installation 4');
  });

  test('optional ones it has not accepted are kept apart, by name', () => {
    expect(
      installations([
        {
          id: 5,
          accountLogin: 'acme-demo',
          missingPermissions: [
            { ...perm, name: 'deployments', optional: true },
          ],
        },
      ]),
    ).toEqual([
      {
        id: 5,
        name: 'acme-demo',
        missing: [],
        optional: [{ name: 'deployments', need: 'read' }],
        settingsUrl: '',
      },
    ]);
  });

  test('an optional one the app itself lacks is not the installation’s to accept', () => {
    const lacked = { ...perm, name: 'deployments', optional: true };
    expect(
      viewOf(
        status({
          app: {
            ...savedApp,
            missingPermissions: [lacked],
            installations: [
              {
                id: 5,
                accountLogin: 'acme-demo',
                missingPermissions: [lacked],
              },
            ],
          },
        }),
      ).app?.installations,
    ).toEqual([]);
  });

  // The app's lack of the level above read hides only that level: an
  // installation that hasn't accepted read is still told so.
  test('writing over an optional read is listed, apart from the read', () => {
    const write = {
      name: 'deployments',
      required: 'write',
      granted: 'read',
      optional: true,
    };
    const nothing = { ...write, required: 'read', granted: 'none' };
    const app = viewOf(
      status({
        app: {
          ...savedApp,
          missingPermissions: [write],
          installations: [
            {
              id: 5,
              accountLogin: 'acme-demo',
              missingPermissions: [nothing],
            },
          ],
        },
      }),
    ).app;
    expect(app?.optionalMissing).toEqual([
      { name: 'deployments', need: 'write' },
    ]);
    expect(app?.installations.map((i) => i.optional)).toEqual([
      [{ name: 'deployments', need: 'read' }],
    ]);
  });

  test('the write level of deployments says what it is for', () => {
    expect(permissionInfo('deployments', 'write')).toEqual({
      label: 'Deployments',
      gives: 'Approve waiting deployments',
    });
    expect(permissionInfo('deployments', 'read').gives).toBe(
      'What was deployed, and failed deployments',
    );
  });

  test('a required one the app itself lacks is left out of an installation', () => {
    const lacked = { ...perm, name: 'issues', required: 'write' };
    const own = { ...perm };
    const view = viewOf(
      status({
        app: {
          ...savedApp,
          missingPermissions: [lacked],
          installations: [
            {
              id: 5,
              accountLogin: 'acme-demo',
              missingPermissions: [lacked, own],
            },
            {
              id: 6,
              accountLogin: 'globex-demo',
              missingPermissions: [lacked],
            },
          ],
        },
      }),
    ).app;
    expect(view?.installations.map((i) => [i.name, i.missing])).toEqual([
      ['acme-demo', [{ name: 'contents', need: 'read' }]],
    ]);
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

  test('a form that does not ask for the App ID sends none (#8409)', () => {
    const short = { ...fields, appId: undefined };
    expect(appFormProblems(short)).toEqual({});
    expect(appBody(short)).not.toHaveProperty('appId');
  });

  // The server turns the webhook on when neither is said.
  test('without an App ID the webhook choice is always said (#8409)', () => {
    const short = { ...fields, appId: undefined };
    expect(appBody(short)).toMatchObject({ webhook: false });
    expect(appBody({ ...short, webhook: true })).toMatchObject({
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

  test.each([
    [409, 'last_way_in'],
    [503, 'ways_in_unreadable'],
  ])('%s %s says why and that nothing was saved', async (code, name) => {
    const r = await saveGitHubApp(fields, async () =>
      json({ error: 'the reason', code: name }, code),
    );
    expect(r).toMatchObject({
      kind: 'failed',
      applied: false,
      message: 'Nothing was saved: the reason.',
    });
  });

  test.each([
    [409, 'last_way_in'],
    [503, 'ways_in_unreadable'],
  ])('a removal refused with %s %s says why', async (code, name) => {
    const r = await removeGitHubApp(async () =>
      json({ error: 'the reason', code: name }, code),
    );
    expect(r).toEqual({ kind: 'failed', message: 'Not removed: the reason.' });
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
  test('an app held until the board has an owner is not called in effect', () => {
    const n = savedNotice(
      'demo-forge-board',
      { signInRemoved: false, revoked: 'not-tried' },
      true,
    );
    expect(n).toContain('Saved demo-forge-board.');
    expect(n).not.toContain('in effect');
  });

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

describe('where permissions are changed', () => {
  const app = (over: Record<string, unknown>) =>
    viewOf(status({ app: { ...savedApp, ...over } })).app;
  const lacking = {
    name: 'deployments',
    required: 'read',
    granted: 'none',
    optional: true,
  };
  const page = 'https://github.com/organizations/acme-demo/settings';

  test("keeps the app's permissions page and each installation's page", () => {
    const got = app({
      permissionsUrl: `${page}/apps/demo-forge-board/permissions`,
      installations: [
        {
          id: 7,
          accountLogin: 'acme-demo',
          settingsUrl: `${page}/installations/7`,
          missingPermissions: [lacking],
        },
      ],
    });
    expect(got?.permissionsUrl).toBe(
      `${page}/apps/demo-forge-board/permissions`,
    );
    expect(got?.installations[0]?.settingsUrl).toBe(`${page}/installations/7`);
  });

  test.each([undefined, '', 'javascript:alert(1)', 'http://github.com/x', 7])(
    'offers no link for %p',
    (bad) => {
      const got = app({
        permissionsUrl: bad,
        installations: [
          {
            id: 7,
            accountLogin: 'acme-demo',
            settingsUrl: bad,
            missingPermissions: [lacking],
          },
        ],
      });
      expect(got?.permissionsUrl).toBe('');
      expect(got?.installations[0]?.settingsUrl).toBe('');
    },
  );
});

test('the access token permission says what it is for (#8767)', () => {
  expect(permissionInfo('organization_personal_access_tokens')).toEqual({
    label: 'Personal access tokens (organization)',
    gives: 'Expiring access tokens under Needs you',
  });
});

test('the organization permissions say what they are for (#8764)', () => {
  expect(permissionInfo('organization_administration')).toEqual({
    label: 'Organization administration',
    gives: 'Included Actions use on Insights',
  });
  expect(permissionInfo('organization_plan')).toEqual({
    label: 'Organization plan',
    gives: "The organization's plan, for what is left of that use",
  });
});

test('the account plan permission says where it is and what it is for (#8764)', () => {
  expect(permissionInfo('plan')).toEqual({
    label: 'Plan (account permission)',
    gives: 'Included Actions use of your own account on Insights',
  });
});

describe('the steps for turning a permission on (#8911)', () => {
  test.each([
    ['contents', 'write', 'Repository', 'Contents', 'Read and write'],
    ['repository_hooks', 'write', 'Repository', 'Webhooks', 'Read and write'],
    [
      'security_events',
      'read',
      'Repository',
      'Code scanning alerts',
      'Read-only',
    ],
    ['deployments', 'write', 'Repository', 'Deployments', 'Read and write'],
    ['members', 'read', 'Organization', 'Members', 'Read-only'],
    [
      'organization_administration',
      'read',
      'Organization',
      'Administration',
      'Read-only',
    ],
    [
      'organization_plan',
      'read',
      'Organization',
      'Organization plan',
      'Read-only',
    ],
    [
      'organization_personal_access_tokens',
      'read',
      'Organization',
      'Personal access tokens',
      'Read-only',
    ],
    ['plan', 'read', 'Account', 'Plan', 'Read-only'],
  ] as const)('%s at %s', (name, need, section, label, level) => {
    expect(permissionSteps([{ name, need }]).set).toEqual([
      { key: `${name}:${need}`, section, label, level },
    ]);
  });

  const repo = { name: 'contents', need: 'write' } as const;
  const org = { name: 'members', need: 'read' } as const;
  const account = { name: 'plan', need: 'read' } as const;

  test.each([
    ['a repository one is accepted on installations', [repo], true, false],
    ['an organization one is accepted on installations', [org], true, false],
    ['the account one only needs GitHub linked again', [account], false, true],
    ['both kinds need both', [repo, account], true, true],
  ])('%s', (_, items, accept, relink) => {
    expect(permissionSteps(items)).toMatchObject({ accept, relink });
  });

  test('keeps every installation page, lacking something or not', () => {
    const page = 'https://github.com/settings/installations';
    const view = viewOf(
      status({
        app: {
          ...savedApp,
          installations: [
            {
              id: 1,
              accountLogin: 'octo-demo',
              settingsUrl: `${page}/1`,
              missingPermissions: [],
            },
            {
              id: 2,
              accountLogin: '',
              settingsUrl: 'javascript:alert(1)',
              missingPermissions: null,
            },
          ],
        },
      }),
    );
    expect(view.app?.installationPages).toEqual([
      { id: 1, name: 'octo-demo', settingsUrl: `${page}/1` },
      { id: 2, name: 'Installation 2', settingsUrl: '' },
    ]);
  });
});
