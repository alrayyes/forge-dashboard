import { describe, expect, test } from 'bun:test';
import {
  appReturn,
  checkOwner,
  manifestPermissions,
  postManifest,
  startManifest,
  webhookChoice,
} from './create-app';

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { 'Content-Type': 'application/json' },
  });

const started = {
  postUrl: 'https://github.com/settings/apps/new?state=abc',
  manifest: { name: 'forge-board-1', url: 'https://board.example' },
  expiresAt: '2026-12-05T13:45:00Z',
};

describe('checkOwner', () => {
  test('my account needs nothing typed', () => {
    expect(checkOwner('account', '')).toBe('');
  });
  test('an organization must be named', () => {
    expect(checkOwner('organization', '  ')).toMatch(/Enter the organization/);
  });
  test('a name that is not a GitHub login is refused, with why', () => {
    for (const bad of ['a b', '-a', 'a-', 'a--b', 'a/b', 'x'.repeat(40)]) {
      expect(checkOwner('organization', bad)).toMatch(/letters, numbers/);
    }
  });
  test('a login passes, spaces around it ignored', () => {
    expect(checkOwner('organization', ' octo-demo ')).toBe('');
  });
});

describe('webhookChoice', () => {
  test('on by default for a public address', () => {
    expect(webhookChoice(true)).toEqual({
      checked: true,
      disabled: false,
      reason: '',
    });
  });
  test('off and locked for a private one, with the reason', () => {
    const c = webhookChoice(false);
    expect(c.checked).toBe(false);
    expect(c.disabled).toBe(true);
    expect(c.reason).toMatch(/GitHub can't reach/);
  });
});

test('the permissions asked for are listed in words', () => {
  expect(manifestPermissions().join(' ')).toMatch(/read and write/i);
});

describe('startManifest', () => {
  test('posts the choices and returns what to send to GitHub', async () => {
    let seen: unknown = null;
    const result = await startManifest(
      { owner: ' octo-demo ', webhook: true },
      async (url, init) => {
        seen = {
          url,
          method: init?.method,
          body: JSON.parse(String(init?.body)),
        };
        return json(started);
      },
    );
    expect(seen).toEqual({
      url: '/api/v1/connections/github/app/manifest',
      method: 'POST',
      body: { owner: 'octo-demo', webhook: true, returnTo: 'settings' },
    });
    expect(result).toEqual({ kind: 'started', start: started });
  });

  test('my account sends no owner', async () => {
    let body: Record<string, unknown> = {};
    await startManifest({ owner: '', webhook: false }, async (_u, init) => {
      body = JSON.parse(String(init?.body));
      return json(started);
    });
    expect(body).toEqual({ webhook: false, returnTo: 'settings' });
  });

  test.each([
    'https://evil.example/?state=x',
    'http://github.com/settings/apps/new',
    'https://github.com.evil.example/settings/apps/new',
    'https://github.com@evil.example/settings/apps/new',
    '//github.com/settings/apps/new',
    'https://github.com:8443/settings/apps/new',
    'javascript:alert(1)',
    '',
  ])('a postUrl of %p is not followed', async (postUrl) => {
    const result = await startManifest(
      { owner: '', webhook: false },
      async () => json({ ...started, postUrl }),
    );
    expect(result.kind).toBe('failed');
  });

  test.each([
    'https://github.com/settings/apps/new?state=abc',
    'https://github.com/organizations/octo-demo/settings/apps/new?state=abc',
  ])('a postUrl of %p is followed', async (postUrl) => {
    const result = await startManifest(
      { owner: '', webhook: false },
      async () => json({ ...started, postUrl }),
    );
    expect(result.kind).toBe('started');
  });

  test('a manifest that is not an object is not posted', async () => {
    const result = await startManifest(
      { owner: '', webhook: false },
      async () => json({ ...started, manifest: 'x' }),
    );
    expect(result.kind).toBe('failed');
  });

  test('409 says the encryption key is missing, and that nothing changed', async () => {
    const result = await startManifest(
      { owner: '', webhook: false },
      async () => json({ error: 'x' }, 409),
    );
    expect(result).toMatchObject({ kind: 'failed' });
    if (result.kind === 'failed') {
      expect(result.message).toMatch(/encryption key/);
      expect(result.message).not.toMatch(/public address/);
      expect(result.message).toMatch(/Nothing was changed on GitHub/);
    }
  });

  test('400 marks the owner field', async () => {
    const result = await startManifest(
      { owner: 'bad', webhook: false },
      async () => json({ error: 'x' }, 400),
    );
    expect(result).toMatchObject({ kind: 'failed', field: 'owner' });
  });

  test('401 means signed out', async () => {
    const result = await startManifest(
      { owner: '', webhook: false },
      async () => json({}, 401),
    );
    expect(result).toEqual({ kind: 'signed-out' });
  });

  test('a 500 or a lost answer says to try again', async () => {
    for (const f of [
      async () => json({}, 500),
      async () => {
        throw new Error('offline');
      },
    ]) {
      const result = await startManifest({ owner: '', webhook: false }, f);
      expect(result).toMatchObject({ kind: 'failed' });
      if (result.kind === 'failed') expect(result.message).toMatch(/Try again/);
    }
  });
});

describe('postManifest', () => {
  test('submits a hidden form to GitHub with the manifest as one field, then removes it', () => {
    const calls: Array<{ method: string; action: string; manifest: string }> =
      [];
    const fields: Array<{ name: string; value: string }> = [];
    const removed: unknown[] = [];
    const form = {
      method: '',
      action: '',
      hidden: false,
      append(input: { name: string; value: string }) {
        fields.push(input);
      },
      submit() {
        calls.push({
          method: this.method,
          action: this.action,
          manifest: fields[0]?.value ?? '',
        });
      },
      remove() {
        removed.push(this);
      },
    };
    const doc = {
      createElement: (tag: string) =>
        tag === 'form' ? form : { name: '', value: '', type: '' },
      body: { append() {} },
    };
    postManifest(started, doc as unknown as Document);
    expect(calls).toEqual([
      {
        method: 'post',
        action: started.postUrl,
        manifest: JSON.stringify(started.manifest),
      },
    ]);
    expect(fields[0]?.name).toBe('manifest');
    expect(removed).toHaveLength(1);
  });
});

describe('appReturn', () => {
  test('no query says nothing', () => {
    expect(appReturn('', false)).toEqual({
      message: '',
      webhookNotSet: false,
      claims: false,
    });
  });

  test('app_creation_failed: nothing was made, start again', () => {
    const r = appReturn('?error=app_creation_failed&forge=github', false);
    expect(r.message).toMatch(/GitHub did not create the app/);
    expect(r.message).toMatch(/nothing was saved/);
    expect(r.message).toMatch(/Start again/);
    expect(r.claims).toBe(true);
  });

  test('save_failed with no app: delete the app on GitHub and start again', () => {
    const r = appReturn('?error=save_failed&forge=github', false);
    expect(r.message).toMatch(/Delete the app on GitHub/);
    expect(r.message).toMatch(/start again/i);
    expect(r.claims).toBe(true);
  });

  test('save_failed with an app in effect is a sign-in error, left to the page', () => {
    expect(appReturn('?error=save_failed&forge=github', true)).toEqual({
      message: '',
      webhookNotSet: false,
      claims: false,
    });
  });

  test('apply_failed says it is saved, to check and repeat, never to start again', () => {
    for (const hasApp of [true, false]) {
      const r = appReturn('?error=apply_failed&forge=github', hasApp);
      expect(r.message).toMatch(/saved/);
      expect(r.message).toMatch(/Check/);
      expect(r.message).not.toMatch(/start again/i);
      expect(r.claims).toBe(true);
    }
  });

  test('invalid_state with no app says the attempt expired, start again', () => {
    const r = appReturn('?error=invalid_state&forge=github', false);
    expect(r.message).toMatch(/expired|not started here/);
    expect(r.message).toMatch(/Start again/);
    expect(r.claims).toBe(true);
  });

  test("app_save_failed and app_invalid_state are always this card's", () => {
    for (const hasApp of [true, false]) {
      const saved = appReturn('?error=app_save_failed&forge=github', hasApp);
      expect(saved.message).toMatch(/Delete the app on GitHub/);
      expect(saved.claims).toBe(true);
      const state = appReturn('?error=app_invalid_state&forge=github', hasApp);
      expect(state.message).toMatch(/Start again/);
      expect(state.claims).toBe(true);
    }
  });

  test('a forgejo return is not ours', () => {
    expect(
      appReturn('?error=app_creation_failed&forge=forgejo', false).claims,
    ).toBe(false);
  });

  test('webhook=not_set says the app is saved without instant updates', () => {
    const r = appReturn('?webhook=not_set', true);
    expect(r.webhookNotSet).toBe(true);
    expect(r.message).toBe('');
  });
});
