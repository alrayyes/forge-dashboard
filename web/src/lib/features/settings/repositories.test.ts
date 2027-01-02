/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../data/forges';
import { teachShippedForges } from '../../data/forges-fixture';
import {
  autoUpdateName,
  barShown,
  clearableSettings,
  defaultConfirmText,
  defaultFollowers,
  filterRepos,
  filtersAreClear,
  followedValue,
  forgeChoices,
  ignoredChoices,
  ignoreName,
  ignoreScopeOf,
  ignoreScopeWords,
  ignoreTip,
  keepsOwnChoice,
  lockedTip,
  ownSettingText,
  type RepoRow,
  type RepositoriesFilter,
  rebaseBotsName,
  repoChoiceGroups,
  repoCountText,
  repoKey,
  repoPickCount,
  repoScope,
  searchShown,
  settingOffered,
  sortRepos,
  toggleTip,
} from './repositories';

beforeEach(teachShippedForges);

function repo(
  forge: string,
  fullName: string,
  extra: Partial<RepoRow> = {},
): RepoRow {
  return {
    forge,
    fullName,
    ignored: false,
    autoUpdateBranch: false,
    rebaseBots: false,
    ...extra,
  };
}

const rows = [
  repo('github', 'demo/api'),
  repo('github', 'demo/web', { ignored: true }),
  repo('forgejo', 'sandbox/infra'),
  repo('forgejo', 'sandbox/API-docs'),
];

afterEach(() => resetForgeCapabilities());

describe('filtering the repositories', () => {
  const none = { forge: '', search: '' };

  test('no filter keeps every repo that is not ignored', () => {
    expect(filterRepos(rows, none).map((r) => r.fullName)).toEqual([
      'demo/api',
      'sandbox/infra',
      'sandbox/API-docs',
    ]);
  });

  test('a forge keeps that forge only', () => {
    expect(
      filterRepos(rows, { ...none, forge: 'forgejo' }).map((r) => r.fullName),
    ).toEqual(['sandbox/infra', 'sandbox/API-docs']);
  });

  test('the search matches any part of the name, ignoring case', () => {
    expect(
      filterRepos(rows, { ...none, search: 'api' }).map((r) => r.fullName),
    ).toEqual(['demo/api', 'sandbox/API-docs']);
  });

  test('forge and search are ANDed', () => {
    expect(
      filterRepos(rows, { forge: 'forgejo', search: 'api' }).map(
        (r) => r.fullName,
      ),
    ).toEqual(['sandbox/API-docs']);
  });

  test('clear means no forge and an empty search', () => {
    expect(filtersAreClear(none)).toBe(true);
    expect(filtersAreClear({ forge: 'github', search: '' })).toBe(false);
    expect(filtersAreClear({ forge: '', search: 'x' })).toBe(false);
  });
});

describe('the forge choices', () => {
  test('offer only forges that survive the search, and keep the picked one', () => {
    expect([...forgeChoices(rows, { forge: '', search: 'api' })]).toEqual([
      'github',
      'forgejo',
    ]);
    expect([
      ...forgeChoices(rows, { forge: 'github', search: 'infra' }),
    ]).toEqual(['github', 'forgejo']);
  });

  test('offer the one forge the list is narrowed to (#8585)', () => {
    expect(forgeChoices(rows, { forge: '', search: 'infra' })).toHaveLength(1);
  });

  test('are not drawn without results, or on a one-forge board', () => {
    expect(forgeChoices(rows, { forge: '', search: 'zzz' })).toEqual([]);
    expect(
      forgeChoices([repo('github', 'demo/a')], { forge: '', search: '' }),
    ).toEqual([]);
  });

  test('count only the repos the polling-only filter leaves', () => {
    const list = [
      repo('github', 'demo/a', { hasWebhook: false }),
      repo('forgejo', 'demo/b', { hasWebhook: true }),
    ];
    const filter = { forge: '', search: '', pollingOnly: true };
    expect(forgeChoices(list, filter)).toEqual(['github']);
  });
});

describe('the value every listed repo shares (#8585)', () => {
  const list = [
    repo('github', 'demo/api', { autoUpdateBranchOwn: true }),
    repo('forgejo', 'demo/infra'),
  ];
  const none = { forge: '', search: '' };

  test('stands in for All in Forge and Setting', () => {
    const groups = repoChoiceGroups(list, { ...none, search: 'infra' });
    expect(groups.forge.shared).toBe('forgejo');
    expect(groups.setting.shared).toBe('default');
  });

  test('is not there when the repos differ or a choice is picked', () => {
    expect(repoChoiceGroups(list, none).forge.shared).toBeUndefined();
    expect(repoChoiceGroups(list, none).setting.shared).toBeUndefined();
    const picked = repoChoiceGroups(list, { ...none, forge: 'github' });
    expect(picked.forge.shared).toBeUndefined();
    expect(picked.forge.pressed('github')).toBe(true);
  });
});

describe('sorting', () => {
  test('by repo, either way', () => {
    const asc = sortRepos(rows, 'fullName', 'asc').map((r) => r.fullName);
    expect(asc[0]).toBe('demo/api');
    expect(sortRepos(rows, 'fullName', 'desc').map((r) => r.fullName)).toEqual(
      asc.slice().reverse(),
    );
  });

  test('by forge keeps the name order inside a forge', () => {
    expect(sortRepos(rows, 'forge', 'asc').map((r) => r.forge)).toEqual([
      'forgejo',
      'forgejo',
      'github',
      'github',
    ]);
  });
});

describe('names an icon button keeps whatever its state', () => {
  test('one fixed name per control', () => {
    expect(autoUpdateName('demo/api')).toBe('Auto-update on demo/api');
    expect(rebaseBotsName('demo/api')).toBe('Rebase bots on demo/api');
    expect(ignoreName('demo/api')).toBe('Ignore demo/api');
  });
});

describe('who follows a default', () => {
  const lock = (r: RepoRow) => (r.forge === 'github' ? 'needs a token' : null);
  const list = [
    repo('forgejo', 'a'),
    repo('forgejo', 'b', { autoUpdateBranchOwn: true }),
    repo('forgejo', 'c', { ignored: true, ignoredPRs: true }),
    // Only its issues are ignored, so the default still reaches its pulls.
    repo('forgejo', 'd', { ignored: true, ignoredIssues: true }),
    repo('github', 'e', { rebaseBotsOwn: true }),
  ];

  test('leaves out own choices and repos with ignored pull requests', () => {
    expect(defaultFollowers(list, 'autoUpdateBranch', lock)).toBe(3);
  });

  test('leaves out locked repos for rebase bots only', () => {
    expect(defaultFollowers(list, 'rebaseBots', lock)).toBe(3);
    expect(defaultFollowers(list, 'rebaseBots', () => null)).toBe(3);
    expect(
      defaultFollowers([list[4] as RepoRow], 'autoUpdateBranch', lock),
    ).toBe(1);
    expect(defaultFollowers([repo('github', 'f')], 'rebaseBots', lock)).toBe(0);
  });

  test('a follower is on only if the default is and nothing holds it off', () => {
    const plain = repo('github', 'a');
    expect(followedValue(plain, 'autoUpdateBranch', true, true)).toBe(true);
    expect(followedValue(plain, 'rebaseBots', true, true)).toBe(false);
    expect(followedValue(plain, 'rebaseBots', true, false)).toBe(true);
    expect(followedValue(plain, 'rebaseBots', false, false)).toBe(false);
    const ignored = repo('github', 'b', { ignored: true, ignoredPRs: true });
    expect(followedValue(ignored, 'autoUpdateBranch', true, false)).toBe(false);
  });
});

describe('asking before a default changes', () => {
  test('says how many repos follow it', () => {
    expect(defaultConfirmText('autoUpdateBranch', true, 9)).toBe(
      'Turn auto-update on for the 9 repos that follow the default?',
    );
    expect(defaultConfirmText('rebaseBots', false, 2)).toBe(
      'Turn rebase bots off for the 2 repos that follow the default?',
    );
  });

  test('one follower reads in the singular', () => {
    expect(defaultConfirmText('autoUpdateBranch', true, 1)).toBe(
      'Turn auto-update on for the 1 repo that follows the default?',
    );
  });
});

describe('a repo with its own setting', () => {
  const off = { autoUpdateBranch: false, rebaseBots: false };

  test('a choice is kept when it differs from the default', () => {
    const plain = repo('github', 'a');
    expect(keepsOwnChoice(plain, 'autoUpdateBranch', true, false, false)).toBe(
      true,
    );
    expect(keepsOwnChoice(plain, 'autoUpdateBranch', false, false, false)).toBe(
      false,
    );
  });

  test('on is kept over an ignore or a lock that would hold it off', () => {
    const ignored = repo('github', 'a', { ignored: true, ignoredPRs: true });
    expect(keepsOwnChoice(ignored, 'autoUpdateBranch', true, true, false)).toBe(
      true,
    );
    const plain = repo('github', 'b');
    expect(keepsOwnChoice(plain, 'rebaseBots', true, true, true)).toBe(true);
    expect(keepsOwnChoice(plain, 'autoUpdateBranch', true, true, true)).toBe(
      false,
    );
  });

  test('names each stored choice, matching the default or not', () => {
    const both = repo('github', 'a', {
      autoUpdateBranch: true,
      autoUpdateBranchOwn: true,
      rebaseBotsOwn: true,
    });
    const names = clearableSettings(both, off, false);
    expect(ownSettingText(both, names)).toBe(
      'Own setting: auto-update on, rebase bots off',
    );
    const one = repo('github', 'b', { rebaseBotsOwn: true });
    expect(ownSettingText(one, clearableSettings(one, off, false))).toBe(
      'Own setting: rebase bots off',
    );
  });

  // The server keeps an "on" it can't apply, so there is nothing to offer.
  test('leaves out a choice that using the default could not clear', () => {
    const on = { autoUpdateBranch: true, rebaseBots: true };
    const own = { autoUpdateBranchOwn: true, rebaseBotsOwn: true };
    expect(clearableSettings(repo('github', 'a', own), on, true)).toEqual([
      'autoUpdateBranch',
    ]);
    expect(
      clearableSettings(
        repo('github', 'b', { ...own, ignored: true, ignoredPRs: true }),
        on,
        false,
      ),
    ).toEqual([]);
    expect(clearableSettings(repo('github', 'c', own), off, true)).toEqual([
      'autoUpdateBranch',
      'rebaseBots',
    ]);
  });
});

describe('the polling-only filter (#4028)', () => {
  const polling = [
    repo('github', 'demo/live', { hasWebhook: true }),
    repo('github', 'demo/poll', { hasWebhook: false }),
    repo('forgejo', 'sandbox/poll', { hasWebhook: false }),
    repo('forgejo', 'sandbox/ignored', { hasWebhook: false, ignored: true }),
  ];
  const on = { forge: '', search: '', pollingOnly: true };

  test('keeps only repos without a hook', () => {
    expect(filterRepos(polling, on).map((r) => r.fullName)).toEqual([
      'demo/poll',
      'sandbox/poll',
    ]);
  });
  test('is ANDed with the forge and the search', () => {
    expect(
      filterRepos(polling, { ...on, forge: 'forgejo' }).map((r) => r.fullName),
    ).toEqual(['sandbox/poll']);
    expect(filterRepos(polling, { ...on, search: 'live' })).toEqual([]);
  });
  test('counts as a filter that Clear filters undoes', () => {
    expect(filtersAreClear(on)).toBe(false);
    expect(filtersAreClear({ forge: '', search: '', pollingOnly: false })).toBe(
      true,
    );
  });
  test('a missing flag means off', () => {
    expect(filtersAreClear({ forge: '', search: '' })).toBe(true);
  });
});

describe('tooltips', () => {
  test('a toggle tip names the control, its state and what a press does', () => {
    expect(toggleTip('Auto-update', true)).toBe(
      'Auto-update: on. Press to turn off',
    );
    expect(toggleTip('Rebase bots', false)).toBe(
      'Rebase bots: off. Press to turn on',
    );
  });
  test('a locked toggle says it is locked, not that a press turns it on', () => {
    expect(lockedTip('Rebase bots')).toBe(
      'Rebase bots: off, locked. The reason is below',
    );
  });
  test('the Ignore tip says what is ignored and what the control offers', () => {
    expect(ignoreTip('')).toBe('Ignore: off. Choose what to ignore');
    expect(ignoreTip('prs')).toBe(
      'Ignore: pull requests. Choose another scope, or turn it off',
    );
    expect(ignoreTip('issues')).toBe(
      'Ignore: issues. Choose another scope, or turn it off',
    );
    expect(ignoreTip('both')).toBe(
      'Ignore: pull requests and issues. Choose another scope, or turn it off',
    );
  });
});

describe('the ignore scope of a row', () => {
  test('is read from the two flags the dashboard read carries', () => {
    expect(ignoreScopeOf({ ignored: false })).toBe('');
    expect(
      ignoreScopeOf({ ignored: true, ignoredPRs: true, ignoredIssues: false }),
    ).toBe('prs');
    expect(
      ignoreScopeOf({ ignored: true, ignoredPRs: false, ignoredIssues: true }),
    ).toBe('issues');
    expect(
      ignoreScopeOf({ ignored: true, ignoredPRs: true, ignoredIssues: true }),
    ).toBe('both');
  });
  test('is said in words on the row', () => {
    expect(ignoreScopeWords('')).toBe('');
    expect(ignoreScopeWords('prs')).toBe('Ignored: pull requests');
    expect(ignoreScopeWords('issues')).toBe('Ignored: issues');
    expect(ignoreScopeWords('both')).toBe('Ignored: pull requests and issues');
  });
});

describe('the ignored filter', () => {
  const none = { forge: '', search: '' };
  const names = (r: RepoRow[]) => r.map((x) => x.fullName);

  test('active hides ignored repos and is the default', () => {
    expect(names(filterRepos(rows, { ...none, ignored: 'active' }))).toEqual(
      names(filterRepos(rows, none)),
    );
  });
  test('all shows ignored and active repos together', () => {
    expect(names(filterRepos(rows, { ...none, ignored: 'all' }))).toEqual([
      'demo/api',
      'demo/web',
      'sandbox/infra',
      'sandbox/API-docs',
    ]);
  });
  test('only shows the ignored repos', () => {
    expect(names(filterRepos(rows, { ...none, ignored: 'only' }))).toEqual([
      'demo/web',
    ]);
  });
  test('a repo just ignored stays while its key is kept', () => {
    const keep = new Set(['github:demo/web']);
    expect(names(filterRepos(rows, none, keep))).toContain('demo/web');
  });
  test('a kept repo still obeys the forge and search filters', () => {
    const keep = new Set(['github:demo/web']);
    expect(
      names(filterRepos(rows, { ...none, forge: 'forgejo' }, keep)),
    ).not.toContain('demo/web');
    expect(
      names(filterRepos(rows, { ...none, search: 'infra' }, keep)),
    ).toEqual(['sandbox/infra']);
  });
  test('a kept repo that is active drops out of the ignored-only view', () => {
    const keep = new Set(['github:demo/api']);
    expect(
      names(filterRepos(rows, { ...none, ignored: 'only' }, keep)),
    ).toEqual(['demo/api', 'demo/web']);
  });
  test('a non-default choice is a filter that Clear filters can undo', () => {
    expect(filtersAreClear({ ...none, ignored: 'all' })).toBe(false);
    expect(filtersAreClear({ ...none, ignored: 'active' })).toBe(true);
  });
});

describe('the Setting filter', () => {
  const none = { forge: '', search: '' };
  const list = [
    repo('github', 'a', { autoUpdateBranchOwn: true }),
    repo('github', 'b', { rebaseBotsOwn: true }),
    repo('github', 'c', { autoUpdateBranch: true }),
    repo('github', 'd', {
      ignored: true,
      ignoredPRs: true,
      rebaseBotsOwn: true,
    }),
  ];
  const names = (r: RepoRow[]) => r.map((x) => x.fullName);

  test('unset and All keep every repo', () => {
    expect(names(filterRepos(list, none))).toEqual(['a', 'b', 'c']);
    expect(names(filterRepos(list, { ...none, setting: 'all' }))).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  test('Default and Own go by the stored choice, not the value', () => {
    expect(names(filterRepos(list, { ...none, setting: 'default' }))).toEqual([
      'c',
    ]);
    expect(names(filterRepos(list, { ...none, setting: 'own' }))).toEqual([
      'a',
      'b',
    ]);
  });

  test('Own leaves out ignored repos even when they are shown', () => {
    expect(
      names(filterRepos(list, { ...none, ignored: 'all', setting: 'own' })),
    ).toEqual(['a', 'b']);
  });

  test('a toggled repo stays while its key is kept', () => {
    const keep = new Set(['github:c']);
    expect(names(filterRepos(list, { ...none, setting: 'own' }, keep))).toEqual(
      ['a', 'b', 'c'],
    );
  });

  test('a non-default choice is a filter that Clear filters can undo', () => {
    expect(filtersAreClear({ ...none, setting: 'all' })).toBe(true);
    expect(filtersAreClear({ ...none, setting: 'own' })).toBe(false);
    expect(filtersAreClear({ ...none, setting: 'default' })).toBe(false);
  });

  test('the group is drawn only for an own setting or a picked choice', () => {
    expect(settingOffered(list, none)).toBe(true);
    const followers = [repo('github', 'a'), list[3] as RepoRow];
    expect(settingOffered(followers, none)).toBe(false);
    expect(settingOffered(followers, { ...none, setting: 'own' })).toBe(true);
  });
});

// The number on a pill: what the list would hold if it were picked (#8673).
describe('the count on a filter pill', () => {
  const list = [
    repo('github', 'demo/a', { autoUpdateBranchOwn: true, hasWebhook: true }),
    repo('github', 'demo/b', { hasWebhook: false }),
    repo('forgejo', 'demo/c', { ignored: true, hasWebhook: true }),
    repo('forgejo', 'demo/d', { hasWebhook: true }),
  ];
  const none = { forge: '', search: '' };

  test('counts a choice in place of the one picked in its group', () => {
    const picked = { ...none, forge: 'github' };
    expect(repoPickCount(list, picked, { forge: 'forgejo' })).toBe(1);
    expect(repoPickCount(list, none, { ignored: 'only' })).toBe(1);
    expect(repoPickCount(list, none, { ignored: 'active' })).toBe(3);
  });

  test('counts against the other filters, the search and polling only', () => {
    expect(
      repoPickCount(list, { ...none, forge: 'github' }, { setting: 'default' }),
    ).toBe(1);
    expect(
      repoPickCount(list, { ...none, ignored: 'all' }, { forge: 'forgejo' }),
    ).toBe(2);
    expect(
      repoPickCount(list, { ...none, search: 'c' }, { ignored: 'active' }),
    ).toBe(0);
    expect(
      repoPickCount(list, { ...none, pollingOnly: true }, { forge: 'github' }),
    ).toBe(1);
  });
});

describe('the repo count', () => {
  test('says how many rows match out of those tracked', () => {
    expect(repoCountText(12, 78)).toBe('Showing 12 of 78 repos');
    expect(repoCountText(78, 78)).toBe('Showing all 78 repos');
    expect(repoCountText(1, 1)).toBe('Showing all 1 repo');
    expect(repoCountText(0, 5)).toBe('Showing 0 of 5 repos');
  });
});

describe('the forge choices under the Setting filter', () => {
  const list = [
    repo('github', 'demo/a', { autoUpdateBranchOwn: true }),
    repo('forgejo', 'demo/b'),
    repo('forgejo', 'demo/c'),
  ];
  test('offer only forges with a row the filter keeps', () => {
    const none = { forge: '', search: '' };
    // One forge left of two tracked: it is drawn in place of All (#8585).
    expect(forgeChoices(list, { ...none, setting: 'own' })).toEqual(['github']);
    expect(
      forgeChoices(list, { ...none, forge: 'forgejo', setting: 'own' }),
    ).toEqual(['github', 'forgejo']);
  });
});

describe('the Ignored choices', () => {
  const none = { forge: '', search: '' };
  const offered = (list: RepoRow[], filter: Partial<RepositoriesFilter> = {}) =>
    ignoredChoices(list, { ...none, ...filter });

  test('nothing ignored draws no Ignored group', () => {
    expect(offered(rows.slice(2))).toEqual([]);
  });

  test('a mix of ignored and active repos offers All, Hide and Only', () => {
    expect(offered(rows)).toEqual(['all', 'active', 'only']);
  });

  test('every repo ignored still offers a way to see them', () => {
    const list = [repo('github', 'demo/a', { ignored: true })];
    expect(offered(list)).toEqual(['all', 'active', 'only']);
    // Only would list what All already does.
    expect(offered(list, { ignored: 'all' })).toEqual(['all', 'active']);
  });

  test('a picked choice stays, with the default to undo it', () => {
    const list = [repo('github', 'demo/a'), repo('github', 'demo/b')];
    expect(offered(list, { ignored: 'only' })).toEqual([
      'all',
      'active',
      'only',
    ]);
  });
});

describe('the search box and the filter bar', () => {
  const none = { forge: '', search: '' };
  const two = [repo('github', 'demo/api'), repo('github', 'demo/web')];

  test('the search goes while the other filters leave exactly one row', () => {
    expect(searchShown(two, none)).toBe(true);
    expect(searchShown(two.slice(1), none)).toBe(false);
    const list = [
      repo('github', 'demo/a', { autoUpdateBranchOwn: true }),
      repo('github', 'demo/b'),
    ];
    expect(searchShown(list, { ...none, setting: 'own' })).toBe(false);
    expect(searchShown(list, { ...none, search: 'demo/a' })).toBe(true);
  });

  test('a row kept after a toggle still counts for the search box', () => {
    const list = [
      repo('github', 'demo/a', { autoUpdateBranchOwn: true }),
      repo('github', 'demo/b'),
    ];
    const off = { ...none, setting: 'default' as const };
    const kept = new Set([repoKey(list[0])]);
    expect(searchShown(list, off, kept)).toBe(true);
  });

  test('the bar goes over one repo with nothing to undo', () => {
    expect(barShown(two, none)).toBe(true);
    expect(barShown(two.slice(1), none)).toBe(false);
    expect(barShown(two.slice(1), { ...none, search: 'x' })).toBe(true);
  });

  test('one ignored repo keeps the bar, which is how to see it', () => {
    expect(barShown([repo('github', 'demo/a', { ignored: true })], none)).toBe(
      true,
    );
  });
});

describe('what the repo count counts against', () => {
  const list = [
    repo('github', 'a'),
    repo('github', 'b', { ignored: true }),
    repo('github', 'c'),
  ];
  const none = { forge: '', search: '' };

  test('the default view leaves ignored repos out of the total', () => {
    expect(repoScope(list, none)).toBe(2);
  });
  test('showing or isolating ignored repos counts them', () => {
    expect(repoScope(list, { ...none, ignored: 'all' })).toBe(3);
    expect(repoScope(list, { ...none, ignored: 'only' })).toBe(1);
  });
  test('a kept row counts, so shown never exceeds the total', () => {
    expect(repoScope(list, none, new Set(['github:b']))).toBe(3);
  });
});
