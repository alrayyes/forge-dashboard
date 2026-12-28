import { describe, expect, test } from 'bun:test';
import {
  goneSentence,
  offGitHub,
  rememberReplaced,
  replacedNotice,
  replacementOf,
  replacementReturn,
  takeReplaced,
} from './replacement';
import { checkReplacement, startReplacement } from './replacement-api';

const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), {
    status: code,
    headers: { 'Content-Type': 'application/json' },
  });

const replacement = {
  oldAppGone: false,
  oldAppMissing: false,
  owner: 'octo-demo',
  ownerType: 'User',
  deleteUrl: 'https://github.com/settings/apps/demo-forge-board/advanced',
  appsUrl: 'https://github.com/settings/apps',
};

const status = (value: unknown) => ({
  app: { appId: 100200, name: 'demo-forge-board', missingPermissions: [] },
  canSave: true,
  publicAddress: true,
  savedUnreadable: false,
  urls: { homepage: '', callback: '', setup: '' },
  replacement: value,
});

const storage = () => {
  const items = new Map<string, string>();
  return () => ({
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  });
};

describe('replacementOf', () => {
  test('reads an unfinished replacement', () => {
    expect(replacementOf(replacement)).toEqual({
      oldAppGone: false,
      oldAppMissing: false,
      owner: 'octo-demo',
      organization: false,
      deleteUrl: replacement.deleteUrl,
      appsUrl: replacement.appsUrl,
    });
  });
  test('is none for null or what it cannot read', () => {
    for (const raw of [null, undefined, 'x', { owner: 'a' }]) {
      expect(replacementOf(raw)).toBeNull();
    }
  });
  test('counts an app GitHub no longer has as off GitHub', () => {
    expect(offGitHub(replacementOf(replacement))).toBe(false);
    expect(
      offGitHub(replacementOf({ ...replacement, oldAppMissing: true })),
    ).toBe(true);
    expect(offGitHub(replacementOf({ ...replacement, oldAppGone: true }))).toBe(
      true,
    );
    expect(offGitHub(null)).toBe(false);
  });
  test('offers only https links', () => {
    const read = replacementOf({
      ...replacement,
      deleteUrl: 'javascript:alert(1)',
      appsUrl: 'http://x',
    });

    expect(read?.deleteUrl).toBe('');
    expect(read?.appsUrl).toBe('');
  });
});

describe('startReplacement', () => {
  test('answers the card to draw', async () => {
    const result = await startReplacement(async () =>
      json(status(replacement)),
    );

    expect(result.kind === 'ok' && result.view.replacement?.owner).toBe(
      'octo-demo',
    );
  });
  test('tells the only way in apart from a failure', async () => {
    const refused = await startReplacement(async () =>
      json({ error: 'no', code: 'last_way_in' }, 409),
    );
    const failed = await startReplacement(async () => json({}, 500));

    expect(refused.kind).toBe('refused');
    expect(failed.kind).toBe('failed');
  });
  test('says when the session ended', async () => {
    const result = await startReplacement(async () => json({}, 401));

    expect(result.kind).toBe('signed-out');
  });
});

describe('checkReplacement', () => {
  test('goes on once the old app is gone', async () => {
    const result = await checkReplacement(async () =>
      json({
        status: status({ ...replacement, oldAppGone: true }),
        signInRemoved: true,
        revoked: true,
      }),
    );

    expect(result.kind === 'ok' && result.view.replacement?.oldAppGone).toBe(
      true,
    );
  });
  test('names why it did not go on', async () => {
    const answers = [
      [409, 'old_app_exists', 'exists'],
      [502, 'github_unreachable', 'unreachable'],
      [409, 'last_way_in', 'refused'],
    ] as const;
    for (const [code, name, kind] of answers) {
      const result = await checkReplacement(async () =>
        json({ code: name }, code),
      );

      expect(result.kind).toBe(kind);
    }
  });
  test('a lost answer is GitHub not being asked', async () => {
    const result = await checkReplacement(async () => {
      throw new TypeError('offline');
    });

    expect(result.kind).toBe('unreachable');
  });
});

describe('replacementReturn', () => {
  test('says what GitHub did not do', () => {
    expect(replacementReturn('?error=app_creation_failed')).toEqual({
      message: 'GitHub did not create the new app, so nothing was saved.',
      deleteNewApp: false,
    });
  });
  test('asks for the unsaved new app to be deleted', () => {
    expect(replacementReturn('?error=app_save_failed')?.deleteNewApp).toBe(
      true,
    );
  });
  test('leaves every other return to the card', () => {
    expect(replacementReturn('?error=apply_failed')).toBeNull();
    expect(replacementReturn('')).toBeNull();
    expect(
      replacementReturn('?forge=forgejo&error=app_save_failed'),
    ).toBeNull();
  });
});

describe('the replaced message', () => {
  test('is said once, after another app took its place', () => {
    const open = storage();
    rememberReplaced({ name: 'demo-forge-board', appId: 100200 }, open);

    expect(takeReplaced({ appId: 100300 }, open)).toBe('demo-forge-board');
    expect(takeReplaced({ appId: 100300 }, open)).toBe('');
  });
  test('waits while the old app is still the saved one', () => {
    const open = storage();
    rememberReplaced({ name: 'demo-forge-board', appId: 100200 }, open);

    expect(takeReplaced({ appId: 100200 }, open)).toBe('');
    expect(takeReplaced({ appId: 100300 }, open)).toBe('demo-forge-board');
  });
  test('names both apps and what to revoke', () => {
    expect(replacedNotice('old', 'new')).toBe(
      `Replaced old with new. ${goneSentence('old')}`,
    );
  });
});
