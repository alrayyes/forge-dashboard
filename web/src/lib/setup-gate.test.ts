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
  test('nothing linked and no saved token: yes', async () => {
    expect(await boardNeedsSetup(answering(unlinked))).toBe(true);
  });

  test('a linked Forgejo: no', async () => {
    const linked = {
      ...unlinked,
      forgejo: { ...unlinked.forgejo, linked: true },
    };
    expect(await boardNeedsSetup(answering(linked))).toBe(false);
  });

  test('a token saved before the OAuth sign-in keeps its owner out of setup', async () => {
    expect(
      await boardNeedsSetup(answering(unlinked, { forgejoTokenSet: true })),
    ).toBe(false);
    expect(
      await boardNeedsSetup(
        answering(unlinked, { githubAppInstallationId: 7 }),
      ),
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

  test('Settings with no GitHub App in effect opens, so the owner can create one (#5988)', async () => {
    const noApp = {
      ...unlinked,
      github: { ...unlinked.github, configured: false },
    };
    expect(
      await boardNeedsSetup(answering(noApp), {
        pathname: '/settings.html',
        search: '',
      }),
    ).toBe(false);
    // Every other page still goes to setup, and so does Settings once an App is in effect.
    expect(
      await boardNeedsSetup(answering(noApp), { pathname: '/', search: '' }),
    ).toBe(true);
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
