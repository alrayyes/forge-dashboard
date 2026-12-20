/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { boardNeedsSetup } from './setup-gate';

const unlinked = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: '',
    authorized: false,
    account: '',
    installations: [],
    installationsUnavailable: false,
    repositoryCount: 0,
  },
  forgejo: {
    redirectUri: '',
    scopes: [],
    instanceUrl: '',
    linked: false,
    account: '',
    repositoryCount: 0,
    reachable: true,
    choices: null,
  },
};

function answering(setup: unknown, settings: unknown = {}, ok = true) {
  return async (url: string) =>
    new Response(JSON.stringify(url === '/api/v1/setup' ? setup : settings), {
      status: url === '/api/v1/setup' || ok ? 200 : 500,
    });
}

describe('boardNeedsSetup', () => {
  test('nothing linked or saved: yes', async () => {
    expect(await boardNeedsSetup(answering(unlinked))).toBe(true);
  });

  test('a linked Forgejo: no', async () => {
    const linked = {
      ...unlinked,
      forgejo: { ...unlinked.forgejo, linked: true },
    };
    expect(await boardNeedsSetup(answering(linked))).toBe(false);
  });

  test('a token on its own reads nothing, so it goes to setup', async () => {
    expect(
      await boardNeedsSetup(answering(unlinked, { githubTokenSet: true })),
    ).toBe(true);
  });

  test('an installation saved before the OAuth sign-in keeps its owner out of setup', async () => {
    expect(
      await boardNeedsSetup(answering(unlinked, { githubAppInstalled: true })),
    ).toBe(false);
  });

  test('a username-only board still works, so it stays put', async () => {
    expect(
      await boardNeedsSetup(answering(unlinked, { githubUsername: 'octo' })),
    ).toBe(false);
    expect(
      await boardNeedsSetup(answering(unlinked, { forgejoUsername: ' ' })),
    ).toBe(true);
  });

  test('Settings reached from a failed or pending sign-in keeps the person there', async () => {
    for (const search of ['?error=access_denied', '?install=requested']) {
      expect(
        await boardNeedsSetup(answering(unlinked), {
          pathname: '/settings.html',
          search,
        }),
      ).toBe(false);
    }
    // The same query anywhere else, or Settings without one, still goes.
    expect(
      await boardNeedsSetup(answering(unlinked), {
        pathname: '/pull-requests.html',
        search: '?error=access_denied',
      }),
    ).toBe(true);
    expect(
      await boardNeedsSetup(answering(unlinked), {
        pathname: '/settings.html',
        search: '',
      }),
    ).toBe(true);
  });

  test('Settings with GitHub signed in but not installed stays, so it can offer the install', async () => {
    const signedIn = {
      ...unlinked,
      github: { ...unlinked.github, authorized: true },
    };
    expect(
      await boardNeedsSetup(answering(signedIn), {
        pathname: '/settings',
        search: '',
      }),
    ).toBe(false);
    expect(
      await boardNeedsSetup(answering(signedIn), {
        pathname: '/',
        search: '',
      }),
    ).toBe(true);
  });

  test('Settings opens with no GitHub App, and goes to setup with one (#5988)', async () => {
    const noApp = {
      ...unlinked,
      github: { ...unlinked.github, configured: false },
    };
    const settings = { pathname: '/settings.html', search: '' };
    expect(await boardNeedsSetup(answering(noApp), settings)).toBe(false);
    expect(await boardNeedsSetup(answering(unlinked), settings)).toBe(true);
  });

  test('every other page goes to setup even with no GitHub App (#5988)', async () => {
    const noApp = {
      ...unlinked,
      github: { ...unlinked.github, configured: false },
    };
    expect(
      await boardNeedsSetup(answering(noApp), { pathname: '/', search: '' }),
    ).toBe(true);
  });

  test('Settings keeps the webhook notice the App creation returns with (#5988)', async () => {
    const at = {
      pathname: '/settings.html',
      search: '?webhook=not_set&forge=github',
    };
    expect(await boardNeedsSetup(answering(unlinked), at)).toBe(false);
    expect(
      await boardNeedsSetup(answering(unlinked), { ...at, pathname: '/' }),
    ).toBe(true);
  });

  test('Settings keeps the warning about an old grant (#7210)', async () => {
    const at = { pathname: '/settings.html', search: '?revoke=not_confirmed' };
    expect(await boardNeedsSetup(answering(unlinked), at)).toBe(false);
  });

  test('settings that cannot be read: no, an upgraded owner is not bounced', async () => {
    expect(await boardNeedsSetup(answering(unlinked, {}, false))).toBe(false);
  });

  test('an answer that is not the setup facts, or a failure: no', async () => {
    expect(await boardNeedsSetup(answering({ pullRequests: [] }))).toBe(false);
    expect(
      await boardNeedsSetup(async () => {
        throw new Error('offline');
      }),
    ).toBe(false);
  });
});
