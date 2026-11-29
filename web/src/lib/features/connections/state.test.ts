import { describe, expect, test } from 'bun:test';
import { forgejoStatus, githubInstall, githubStatus } from './state';

const gh = {
  githubOAuthConnected: false,
  githubLogin: '',
  githubTokenSet: false,
  githubAppInstallationId: 0,
};

const fj = {
  forgejoOAuthConnected: false,
  forgejoUsername: '',
  forgejoUrl: '',
  forgejoTokenSet: false,
};

describe('githubStatus', () => {
  test.each([
    ['nothing saved', gh, 'Not connected.'],
    [
      'a token',
      { ...gh, githubTokenSet: true },
      'Not signed in. Using a saved token.',
    ],
    [
      'an installation, which wins over a token',
      { ...gh, githubTokenSet: true, githubAppInstallationId: 7 },
      'Not signed in. Using a saved GitHub App installation.',
    ],
  ])('not signed in, %s', (_, settings, text) => {
    expect(githubStatus(settings, '')).toEqual({ connected: false, text });
  });

  test('signed in names the account', () => {
    const signedIn = {
      ...gh,
      githubOAuthConnected: true,
      githubLogin: 'octo-demo',
    };
    expect(githubStatus(signedIn, '')).toEqual({
      connected: true,
      text: 'Connected as octo-demo',
    });
  });

  test('signed in falls back to the setup account, then to no name', () => {
    const signedIn = { ...gh, githubOAuthConnected: true };
    expect(githubStatus(signedIn, 'octo-demo').text).toBe(
      'Connected as octo-demo',
    );
    expect(githubStatus(signedIn, '').text).toBe('Connected');
  });
});

describe('forgejoStatus', () => {
  test('not connected', () => {
    expect(forgejoStatus(fj)).toEqual({
      connected: false,
      text: 'Not connected.',
    });
  });

  test('a pasted token is not "not connected"', () => {
    expect(forgejoStatus({ ...fj, forgejoTokenSet: true }).text).toBe(
      'Not signed in. Using a saved token.',
    );
  });

  test('signed in names the account and the instance host', () => {
    expect(
      forgejoStatus({
        ...fj,
        forgejoOAuthConnected: true,
        forgejoUsername: 'octo-demo',
        forgejoUrl: 'https://git.example.com',
      }),
    ).toEqual({
      connected: true,
      text: 'Connected as octo-demo on git.example.com',
    });
  });

  test('signed in with an address that does not parse shows it as saved', () => {
    expect(
      forgejoStatus({
        ...fj,
        forgejoOAuthConnected: true,
        forgejoUrl: 'git.example.com',
      }).text,
    ).toBe('Connected on git.example.com');
  });
});

describe('githubInstall', () => {
  const app = {
    installUrl: 'https://github.com/apps/demo/installations/new',
    installations: [] as { id: number; accountLogin: string; saved: boolean }[],
    installationsUnavailable: false,
  };

  test('installed lists the saved accounts only', () => {
    const facts = {
      ...app,
      installations: [
        { id: 1, accountLogin: 'octo-demo', saved: true },
        { id: 2, accountLogin: 'other', saved: false },
      ],
    };
    expect(githubInstall(facts, false)).toEqual({
      state: 'installed',
      accounts: ['octo-demo'],
      url: app.installUrl,
    });
  });

  test.each([
    ['not-installed', app, false],
    ['waiting', app, true],
    ['unavailable', { ...app, installationsUnavailable: true }, false],
  ] as const)('%s', (state, facts, requested) => {
    expect(githubInstall(facts, requested)).toEqual({
      state,
      accounts: [],
      url: app.installUrl,
    });
  });
});
