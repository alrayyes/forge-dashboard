/// <reference types="bun" />
import { afterEach, describe, expect, test } from 'bun:test';
import { leaveAllowed, resetLeave } from '../settings-leave';
import {
  expiredNotice,
  goToSignIn,
  leaveSignIn,
  resetSigningOut,
  returnPageName,
  returnPath,
  signInPath,
  signOut,
} from './sign-in';

const origin = 'https://board.example';

describe('returnPath', () => {
  test.each([
    ['/pull-requests.html', '/pull-requests.html'],
    [
      '/pull-requests.html?repo=a%2Fb&q=x',
      '/pull-requests.html?repo=a%2Fb&q=x',
    ],
    ['/settings.html', '/settings.html'],
    ['/setup?github=connected', '/setup?github=connected'],
    ['/setup.html', '/setup.html'],
    ['/issues.html', '/issues.html'],
    ['/needs-you.html?notice=a', '/needs-you.html?notice=a'],
    ['/insights.html', '/insights.html'],
    ['/milestones.html', '/milestones.html'],
    ['/audit-log.html', '/audit-log.html'],
    ['/releases.html', '/releases.html'],
    ['/changelog.html', '/changelog.html'],
    ['/bots.html', '/bots.html'],
    ['/?q=x', '/?q=x'],
    ['/settings.html#connections', '/settings.html#connections'],
  ])('keeps the known page %s', (next, want) => {
    expect(returnPath(next, origin)).toBe(want);
  });

  // The rebuilt path is used, never the string that came in.
  test.each([
    ['/a/../settings.html', '/settings.html'],
    ['/%2e%2e/bots.html', '/bots.html'],
    ['/./issues.html', '/issues.html'],
    ['/settings.html#repositories', '/settings.html'],
    ['/account.html', '/account.html'],
    ['/account', '/account'],
    ['/bots.html#connections', '/bots.html'],
    ['/bots.html?q=a b', '/bots.html?q=a%20b'],
  ])('rebuilds %s', (next, want) => {
    expect(returnPath(next, origin)).toBe(want);
  });

  test.each([
    null,
    '',
    'settings.html',
    '//evil.example',
    '//evil.example/settings.html',
    '//board.example/settings.html',
    'https://evil.example/settings.html',
    'https://board.example/settings.html',
    'javascript:alert(1)',
    'data:text/html,x',
    '\\\\evil.example/settings.html',
    '/\\evil.example/settings.html',
    '/\t/evil.example/settings.html',
    '/\n/evil.example',
    ' //evil.example',
    '%2F%2Fevil.example',
    '/%2F%2Fevil.example',
    '/%5Cevil.example',
    '/..//evil.example',
    '/.//evil.example/settings.html',
    '/%2e%2e//evil.example',
    '/settings.html/..%2F..%2Fapi',
    '/settings%2Ehtml',
    '/login.html',
    '/login.html?next=%2Fbots.html',
    '/api/v1/auth/logout',
    '/favicon.svg',
    '/changelog.json',
    '/changelog-older.json',
    '/nope',
    // These don't parse as addresses at all.
    '/\\',
    '/\t/',
    '/\\[',
    '/\\evil.example:99999',
  ])('sends %p home', (next) => {
    expect(returnPath(next, origin)).toBe('/');
  });
});

describe('signInPath', () => {
  test('carries the path and query', () => {
    expect(
      signInPath({ origin, pathname: '/bots.html', search: '?q=a&r=b' }),
    ).toBe('/login.html?next=%2Fbots.html%3Fq%3Da%26r%3Db');
  });

  test.each(['/', '/privacy.html'])('sets no next from %s', (pathname) => {
    expect(signInPath({ origin, pathname, search: '' })).toBe('/login.html');
  });
});

describe('returnPageName', () => {
  test('names the page, whatever its query', () => {
    expect(returnPageName('/pull-requests.html?q=x')).toBe('Pull requests');
    expect(returnPageName('/setup')).toBe('board setup');
    expect(returnPageName('/settings.html#connections')).toBe('Settings');
    expect(returnPageName('/account.html')).toBe('Account');
  });

  test('says nothing for the front page', () => {
    expect(returnPageName('/')).toBeNull();
    expect(returnPageName('/?q=x')).toBeNull();
  });
});

describe('expiredNotice', () => {
  test('says the session ended during a connect', () => {
    expect(expiredNotice('connect')).toBe(
      'Your session ended before the connection was saved. Sign in and try again.',
    );
  });

  // The parameter is anyone's to write, so only the known value says anything.
  test.each([null, '', 'other'])('says nothing for %p', (expired) => {
    expect(expiredNotice(expired)).toBeNull();
  });
});

describe('leaving on purpose', () => {
  afterEach(resetLeave);

  // Each of these ends the session or goes to sign in, so an unsaved-edits
  // prompt there would only cancel it.
  test('leaveSignIn is not asked about', () => {
    const { window } = globalThis;
    Object.assign(globalThis, {
      window: { location: { replace: () => {} } },
    });
    try {
      leaveSignIn('/bots.html');
      expect(leaveAllowed()).toBe(true);
    } finally {
      Object.assign(globalThis, { window });
    }
  });

  test('goToSignIn is not asked about', () => {
    const location = {
      origin,
      pathname: '/settings.html',
      search: '',
      href: '',
    };
    const { window } = globalThis;
    Object.assign(globalThis, { window: { location } });
    try {
      goToSignIn();
      expect(leaveAllowed()).toBe(true);
    } finally {
      Object.assign(globalThis, { window });
    }
  });
});

describe('leaveSignIn', () => {
  // Back must not lead to a sign-in page that has been used.
  test('replaces the sign-in page in history', () => {
    const replaced: string[] = [];
    const { window } = globalThis;
    Object.assign(globalThis, {
      window: { location: { replace: (to: string) => replaced.push(to) } },
    });
    try {
      leaveSignIn('/bots.html');
      expect(replaced).toEqual(['/bots.html']);
    } finally {
      Object.assign(globalThis, { window });
    }
  });
});

describe('signing out', () => {
  afterEach(resetSigningOut);

  test('signing out is not asked about', async () => {
    resetLeave();
    const location = {
      origin,
      pathname: '/settings.html',
      search: '',
      href: '',
    };
    const { window, fetch } = globalThis;
    Object.assign(globalThis, {
      window: { location },
      fetch: () => Promise.resolve(new Response()),
    });
    try {
      signOut();
      await new Promise((r) => setTimeout(r, 0));
      expect(location.href).toBe('/login.html');
      expect(leaveAllowed()).toBe(true);
    } finally {
      Object.assign(globalThis, { window, fetch });
      resetLeave();
    }
  });

  test('a read refused meanwhile does not ask to come back', () => {
    const location = { origin, pathname: '/bots.html', search: '', href: '' };
    const { window, fetch } = globalThis;
    Object.assign(globalThis, {
      window: { location },
      fetch: () => new Promise(() => {}),
    });
    try {
      goToSignIn();
      expect(location.href).toBe('/login.html?next=%2Fbots.html');

      signOut();
      goToSignIn();
      expect(location.href).toBe('/login.html');
    } finally {
      Object.assign(globalThis, { window, fetch });
    }
  });
});
