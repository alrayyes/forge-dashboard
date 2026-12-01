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
    installations: [] as {
      id: number;
      accountLogin: string;
      saved: boolean;
      suspended: boolean;
    }[],
    installationsUnavailable: false,
  };

  test('installed lists the saved accounts only', () => {
    const facts = {
      ...app,
      installations: [
        { id: 1, accountLogin: 'octo-demo', saved: true, suspended: false },
        { id: 2, accountLogin: 'other', saved: false, suspended: false },
      ],
    };
    expect(githubInstall(facts, false)).toEqual({
      state: 'installed',
      accounts: [{ id: 1, account: 'octo-demo' }],
      suspended: [],
      url: app.installUrl,
    });
  });

  const working = {
    id: 1,
    accountLogin: 'octo-demo',
    saved: true,
    suspended: false,
  };
  const paused = {
    id: 3,
    accountLogin: 'octo-org',
    saved: true,
    suspended: true,
  };
  const named = { id: 3, account: 'octo-org' };

  test.each([true, false])(
    'a suspended installation is not installed, saved %p (#5316)',
    (saved) => {
      const facts = { ...app, installations: [{ ...paused, saved }] };
      expect(githubInstall(facts, false)).toEqual({
        state: 'suspended',
        accounts: [],
        suspended: [named],
        url: app.installUrl,
      });
    },
  );

  test('one suspended beside a working one is listed apart', () => {
    const facts = { ...app, installations: [working, paused] };
    expect(githubInstall(facts, false)).toMatchObject({
      state: 'installed',
      accounts: [{ id: 1, account: 'octo-demo' }],
      suspended: [named],
    });
  });

  test('a request waiting on an owner is still waiting', () => {
    const facts = { ...app, installations: [paused] };
    expect(githubInstall(facts, true)).toMatchObject({
      state: 'waiting',
      suspended: [named],
    });
  });

  test('with GitHub unasked, saved ones are unavailable, not installed', () => {
    const facts = {
      ...app,
      installationsUnavailable: true,
      installations: [
        working,
        { id: 7, accountLogin: '', saved: true, suspended: true },
      ],
    };
    expect(githubInstall(facts, false)).toEqual({
      state: 'unavailable',
      accounts: [],
      suspended: [{ id: 7, account: 'Installation 7' }],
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
      suspended: [],
      url: app.installUrl,
    });
  });
});

describe('signInWarnings', () => {
  test('names what is typed for Forgejo, which cannot be saved', () => {
    expect(signInWarnings('GitHub', [], undefined, true)).toEqual([
      'This leaves Settings for GitHub and discards what you typed in the Forgejo sign-in fields.',
    ]);
  });

  const token = {
    forgejoTokenSet: true,
    forgejoUrl: 'https://git.example.com',
  };

  test('nothing to say with nothing unsaved and no token to lose', () => {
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

  test('another Forgejo instance removes the saved token', () => {
    expect(
      signInWarnings('Forgejo', [], {
        saved: token,
        address: 'https://other.example.com',
      }),
    ).toEqual([
      'The saved Forgejo token belongs to https://git.example.com. Signing in to https://other.example.com removes it.',
    ]);
  });

  test('both are said, the unsaved changes first', () => {
    const said = signInWarnings('Forgejo', ['Behaviour'], {
      saved: token,
      address: 'https://other.example.com',
    });
    expect(said).toHaveLength(2);
    expect(said[0]).toContain('unsaved changes in Behaviour');
    expect(said[1]).toContain('saved Forgejo token');
  });

  // The server's rule (saveForgejoLink and sameInstance): the typed address
  // trimmed of spaces, then a trailing slash is not a difference. Nothing else
  // is normalised.
  test.each([
    ['https://git.example.com', 'https://git.example.com'],
    ['https://git.example.com', '  https://git.example.com/ '],
    ['https://git.example.com/', 'https://git.example.com'],
    // One slash comes off when the sign-in starts, one when they are compared.
    ['https://git.example.com', 'https://git.example.com//'],
    ['https://git.example.com/forge', 'https://git.example.com/forge/'],
  ])('a token saved for %s stays when signing in to "%s"', (saved, address) => {
    expect(
      signInWarnings('Forgejo', [], {
        saved: { ...token, forgejoUrl: saved },
        address,
      }),
    ).toEqual([]);
  });

  test.each([
    ['https://git.example.com', 'http://git.example.com'],
    ['https://git.example.com', 'https://GIT.example.com'],
    ['https://git.example.com', 'https://git.example.com:443'],
    ['https://git.example.com', 'https://git.example.com/forge'],
    ['https://git.example.com', 'https://git.example.com///'],
    ['https://git.example.com//', 'https://git.example.com'],
  ])('a token saved for %s goes when signing in to %s', (saved, address) => {
    expect(
      signInWarnings('Forgejo', [], {
        saved: { ...token, forgejoUrl: saved },
        address,
      }),
    ).toHaveLength(1);
  });

  test.each([
    [
      'no token is saved',
      { ...token, forgejoTokenSet: false },
      'https://b.test',
    ],
    ['no address is typed, which the server refuses', token, '  '],
  ])('no token warning when %s', (_, saved, address) => {
    expect(signInWarnings('Forgejo', [], { saved, address })).toEqual([]);
  });
});
