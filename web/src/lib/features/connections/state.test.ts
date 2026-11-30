import { describe, expect, test } from 'bun:test';
import {
  disconnectConfirmation,
  forgejoStatus,
  githubInstall,
  githubStatus,
  hasSaved,
  signInWarnings,
} from './state';

const nothing = {
  githubOAuthConnected: false,
  githubTokenSet: false,
  githubAppInstallationId: 0,
  githubUsername: '',
  forgejoOAuthConnected: false,
  forgejoTokenSet: false,
  forgejoUsername: '',
  forgejoUrl: '',
};

describe('hasSaved', () => {
  test('nothing saved for either forge', () => {
    expect(hasSaved('github', nothing)).toBe(false);
    expect(hasSaved('forgejo', nothing)).toBe(false);
  });

  test.each([
    ['github', { githubOAuthConnected: true }],
    ['github', { githubTokenSet: true }],
    ['github', { githubAppInstallationId: 7 }],
    ['github', { githubUsername: 'octo-demo' }],
    ['forgejo', { forgejoOAuthConnected: true }],
    ['forgejo', { forgejoTokenSet: true }],
    ['forgejo', { forgejoUsername: 'octo-demo' }],
    ['forgejo', { forgejoUrl: 'https://git.example.com' }],
  ] as const)('%s has something to remove with %o', (forge, over) => {
    const settings = { ...nothing, ...over };
    const other = forge === 'github' ? 'forgejo' : 'github';
    expect(hasSaved(forge, settings)).toBe(true);
    expect(hasSaved(other, settings)).toBe(false);
  });
});

describe('disconnectConfirmation', () => {
  const last =
    'If this leaves the board with nothing to read, the setup page opens.';

  test('a signed-in GitHub', () => {
    const settings = { ...nothing, githubOAuthConnected: true };
    expect(disconnectConfirmation('github', settings)).toEqual([
      `This removes from Forge Board: the linked account, the saved installation ID, any saved token and the saved username. The App stays installed on GitHub. ${last}`,
    ]);
  });

  test('GitHub without a sign-in names no linked account', () => {
    const settings = { ...nothing, githubTokenSet: true };
    expect(disconnectConfirmation('github', settings)).toEqual([
      `This removes from Forge Board: the saved installation ID, any saved token and the saved username. The App stays installed on GitHub. ${last}`,
    ]);
  });

  test('a signed-in Forgejo says its grant stays', () => {
    const settings = {
      ...nothing,
      forgejoOAuthConnected: true,
      forgejoUrl: 'https://git.example.com',
    };
    expect(disconnectConfirmation('forgejo', settings)).toEqual([
      `This removes from Forge Board: the linked account, the instance address, the Client ID you entered to connect, any saved token and the saved username. Webhooks on git.example.com stay. ${last}`,
      'Forge Board cannot revoke access on git.example.com. The grant stays there until you remove it under Settings, Applications.',
    ]);
  });

  test('Forgejo with no sign-in and no address', () => {
    const settings = { ...nothing, forgejoUsername: 'octo-demo' };
    expect(disconnectConfirmation('forgejo', settings)).toEqual([
      `This removes from Forge Board: the instance address, the Client ID you entered to connect, any saved token and the saved username. Webhooks on your Forgejo stay. ${last}`,
      'Forge Board cannot revoke access on your Forgejo. The grant stays there until you remove it under Settings, Applications.',
    ]);
  });
});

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

describe('signInWarnings', () => {
  test('nothing to say with nothing unsaved', () => {
    expect(signInWarnings('GitHub', [])).toEqual([]);
  });

  test.each([
    [['Connections'], 'Connections'],
    [['Connections', 'Behaviour'], 'Connections and Behaviour'],
  ])('unsaved changes in %o are named', (unsaved, named) => {
    expect(signInWarnings('GitHub', unsaved)).toEqual([
      `This leaves Settings for GitHub and discards your unsaved changes in ${named}. To keep them, cancel, then save.`,
    ]);
  });
});
