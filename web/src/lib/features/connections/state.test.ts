import { describe, expect, test } from 'bun:test';
import {
  disconnectConfirmation,
  forgejoIdentity,
  forgejoStatus,
  githubInstall,
  githubStatus,
  hasSaved,
  signInWarnings,
  warnForgejoChoices,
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

  test('a link GitHub rejected says to sign in again, and stays connected', () => {
    const stale = {
      ...gh,
      githubOAuthConnected: true,
      githubOAuthNeedsSignIn: true,
      githubLogin: 'octo-demo',
    };
    expect(githubStatus(stale, '')).toEqual({
      connected: true,
      text: 'Connected as octo-demo. GitHub rejected the saved sign-in, so the board cannot read with it. Use Sign in again.',
    });
  });

  test('an unset or false flag adds nothing', () => {
    const ok = {
      ...gh,
      githubOAuthConnected: true,
      githubOAuthNeedsSignIn: false,
    };
    expect(githubStatus(ok, '').text).toBe('Connected');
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

// The rules in api/openapi.yaml's SetupForgejoChoices.instanceUrl, which the
// server applies in InstanceIdentity.
describe('forgejoIdentity', () => {
  test.each([
    ['https://git.example.com', 'https://git.example.com'],
    ['  https://Git.Example.COM/ ', 'https://git.example.com'],
    ['HTTPS://git.example.com:443', 'https://git.example.com'],
    ['http://git.example.com:80/', 'http://git.example.com'],
    ['https://git.example.com:80', 'https://git.example.com:80'],
    ['http://git.example.com:443', 'http://git.example.com:443'],
    ['https://git.example.com:8443', 'https://git.example.com:8443'],
    ['https://git.example.com/Forge///', 'https://git.example.com/Forge'],
    ['https://u:p@git.example.com?x=1#top', 'https://git.example.com'],
    ['https://git.example.com/a?x=1', 'https://git.example.com/a'],
    // Nothing else is changed.
    ['https://git.example.com/a/../b', 'https://git.example.com/a/../b'],
    ['https://GIT.example.com./', 'https://git.example.com.'],
    ['https://git.example.com:/', 'https://git.example.com:'],
    ['https://bücher.example', 'https://bücher.example'],
    // The path stays as typed unless it has to be encoded again.
    ['https://git.example.com/a%7Eb', 'https://git.example.com/a%7Eb'],
    ['https://git.example.com/a%7Eb c', 'https://git.example.com/a~b%20c'],
    ['https://git.example.com/a%2fb c', 'https://git.example.com/a/b%20c'],
    ['https://git.example.com/ü', 'https://git.example.com/%C3%BC'],
    ['https://git.example.com/a!b c', 'https://git.example.com/a%21b%20c'],
    ['https://git.example.com/a|b', 'https://git.example.com/a%7Cb'],
    // Host: a percent-encoded non-ASCII byte is decoded, and so is %25.
    ['https://b%C3%BCcher.example', 'https://bücher.example'],
    ['https://[fe80::1%25en0]', 'https://[fe80::1%en0]'],
    // Go lower-cases every letter, one at a time, so that İ is i and a capital
    // sigma is never the final one.
    ['https://BÜCHER.example', 'https://bücher.example'],
    ['https://İ.example', 'https://i.example'],
    ['https://ΟΔΟΣ.example', 'https://οδοσ.example'],
  ])('%s is %s', (typed, identity) => {
    expect(forgejoIdentity(typed)).toBe(identity);
  });

  test('an address without a host only loses its trailing slashes', () => {
    expect(forgejoIdentity('git.example.com//')).toBe('git.example.com');
  });
});

describe('warnForgejoChoices', () => {
  const stored = { instanceUrl: 'https://git.example.com' };

  test('nothing stored, nothing to say', () => {
    expect(warnForgejoChoices(null, 'https://other.test')).toEqual([]);
  });

  test('another instance deletes them', () => {
    expect(warnForgejoChoices(stored, 'https://other.test')).toEqual([
      'Saving https://other.test deletes your Forgejo choices for https://git.example.com: ignored repositories, auto-merge, queued actions, auto-update and rebase bot settings, and hidden pull requests.',
    ]);
  });

  test.each(['https://git.example.com', ' HTTPS://Git.Example.com:443// '])(
    'the same instance as %s keeps them',
    (address) => {
      expect(warnForgejoChoices(stored, address)).toEqual([]);
    },
  );

  test('no address deletes nothing', () => {
    expect(warnForgejoChoices(stored, '  ')).toEqual([]);
  });

  test('an owner that is not known loses them to any address', () => {
    expect(warnForgejoChoices({ instanceUrl: '' }, 'https://a.test')).toEqual([
      'Saving https://a.test deletes your Forgejo choices: ignored repositories, auto-merge, queued actions, auto-update and rebase bot settings, and hidden pull requests.',
    ]);
  });

  test('signInWarnings says it after the token', () => {
    const said = signInWarnings('Forgejo', [], {
      saved: { forgejoTokenSet: false, forgejoUrl: '' },
      address: 'https://other.test',
      choices: stored,
    });
    expect(said).toHaveLength(1);
    expect(said[0]).toStartWith(
      'Signing in to https://other.test deletes your',
    );
  });
});
