/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  awaitsApproval,
  boardHasNothingToRead,
  continueState,
  forgejoAppsUrl,
  forgejoView,
  githubView,
  installationsFailureOver,
  installRows,
  listedInstallations,
  parseSetupQuery,
  readSetupFacts,
  type SetupFacts,
  setupErrorMessage,
  setupInstallUrl,
  UNKNOWN_ERROR_MESSAGE,
} from './setup.js';

// What the page derives from the server's facts (#4026). The server never says
// which step is current or whether Continue is open; these tests pin that.

const empty: SetupFacts = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo/installations/new',
    authorized: false,
    account: '',
    installations: [],
    installationsUnavailable: false,
    repositoryCount: 0,
  },
  forgejo: {
    redirectUri:
      'https://board.example.com/api/v1/connections/forgejo/callback',
    scopes: ['read:user'],
    instanceUrl: '',
    clientId: '',
    linked: false,
    account: '',
    repositoryCount: 0,
    reachable: true,
    choices: null,
  },
};

function withGitHub(patch: Partial<SetupFacts['github']>, refreshed = true) {
  return { ...empty, refreshed, github: { ...empty.github, ...patch } };
}

function withForgejo(patch: Partial<SetupFacts['forgejo']>, refreshed = true) {
  return { ...empty, refreshed, forgejo: { ...empty.forgejo, ...patch } };
}

const authorized = { authorized: true, account: 'octo-demo' };
const installed = {
  installations: [
    { id: 1, accountLogin: 'octo-demo', saved: true, suspended: false },
  ],
};

describe('error codes', () => {
  test('a known code has its own sentence', () => {
    expect(setupErrorMessage('access_denied')).toContain('cancelled or denied');
  });

  test('every code the API lists has a sentence of its own', () => {
    for (const code of [
      'access_denied',
      'invalid_state',
      'exchange_failed',
      'account_unreadable',
      'save_failed',
      'not_connected',
      'installation_unverified',
      'installations_unavailable',
      'app_creation_failed',
      'app_invalid_state',
      'app_save_failed',
      'apply_failed',
    ]) {
      expect(setupErrorMessage(code)).not.toBe(UNKNOWN_ERROR_MESSAGE);
    }
  });

  test('a cancelled link and an early install speak of linking', () => {
    expect(setupErrorMessage('access_denied')).toBe(
      'Linking was cancelled or denied, so nothing was saved. Start again when you are ready.',
    );
    expect(setupErrorMessage('not_connected')).toBe(
      'Link your GitHub account first, then install the app. Nothing was saved.',
    );
  });

  test('creating the app says nothing was saved and what to do next', () => {
    const failed = setupErrorMessage('app_creation_failed');
    expect(failed).toContain('could not finish creating the app');
    expect(failed).toContain('nothing was saved');
    const stale = setupErrorMessage('app_invalid_state');
    expect(stale).toContain('nothing was saved');
    expect(stale).toContain('Create a GitHub App');
  });

  test('a saved-but-not-applied app never says nothing was saved', () => {
    const lost = setupErrorMessage('app_save_failed');
    expect(lost).toContain('GitHub created the app');
    expect(lost).toContain('could not save it');
    expect(lost).toContain('Delete the app on GitHub');
    expect(lost).toContain('Create a GitHub App');
    const unapplied = setupErrorMessage('apply_failed');
    expect(unapplied).toContain('saved');
    expect(unapplied).toContain('could not apply it');
    expect(unapplied).not.toContain('nothing was saved');
  });

  test('a code the table has never heard of falls back, and so do prototype names', () => {
    expect(setupErrorMessage('brand_new_code')).toBe(UNKNOWN_ERROR_MESSAGE);
    expect(setupErrorMessage('constructor')).toBe(UNKNOWN_ERROR_MESSAGE);
    expect(setupErrorMessage('')).toBe(UNKNOWN_ERROR_MESSAGE);
  });

  test('the query is read for an error and for a pending install request', () => {
    expect(parseSetupQuery('?error=access_denied')).toEqual({
      error: 'access_denied',
      installRequested: false,
    });
    expect(parseSetupQuery('?install=requested').installRequested).toBe(true);
    expect(parseSetupQuery('?install=other').installRequested).toBe(false);
    expect(parseSetupQuery('')).toEqual({ error: '', installRequested: false });
  });
});

test('a forge that kept the old access says to revoke it first', () => {
  expect(setupErrorMessage('grant_exists')).toBe(
    'Forgejo still has the board’s old access, so nothing changed. Revoke the board’s access in Forgejo first, then sign in again.',
  );
});

describe('GitHub steps', () => {
  test('no app anywhere: setting one up is step 1, and there are four steps', () => {
    const v = githubView(withGitHub({ configured: false }));
    expect(v.steps).toEqual(['current', 'todo', 'todo', 'todo']);
    expect(v.current).toBe(1);
    expect(v.open).toEqual([1, 2, 3, 4]);
    expect(v.ready).toBe(false);
  });

  test('an app in place, nothing authorized: step 1 is done, step 2 current', () => {
    const v = githubView(empty);
    expect(v.steps).toEqual(['done', 'current', 'todo', 'todo']);
    expect(v.current).toBe(2);
    expect(v.ready).toBe(false);
  });

  test('authorized but not installed: step 3 is current', () => {
    const v = githubView(withGitHub(authorized));
    expect(v.steps).toEqual(['done', 'done', 'current', 'todo']);
    expect(v.current).toBe(3);
    expect(v.open).toEqual([3, 4]);
  });

  test('the signed-in account gets a Not installed row', () => {
    const rows = installRows(withGitHub(authorized).github, false);
    expect(rows).toEqual([
      {
        key: 'own',
        account: 'octo-demo',
        state: 'not-installed',
        organization: false,
      },
    ]);
  });

  test('a request waiting on an organization owner shows as waiting', () => {
    const rows = installRows(withGitHub(authorized).github, true);
    expect(rows.map((r) => r.state)).toEqual(['not-installed', 'waiting']);
  });

  test('installed with repositories is ready, one row per account', () => {
    const facts = withGitHub({
      ...authorized,
      ...installed,
      repositoryCount: 12,
    });
    const v = githubView(facts);
    expect(v.steps).toEqual(['done', 'done', 'done', 'done']);
    expect(v.ready).toBe(true);
    expect(v.repos).toBe('ready');
    expect(installRows(facts.github, false)[0]?.state).toBe('connected');
  });

  test('installed and refreshed with none visible is the no-repositories state', () => {
    const v = githubView(withGitHub({ ...authorized, ...installed }));
    expect(v.repos).toBe('none');
    expect(v.steps).toEqual(['done', 'done', 'done', 'current']);
    expect(v.ready).toBe(false);
  });

  test('zero before the first refresh means not known yet, not none', () => {
    const v = githubView(withGitHub({ ...authorized, ...installed }, false));
    expect(v.repos).toBe('counting');
    expect(v.ready).toBe(true);
  });

  test('an installation that is not saved does not count', () => {
    const v = githubView(
      withGitHub({
        ...authorized,
        installations: [
          { id: 2, accountLogin: 'octo-demo', saved: false, suspended: false },
        ],
      }),
    );
    expect(v.current).toBe(3);
  });
});

describe('an install request an owner has yet to approve (#4585)', () => {
  const own = {
    id: 1,
    accountLogin: 'octo-demo',
    saved: true,
    suspended: false,
  };
  const org = {
    id: 2,
    accountLogin: 'octo-org',
    saved: true,
    suspended: false,
  };
  const github = (
    installations: (typeof own)[],
    installationsUnavailable = false,
  ) => ({ ...empty.github, installations, installationsUnavailable });

  test('waits beside an installation that was already there', () => {
    const now = github([own]);
    const before = listedInstallations(null, now);
    expect(awaitsApproval(true, before, now)).toBe(true);
    expect(installRows(now, true).map((r) => r.state)).toContain('waiting');
  });

  test('is over once the board can read one that was not listed', () => {
    const before = listedInstallations(null, github([own]));
    expect(awaitsApproval(true, before, github([own, org]))).toBe(false);
  });

  test('goes on while the new one is unsaved or suspended', () => {
    const before = listedInstallations(null, github([]));
    for (const added of [
      { ...org, saved: false },
      { ...org, suspended: true },
    ])
      expect(awaitsApproval(true, before, github([added]))).toBe(true);
  });

  test('the first listing is the one kept', () => {
    const first = listedInstallations(null, github([own]));
    expect(listedInstallations(first, github([own, org]))).toEqual([1]);
  });

  test('a read that could not ask GitHub lists nothing and approves nothing', () => {
    const unasked = github([org], true);
    expect(listedInstallations(null, unasked)).toBeNull();
    expect(awaitsApproval(true, null, unasked)).toBe(true);
    expect(awaitsApproval(true, [], unasked)).toBe(true);
  });

  test('nothing waits without a request', () => {
    expect(awaitsApproval(false, null, github([]))).toBe(false);
  });
});

describe('suspended installations (#5316)', () => {
  const suspended = {
    id: 3,
    accountLogin: 'octo-org',
    saved: true,
    suspended: true,
  };
  const working = {
    id: 1,
    accountLogin: 'octo-demo',
    saved: true,
    suspended: false,
  };

  test.each([true, false])('a row reads as suspended, saved %p', (saved) => {
    const gh = withGitHub({
      ...authorized,
      installations: [{ ...suspended, saved }],
    }).github;
    expect(installRows(gh, false).map((r) => [r.account, r.state])).toEqual([
      ['octo-demo', 'not-installed'],
      ['octo-org', 'suspended'],
    ]);
  });

  test('a suspended installation does not finish the install step', () => {
    const v = githubView(
      withGitHub({
        ...authorized,
        installations: [suspended],
        repositoryCount: 3,
      }),
    );
    expect(v.steps).toEqual(['done', 'done', 'current', 'todo']);
    expect(v.ready).toBe(false);
  });

  test('two installations on one login keep a row each', () => {
    const gh = withGitHub({
      ...authorized,
      installations: [working, { ...working, id: 2, suspended: true }],
    }).github;
    const rows = installRows(gh, false);
    expect(rows.map((r) => r.state)).toEqual(['connected', 'suspended']);
    expect(new Set(rows.map((r) => r.key)).size).toBe(2);
  });
});

describe('installations GitHub could not list (#5316)', () => {
  const saved = {
    id: 1,
    accountLogin: 'octo-demo',
    saved: true,
    suspended: false,
  };
  const nameless = { id: 7, accountLogin: '', saved: true, suspended: true };
  const unavailable = (installations: (typeof saved)[]) => ({
    ...authorized,
    installationsUnavailable: true,
    installations,
  });

  test('a saved installation gets no row, and no Not installed one', () => {
    const gh = withGitHub(unavailable([saved])).github;
    expect(installRows(gh, false)).toEqual([]);
  });

  test('a stored suspension gets a row, named by its ID without a login', () => {
    const gh = withGitHub(
      unavailable([saved, nameless, { ...nameless, id: 8 }]),
    ).github;
    expect(installRows(gh, false).map((r) => [r.account, r.state])).toEqual([
      ['Installation 7', 'suspended'],
      ['Installation 8', 'suspended'],
    ]);
  });

  test('a saved installation does not finish the install step', () => {
    const v = githubView(
      withGitHub({ ...unavailable([saved]), repositoryCount: 3 }),
    );
    expect(v.steps).toEqual(['done', 'done', 'current', 'todo']);
    expect(v.ready).toBe(false);
  });
});

describe('Forgejo steps', () => {
  test('not linked: step 1 is current and repositories are blocked', () => {
    const v = forgejoView(empty);
    expect(v.steps).toEqual(['current', 'todo', 'todo']);
    expect(v.repos).toBe('blocked');
  });

  test('linked with zero repositories after a refresh is the no-repositories state', () => {
    const v = forgejoView(withForgejo({ linked: true, account: 'demo' }));
    expect(v.repos).toBe('none');
    expect(v.ready).toBe(false);
  });

  test('linked with repositories is ready', () => {
    const v = forgejoView(
      withForgejo({ linked: true, account: 'demo', repositoryCount: 4 }),
    );
    expect(v.ready).toBe(true);
  });
});

describe('Continue', () => {
  test('shut, saying either can wait, when nothing is linked', () => {
    expect(continueState(empty)).toEqual({
      enabled: false,
      hint: 'You can connect either one later in Settings.',
    });
  });

  test('shut, naming the steps left on the forge that was started', () => {
    expect(continueState(withGitHub(authorized)).hint).toBe(
      'Steps 3 and 4 are still open for GitHub. You can finish them later in Settings.',
    );
    expect(
      continueState(withForgejo({ linked: true, account: 'demo' })).hint,
    ).toBe(
      'Step 3 is still open for Forgejo. You can finish it later in Settings.',
    );
  });

  test('shut, naming both when both were started', () => {
    const both = {
      ...withGitHub(authorized),
      forgejo: { ...empty.forgejo, linked: true },
    };
    expect(continueState(both).hint).toBe(
      'Steps 3 and 4 are still open for GitHub. Step 3 is still open for Forgejo. You can finish them later in Settings.',
    );
  });

  test('open when either forge is at its last step', () => {
    expect(
      continueState(
        withGitHub({ ...authorized, ...installed, repositoryCount: 3 }),
      ),
    ).toEqual({ enabled: true, hint: '' });
    expect(
      continueState(withForgejo({ linked: true, repositoryCount: 1 })).enabled,
    ).toBe(true);
  });
});

describe('the install link from the setup page', () => {
  test('says where the install started, for the way back', () => {
    expect(
      setupInstallUrl('https://github.com/apps/demo/installations/new'),
    ).toBe('https://github.com/apps/demo/installations/new?state=setup');
  });

  test('keeps a query the address already has', () => {
    expect(setupInstallUrl('https://git.example.com/new?x=1')).toBe(
      'https://git.example.com/new?x=1&state=setup',
    );
  });

  test('leaves an address it cannot read as it is', () => {
    expect(setupInstallUrl('')).toBe('');
  });
});

describe('readSetupFacts', () => {
  test('an answer that is not the setup facts is read as nothing', () => {
    expect(readSetupFacts(null)).toBeNull();
    expect(readSetupFacts({ branches: [] })).toBeNull();
    expect(readSetupFacts(empty)).toEqual(empty);
  });
});

describe('forgejoAppsUrl', () => {
  test("points at the instance's applications page", () => {
    expect(forgejoAppsUrl('https://git.example.com')).toBe(
      'https://git.example.com/user/settings/applications',
    );
    expect(forgejoAppsUrl(' https://git.example.com/ ')).toBe(
      'https://git.example.com/user/settings/applications',
    );
  });

  test('keeps a path prefix the instance is served under', () => {
    expect(forgejoAppsUrl('https://example.com/forge')).toBe(
      'https://example.com/forge/user/settings/applications',
    );
  });

  test('is empty for anything that is not an http or https address', () => {
    expect(forgejoAppsUrl('')).toBe('');
    expect(forgejoAppsUrl('git.example.com')).toBe('');
    expect(forgejoAppsUrl('javascript:alert(1)')).toBe('');
  });
});

describe('the installations outage notice clearing (#6830)', () => {
  const saved = { id: 1, accountLogin: 'a', saved: true, suspended: false };
  const unsaved = { ...saved, id: 2, saved: false };
  const outage = setupErrorMessage('installations_unavailable');

  test('clears once a read lists installations, all saved', () => {
    const gh = withGitHub({ installations: [saved] }).github;
    expect(installationsFailureOver(gh, outage)).toBe(true);
  });

  test('stays while GitHub still could not list them', () => {
    const gh = withGitHub({
      installations: [saved],
      installationsUnavailable: true,
    }).github;
    expect(installationsFailureOver(gh, outage)).toBe(false);
  });

  test('stays while an installation is not saved', () => {
    const gh = withGitHub({ installations: [saved, unsaved] }).github;
    expect(installationsFailureOver(gh, outage)).toBe(false);
  });

  test('leaves any other failure alone', () => {
    const gh = withGitHub({ installations: [saved] }).github;
    expect(installationsFailureOver(gh, UNKNOWN_ERROR_MESSAGE)).toBe(false);
  });
});

describe('a linked account with no installation', () => {
  const linked = withGitHub(authorized);

  test('leaves the board nothing to read', () => {
    expect(boardHasNothingToRead(linked, false)).toBe(true);
  });

  test('says nothing before the link', () => {
    expect(boardHasNothingToRead(withGitHub({}), false)).toBe(false);
  });

  test('says nothing while an owner has yet to approve the install', () => {
    expect(boardHasNothingToRead(linked, true)).toBe(false);
  });

  test('says nothing when GitHub could not be asked', () => {
    const unread = withGitHub({
      ...authorized,
      installationsUnavailable: true,
    });
    expect(boardHasNothingToRead(unread, false)).toBe(false);
  });

  test('says nothing when the app is installed, suspended or not', () => {
    for (const suspended of [false, true]) {
      const installed = withGitHub({
        ...authorized,
        installations: [
          { id: 1, accountLogin: 'octo-demo', saved: true, suspended },
        ],
      });
      expect(boardHasNothingToRead(installed, false)).toBe(false);
    }
  });

  test('says nothing when a linked Forgejo gives the board something to read', () => {
    const both = { ...linked, forgejo: { ...linked.forgejo, linked: true } };
    expect(boardHasNothingToRead(both, false)).toBe(false);
  });
});
