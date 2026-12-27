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
  const words = manifestPermissions().join(' ');
  expect(words).toMatch(/read and write/i);
  expect(words).toMatch(/approve.*deployments/i);
  expect(words).toMatch(/your account's plan/i);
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

  test('started from the setup page, it asks to come back there', async () => {
    let body: Record<string, unknown> = {};
    await startManifest(
      { owner: '', webhook: true, returnTo: 'setup' },
      async (_u, init) => {
        body = JSON.parse(String(init?.body));
        return json(started);
      },
    );
    expect(body).toEqual({ webhook: true, returnTo: 'setup' });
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

  test.each([
    [409, 'last_way_in'],
    [503, 'ways_in_unreadable'],
  ])('%s %s says why, and that nothing changed', async (code, name) => {
    const result = await startManifest(
      { owner: '', webhook: false },
      async () => json({ error: 'the reason', code: name }, code),
    );
    expect(result).toEqual({
      kind: 'failed',
      message: 'Nothing was changed on GitHub: the reason.',
    });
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
    expect(appReturn('')).toEqual({
      message: '',
      webhookNotSet: false,
      oldSignIn: '',
    });
  });

  test('app_creation_failed: nothing was made, start again', () => {
    const { message } = appReturn('?error=app_creation_failed&forge=github');
    expect(message).toMatch(/GitHub did not create the app/);
    expect(message).toMatch(/nothing was saved/);
    expect(message).toMatch(/Start again/);
  });

  test('app_save_failed: delete the app on GitHub and start again', () => {
    const { message } = appReturn('?error=app_save_failed&forge=github');
    expect(message).toMatch(/Delete the app on GitHub/);
    expect(message).toMatch(/start again/i);
  });

  test('apply_failed says it is saved, to check and repeat, never to start again', () => {
    const { message } = appReturn('?error=apply_failed&forge=github');
    expect(message).toMatch(/saved/);
    expect(message).toMatch(/Check/);
    expect(message).not.toMatch(/start again/i);
  });

  test('an old grant GitHub did not confirm revoking says where to revoke it', () => {
    const { oldSignIn } = appReturn('?revoke=not_confirmed');
    expect(oldSignIn).toMatch(/did not confirm it revoked/);
    expect(oldSignIn).toMatch(/Revoke it in your GitHub settings/);
  });

  test('an old grant GitHub was never asked about says so', () => {
    const { oldSignIn } = appReturn('?revoke=not_tried&webhook=not_set');
    expect(oldSignIn).toMatch(/was not asked to revoke/);
  });

  test('an unknown revoke code says nothing', () => {
    expect(appReturn('?revoke=toString').oldSignIn).toBe('');
  });

  test("the sign-in's own codes are not this card's", () => {
    for (const code of [
      'save_failed',
      'invalid_state',
      'app_invalid_state',
      'access_denied',
    ]) {
      expect(appReturn(`?error=${code}&forge=github`).message).toBe('');
    }
  });

  test('a forgejo return is not ours', () => {
    for (const code of [
      'app_creation_failed',
      'apply_failed',
      'app_save_failed',
    ]) {
      expect(appReturn(`?error=${code}&forge=forgejo`).message).toBe('');
    }
  });

  test('webhook=not_set says the app is saved without instant updates', () => {
    const r = appReturn('?webhook=not_set');
    expect(r.webhookNotSet).toBe(true);
    expect(r.message).toBe('');
  });
});
