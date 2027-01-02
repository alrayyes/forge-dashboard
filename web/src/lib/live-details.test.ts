import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { loadFailureText } from './data/load-failure-text.js';
import {
  forgeLabelOf,
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './forges.js';
import {
  detailsOf,
  failureTextOf,
  faultsFirst,
  hasDetails,
  sharedNoteOf,
} from './live-details.js';

// Other files in the same bun process can leave forges registered; start and
// leave every test with none (#8427).
beforeEach(resetForgeCapabilities);
afterEach(resetForgeCapabilities);

const NOW = Date.parse('2026-12-15T12:00:00Z');
const ahead = new Date(NOW + 3_600_000).toISOString();
const budget = (remaining: number) => ({
  name: 'rest' as const,
  limit: 5000,
  remaining,
  resetsAt: ahead,
});

describe('detailsOf (#6350)', () => {
  test('a spent budget offers no retry', () => {
    const d = detailsOf({ forge: 'github', rateLimits: [budget(0)] }, NOW);
    expect(d.retry).toBe(false);
  });

  test('an unreachable forge offers a retry', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'unreachable' },
      NOW,
    );
    expect(d.retry).toBe(true);
  });

  test('a rejected token offers no retry, since only a new token helps', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'unauthorized' },
      NOW,
    );
    expect(d.retry).toBe(false);
  });

  test('an expired sign-in offers no retry, since only signing in helps', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'signin_expired' },
      NOW,
    );
    expect(d.words).toBe('sign-in expired');
    expect(d.retry).toBe(false);
  });

  test('a failing upstream offers a retry', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'upstream_error' },
      NOW,
    );
    expect(d.retry).toBe(true);
  });

  test('names the fault in the status words', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'unauthorized' },
      NOW,
    );
    expect(d.words).toBe('token rejected');
  });

  test('a refusal with no budget spent says the dashboard retries', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'rate_limited' },
      NOW,
    );
    expect(d.next).toBe('The dashboard retries on its own.');
  });

  test('hands each reported budget to a gauge, under its own name', () => {
    const d = detailsOf({ forge: 'github', rateLimits: [budget(100)] }, NOW);
    expect(d.gauges).toEqual([
      { kind: 'REST', budget: budget(100), limitKind: undefined },
    ]);
  });

  test('draws no gauge for an unreachable forge that reports no budget', () => {
    const d = detailsOf(
      { forge: 'forgejo', reachable: false, errorKind: 'unreachable' },
      NOW,
    );
    expect(d.gauges).toEqual([]);
  });

  test('hands a forge with no budget one gauge that reports none', () => {
    const d = detailsOf({ forge: 'forgejo' }, NOW);
    expect(d.gauges).toEqual([
      { kind: 'API budget', budget: undefined, limitKind: undefined },
    ]);
  });

  describe('a forge that says it has no limit (#8365)', () => {
    afterEach(resetForgeCapabilities);

    test('carries the forge capability to its gauge, by capability not name', () => {
      registerForgeCapabilities([
        { forge: 'selfhost', capabilities: { rateLimitKind: 'unlimited' } },
        { forge: 'forgejo', capabilities: { rateLimitKind: 'limited' } },
      ]);
      expect(detailsOf({ forge: 'selfhost' }, NOW).gauges).toEqual([
        { kind: 'API budget', budget: undefined, limitKind: 'unlimited' },
      ]);
      expect(detailsOf({ forge: 'forgejo' }, NOW).gauges).toEqual([
        { kind: 'API budget', budget: undefined, limitKind: 'limited' },
      ]);
    });
  });
});

describe('detailsOf links and age (#6350)', () => {
  afterEach(resetForgeCapabilities);
  const withStatusPage = () =>
    registerForgeCapabilities([
      {
        forge: 'github',
        capabilities: { statusPageUrl: 'https://www.githubstatus.com' },
      },
    ]);

  test('links the forge status page for an unreachable forge', () => {
    withStatusPage();
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'unreachable' },
      NOW,
    );
    expect(d.statusUrl).toBe('https://www.githubstatus.com');
  });

  test('links no status page for a healthy forge', () => {
    withStatusPage();
    expect(
      detailsOf({ forge: 'github', rateLimits: [budget(9)] }, NOW).statusUrl,
    ).toBe('');
  });

  test('links the rate limit docs for a spent budget that carries them', () => {
    const spent = { ...budget(0), helpUrl: 'https://docs.example/limits' };
    const d = detailsOf({ forge: 'github', rateLimits: [spent] }, NOW);
    expect(d.docsUrl).toBe('https://docs.example/limits');
  });

  test('says when the last complete read was', () => {
    const f = {
      forge: 'github',
      reachable: false,
      errorKind: 'unreachable',
      staleSince: new Date(NOW - 5 * 60_000).toISOString(),
    };
    expect(detailsOf(f, NOW).age).toBe('Showing data from 5m ago');
  });

  test('has no age for an unusable stale time', () => {
    const f = {
      forge: 'github',
      reachable: false,
      errorKind: 'unreachable',
      staleSince: '0001-01-01T00:00:00Z',
    };
    expect(detailsOf(f, NOW).age).toBeNull();
  });

  test('has no age for a forge that is not at fault', () => {
    const f = {
      forge: 'github',
      staleSince: new Date(NOW - 300_000).toISOString(),
    };
    expect(detailsOf(f, NOW).age).toBeNull();
  });

  test('links no status page for a spent budget', () => {
    withStatusPage();
    expect(
      detailsOf({ forge: 'github', rateLimits: [budget(0)] }, NOW).statusUrl,
    ).toBe('');
  });

  test('links no status page for a rejected token', () => {
    withStatusPage();
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'unauthorized' },
      NOW,
    );
    expect(d.statusUrl).toBe('');
  });

  test('has no age when the server gives no stale time', () => {
    const f = { forge: 'github', reachable: false, errorKind: 'unreachable' };
    expect(detailsOf(f, NOW).age).toBeNull();
  });
});

describe('detailsOf, a spent budget (#6350)', () => {
  const spentForge = (helpUrl?: string) => ({
    forge: 'github',
    rateLimits: [{ ...budget(0), ...(helpUrl ? { helpUrl } : {}) }],
  });

  test("says why the limit is the forge's", () => {
    const d = detailsOf(spentForge('https://docs.example/limits'), NOW);
    expect(d.why?.text).toContain('not a fault in the dashboard');
  });

  test('lists what still works', () => {
    expect(detailsOf(spentForge(), NOW).stillWorks.length).toBeGreaterThan(0);
  });

  test('says no why for a forge that is not spent', () => {
    const d = detailsOf({ forge: 'github', rateLimits: [budget(100)] }, NOW);
    expect(d.why).toBeNull();
  });

  test('lists nothing that still works for a forge that is not spent', () => {
    const d = detailsOf({ forge: 'github', rateLimits: [budget(100)] }, NOW);
    expect(d.stillWorks).toEqual([]);
  });

  test('says why for a spent budget beside a rejected token', () => {
    const f = {
      ...spentForge(),
      reachable: false,
      errorKind: 'unauthorized',
    };
    expect(detailsOf(f, NOW).why).not.toBeNull();
  });

  test('says which actions a spent REST budget turns off', () => {
    const f = {
      forge: 'github',
      rateLimits: [budget(0), { ...budget(100), name: 'graphql' as const }],
    };
    expect(detailsOf(f, NOW).off).toContain('Merge, Update branch');
  });

  test('says which action a spent GraphQL budget turns off', () => {
    const f = {
      forge: 'github',
      rateLimits: [{ ...budget(0), name: 'graphql' as const }],
    };
    expect(detailsOf(f, NOW).off).toContain('Enable auto-merge is unavailable');
  });

  test('says read-only when both budgets are spent', () => {
    const f = {
      forge: 'github',
      rateLimits: [budget(0), { ...budget(0), name: 'graphql' as const }],
    };
    expect(detailsOf(f, NOW).off).toContain('Read-only');
  });

  test('says read-only for a forge with no GraphQL budget and a spent REST one', () => {
    expect(detailsOf(spentForge(), NOW).off).toContain('Read-only');
  });

  test('says nothing is off when no budget is spent', () => {
    const d = detailsOf({ forge: 'github', rateLimits: [budget(100)] }, NOW);
    expect(d.off).toBeNull();
  });
});

describe('hasDetails (#6350)', () => {
  test('is false when every forge is healthy', () => {
    expect(hasDetails([{ forge: 'github' }], NOW)).toBe(false);
  });

  test('is true when a forge has a fault', () => {
    expect(
      hasDetails(
        [{ forge: 'github', reachable: false, errorKind: 'unreachable' }],
        NOW,
      ),
    ).toBe(true);
  });

  test('is true when a forge reports a budget', () => {
    expect(
      hasDetails([{ forge: 'github', rateLimits: [budget(4000)] }], NOW),
    ).toBe(true);
  });
});

describe('detailsOf: what an outage says (#6350)', () => {
  const down = { forge: 'github', reachable: false };
  const time = (iso: string) => `at ${iso.slice(11, 16)}`;

  test('says what to do about a rejected token, a wrong URL and a retry', () => {
    expect(detailsOf({ ...down, errorKind: 'unauthorized' }, NOW).next).toBe(
      'Reconnect the account in Settings.',
    );
    expect(detailsOf({ ...down, errorKind: 'not_found' }, NOW).next).toBe(
      'Check the instance URL in Settings.',
    );
    expect(detailsOf({ ...down, errorKind: 'unreachable' }, NOW).next).toBe(
      'Retrying automatically.',
    );
  });

  test('says nothing to do for a forge with no fault', () => {
    expect(detailsOf({ forge: 'github' }, NOW).next).toBeNull();
  });

  test('offers Sign in only for an expired sign-in', () => {
    expect(
      detailsOf({ ...down, errorKind: 'signin_expired' }, NOW).signIn,
    ).toBe(true);
    expect(detailsOf({ ...down, errorKind: 'unreachable' }, NOW).signIn).toBe(
      false,
    );
  });

  test('repeats the forge incident and what it affects', () => {
    const d = detailsOf(
      {
        ...down,
        errorKind: 'unreachable',
        providerStatus: {
          indicator: 'major',
          incidents: ['Degraded API'],
          components: ['Git'],
        },
      },
      NOW,
    );
    expect(d.incident).toBe(
      `${forgeLabelOf('github')} reports an incident: Degraded API. Affects: Git.`,
    );
  });

  test('names only the components when there is no incident', () => {
    const d = detailsOf(
      {
        ...down,
        errorKind: 'unreachable',
        providerStatus: {
          indicator: 'major',
          incidents: [],
          components: ['Git', 'Actions'],
        },
      },
      NOW,
    );
    expect(d.incident).toBe(
      `${forgeLabelOf('github')} reports trouble with: Git, Actions.`,
    );
  });

  test('keeps the incident out of a rejected token', () => {
    const d = detailsOf(
      {
        ...down,
        errorKind: 'unauthorized',
        providerStatus: {
          indicator: 'major',
          incidents: ['Degraded API'],
          components: [],
        },
      },
      NOW,
    );
    expect(d.incident).toBeNull();
  });

  test('says what a forge answered for a server error', () => {
    const d = detailsOf(
      {
        ...down,
        errorKind: 'upstream_error',
        upstreamStatus: 502,
        error: 'GitHub answered 502',
      },
      NOW,
    );
    expect(d.upstream).toBe('GitHub answered 502.');
  });

  test('counts the repositories that show older data', () => {
    const d = detailsOf(
      {
        ...down,
        errorKind: 'unreachable',
        staleRepoCount: 2,
        freshestReadAt: '2026-12-15T11:30:00Z',
      },
      NOW,
      time,
    );
    expect(d.older).toBe(
      '2 repositories show older data. The freshest read was at 11:30.',
    );
    expect(detailsOf({ ...down, staleRepoCount: 1 }, NOW, time).older).toBe(
      '1 repository shows older data.',
    );
  });

  test('says all of the repositories when every one shows older data', () => {
    const d = detailsOf(
      { ...down, repoCount: 3, staleRepoCount: 3 },
      NOW,
      time,
    );
    expect(d.older).toBe('All 3 repositories show older data.');
  });

  test('names no freshest read when every repository shows older data', () => {
    const d = detailsOf(
      {
        ...down,
        repoCount: 3,
        staleRepoCount: 3,
        freshestReadAt: '2026-12-15T11:30:00Z',
      },
      NOW,
      time,
    );
    expect(d.older).toBe('All 3 repositories show older data.');
  });

  test('names the freshest read when only some repositories show older data', () => {
    const d = detailsOf(
      {
        ...down,
        repoCount: 3,
        staleRepoCount: 2,
        freshestReadAt: '2026-12-15T11:30:00Z',
      },
      NOW,
      time,
    );
    expect(d.older).toBe(
      '2 repositories show older data. The freshest read was at 11:30.',
    );
  });

  test('says the one repository when it is the only one and shows older data', () => {
    const d = detailsOf(
      { ...down, repoCount: 1, staleRepoCount: 1 },
      NOW,
      time,
    );
    expect(d.older).toBe('The repository shows older data.');
  });

  test('lists the facts of the last failed refresh', () => {
    const d = detailsOf(
      {
        ...down,
        errorKind: 'unreachable',
        failure: {
          path: 'deadline',
          request: 'listing',
          fault: 'dns',
          at: '2026-12-15T11:59:00Z',
          consecutive: 3,
        },
      },
      NOW,
      time,
    );
    expect(d.failure?.what).toBe(
      'The last refresh got no answer in time and was given up.',
    );
    expect(d.failure?.facts).toEqual([
      { term: 'Asked', value: 'Which repositories the forge has' },
      { term: 'How it failed', value: 'The name did not resolve' },
      { term: 'Recorded', value: 'at 11:59' },
      { term: 'In a row', value: '3 refreshes' },
      { term: 'Rows last read', value: 'Never' },
    ]);
  });
});

describe('sharedNoteOf (#6350)', () => {
  test('says nothing unless the fault looks to be on this side', () => {
    expect(sharedNoteOf(undefined)).toBeNull();
    expect(sharedNoteOf({ looksLocal: false, signals: [] })).toBeNull();
  });

  test('says the fault looks local and lists the signals', () => {
    const n = sharedNoteOf({ looksLocal: true, signals: ['dns', 'timeout'] });
    expect(n?.text).toBe(
      'This looks like a problem on this side, not at the forges. They most likely share one cause.',
    );
    expect(n?.signals).toEqual([
      'The name did not resolve',
      'No answer in time',
    ]);
  });
});

describe('detailsOf: the state pill', () => {
  test('says Answering for a healthy forge', () => {
    expect(detailsOf({ forge: 'github' }, NOW).pill).toEqual({
      label: 'Answering',
      tone: 'ok',
    });
  });

  test('says a fault in words, with a bad tone', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'unreachable' },
      NOW,
    );
    expect(d.pill).toEqual({ label: 'Not reachable', tone: 'bad' });
  });

  test('says a spent budget as Budget spent', () => {
    expect(
      detailsOf({ forge: 'github', rateLimits: [budget(0)] }, NOW).pill.label,
    ).toBe('Budget spent');
  });

  test('a nearly spent budget is not called spent', () => {
    expect(
      detailsOf({ forge: 'github', rateLimits: [budget(100)] }, NOW).pill.label,
    ).not.toBe('Budget spent');
  });

  test('says a degraded forge with a warning tone', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'upstream_error' },
      NOW,
    );
    expect(d.pill).toEqual({ label: 'Degraded', tone: 'warn' });
  });
});

describe('detailsOf: refreshes held back', () => {
  const time = (iso: string) => `at ${iso.slice(11, 16)}`;
  const held = (refreshHeldUntil?: string) =>
    detailsOf({ forge: 'github', refreshHeldUntil }, NOW, time).held;

  test('says when background refreshes wait until, while it is ahead', () => {
    expect(held(ahead)).toBe(
      'Background refreshes are held until at 13:00 to keep some budget for you.',
    );
  });

  test('says nothing when nothing is held', () => {
    expect(held(undefined)).toBeNull();
  });

  test('promises nothing from a time already past', () => {
    expect(held(new Date(NOW - 1000).toISOString())).toBeNull();
  });
});

describe('faultsFirst', () => {
  test('lists forges with a fault before healthy ones, keeping the order', () => {
    const rows = ['a', 'b', 'c', 'd'].map((forge, i) =>
      detailsOf(
        i % 2
          ? { forge, reachable: false, errorKind: 'unreachable' }
          : { forge },
        NOW,
      ),
    );
    expect(faultsFirst(rows).map((r) => r.forge)).toEqual(['b', 'd', 'a', 'c']);
  });
});

describe('failureTextOf: the Copy error details text', () => {
  const time = (iso: string) => `at ${iso.slice(11, 16)}`;
  const failing = {
    forge: 'github',
    reachable: false,
    errorKind: 'unreachable',
    staleRepoCount: 2,
    failure: {
      path: 'error' as const,
      request: 'listing' as const,
      fault: 'dns' as const,
      at: '2026-12-15T11:59:00Z',
      consecutive: 3,
    },
  };
  const text = (extra = {}, shared?: Parameters<typeof sharedNoteOf>[0]) =>
    loadFailureText(
      failureTextOf(detailsOf({ ...failing, ...extra }, NOW, time), shared),
    );

  test('carries the forge, its state and the failure facts', () => {
    const t = text();
    expect(t).toContain(`${forgeLabelOf('github')}: Not reachable`);
    expect(t).toContain('The last refresh failed.');
    expect(t).toContain('Asked: Which repositories the forge has');
    expect(t).toContain('How it failed: The name did not resolve');
    expect(t).toContain('In a row: 3 refreshes');
    expect(t).toContain('2 repositories show older data.');
  });

  test('lists the shared signals when the fault looks local', () => {
    const t = text({}, { looksLocal: true, signals: ['dns'] });
    expect(t).toContain('This looks like a problem on this side');
    expect(t).toContain('The name did not resolve');
  });

  test('copies no address, even one quoted in the forge error', () => {
    const t = text({
      errorKind: 'upstream_error',
      upstreamStatus: 502,
      error: 'Bad gateway from https://git.example.org:3000/api/v1',
    });
    expect(t).toContain('[address]');
    expect(t).not.toContain('example.org');
  });
});
