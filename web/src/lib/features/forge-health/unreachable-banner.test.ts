/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  healthFacts,
  healthSentence,
  markFreshRead,
} from '../../forge-starting';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../forges';
import { teachShippedForges } from '../../forges-fixture';
import { loadFailureText } from '../../load-failure-text';
import {
  bannerCopy,
  bannerFactLines,
  type DownForge,
  downForges,
} from './unreachable-banner';

beforeEach(teachShippedForges);

const fmt = {
  time: (iso: string) => `T(${iso})`,
  ago: (iso: string) => `A(${iso})`,
};
const gh: DownForge = {
  forge: 'github',
  label: 'GitHub',
  statusPageUrl: 'https://www.githubstatus.com/',
  errorKind: 'unreachable',
  staleSince: '2026-01-01T06:28:00Z',
};
const fj: DownForge = {
  forge: 'forgejo',
  label: 'Forgejo',
  errorKind: 'unreachable',
  staleSince: '2026-01-01T07:00:00Z',
};

describe('bannerCopy', () => {
  afterEach(resetForgeCapabilities);

  test('forges are named in the order of the forge list, a registered third one last', () => {
    registerForgeCapabilities([{ forge: 'gitea' }]);
    const third: DownForge = { forge: 'gitea', label: 'Gitea' };
    expect(bannerCopy([third, fj, gh], fmt).headline).toBe(
      'GitHub, Forgejo and Gitea are unreachable.',
    );
  });

  test('a registered third forge does not jump ahead of a listed one', () => {
    registerForgeCapabilities([{ forge: 'gitea' }]);
    const third: DownForge = { forge: 'gitea', label: 'Gitea' };
    expect(bannerCopy([third, fj], fmt).headline).toBe(
      'Forgejo and Gitea are unreachable.',
    );
  });

  test('a forge the list has never heard of goes after the listed ones, in the order given', () => {
    const a: DownForge = { forge: 'zzz', label: 'Zzz' };
    const b: DownForge = { forge: 'aaa', label: 'Aaa' };
    expect(bannerCopy([a, b, fj], fmt).headline).toBe(
      'Forgejo, Zzz and Aaa are unreachable.',
    );
  });
  test('a forge that sends a status page gets the link, named by its label', () => {
    const third: DownForge = {
      forge: 'gitea',
      label: 'Gitea',
      statusPageUrl: 'https://status.gitea.example/',
    };
    expect(bannerCopy([third], fmt).statusLink).toEqual({
      label: 'Gitea status',
      url: 'https://status.gitea.example/',
    });
  });

  test('the status link is the first down forge that has a page, not the first down forge', () => {
    const noPage: DownForge = { forge: 'aaa', label: 'Aaa' };
    const withPage: DownForge = {
      forge: 'zzz',
      label: 'Zzz',
      statusPageUrl: 'https://status.zzz.example/',
    };
    expect(bannerCopy([noPage, withPage], fmt).statusLink).toEqual({
      label: 'Zzz status',
      url: 'https://status.zzz.example/',
    });
  });

  test('a forge whose status page reports nothing does not shadow one that reports', () => {
    const quiet: DownForge = {
      forge: 'aaa',
      label: 'Aaa',
      providerStatus: { indicator: 'none' },
    };
    const loud: DownForge = {
      forge: 'zzz',
      label: 'Zzz',
      providerStatus: { indicator: 'major', incidents: ['Outage'] },
    };
    expect(bannerCopy([quiet, loud], fmt).incident).toBe(
      'Zzz reports an incident: Outage.',
    );
  });

  test('the incident sentence names the forge by its label', () => {
    const third: DownForge = {
      forge: 'gitea',
      label: 'Gitea',
      providerStatus: { indicator: 'major', incidents: ['Git push is slow'] },
    };
    expect(bannerCopy([third], fmt).incident).toBe(
      'Gitea reports an incident: Git push is slow.',
    );
  });

  test('one forge: named once, age, retrying once, status link for GitHub', () => {
    const c = bannerCopy([gh], fmt);
    expect(c.headline).toBe('GitHub is unreachable.');
    expect(c.detail).toBe(
      'Showing data from T(2026-01-01T06:28:00Z), A(2026-01-01T06:28:00Z). Retrying automatically.',
    );
    expect(c.statusLink).toEqual({
      label: 'GitHub status',
      url: 'https://www.githubstatus.com/',
    });
  });

  test('the age is split out so the page can tick it alone (#3745)', () => {
    const c = bannerCopy([gh], fmt);
    expect(c.age).toEqual({
      since: '2026-01-01T06:28:00Z',
      before: 'Showing data from T(2026-01-01T06:28:00Z), ',
      text: 'A(2026-01-01T06:28:00Z)',
      after: '. Retrying automatically.',
    });
    expect(c.age!.before + c.age!.text + c.age!.after).toBe(c.detail);
  });

  test('both down: the age is the oldest data', () => {
    expect(bannerCopy([fj, gh], fmt).age?.since).toBe('2026-01-01T06:28:00Z');
  });

  test('no staleSince: no age to tick', () => {
    expect(
      bannerCopy([{ ...gh, staleSince: undefined }], fmt).age,
    ).toBeUndefined();
  });

  test('Forgejo alone has no status link', () => {
    expect(bannerCopy([fj], fmt).statusLink).toBeUndefined();
  });

  test('both: one sentence naming both, the oldest data, one status link', () => {
    const c = bannerCopy([fj, gh], fmt);
    expect(c.headline).toBe('GitHub and Forgejo are unreachable.');
    expect(c.detail).toBe(
      'Showing data from T(2026-01-01T06:28:00Z), A(2026-01-01T06:28:00Z). Retrying automatically.',
    );
    expect(c.statusLink).toEqual({
      label: 'GitHub status',
      url: 'https://www.githubstatus.com/',
    });
  });

  test('no staleSince: no age sentence', () => {
    const c = bannerCopy([{ ...gh, staleSince: undefined }], fmt);
    expect(c.detail).toBe('Retrying automatically.');
  });

  test('a start-up gap says starting up and still retries', () => {
    const c = bannerCopy([{ ...gh, startupGap: true }], fmt);
    expect(c.headline).toBe('GitHub is starting up.');
    expect(c.detail).toContain('Retrying automatically.');
  });

  test('an upstream error leads with what the forge answered', () => {
    const c = bannerCopy(
      [
        {
          ...gh,
          errorKind: 'upstream_error',
          upstreamError: 'GitHub answered 503',
        },
      ],
      fmt,
    );
    expect(c.headline).toBe('GitHub answered 503.');
    expect(c.detail).toContain('Retrying automatically.');
  });

  test('a bad token is not retried automatically', () => {
    const c = bannerCopy([{ ...gh, errorKind: 'unauthorized' }], fmt);
    expect(c.detail).toContain('Check the token in Settings.');
    expect(c.detail).not.toContain('Retrying');
  });

  test('an expired sign-in says to sign in again and is not retried', () => {
    const c = bannerCopy([{ ...gh, errorKind: 'signin_expired' }], fmt);
    expect(c.detail).toContain(
      'Your sign-in with GitHub has expired or was revoked. Sign in again.',
    );
    expect(c.detail).not.toContain('Retrying');
    expect(c.detail).not.toContain('Something went wrong');
  });

  describe('an expired sign-in (#6954)', () => {
    const expired: DownForge = { ...gh, errorKind: 'signin_expired' };

    test('is headed as a sign-in to redo, not as unreachable, with Sign in and no Retry or status link', () => {
      const c = bannerCopy([expired], fmt);
      expect(c.headline).toBe('GitHub needs you to sign in again.');
      expect(c.signIn).toBe(true);
      expect(c.retry).toBe(false);
      expect(c.statusLink).toBeUndefined();
    });

    test('names the forge it is about, whichever forge that is', () => {
      const c = bannerCopy([{ ...fj, errorKind: 'signin_expired' }], fmt);
      expect(c.headline).toBe('Forgejo needs you to sign in again.');
      expect(c.detail).toContain('Your sign-in with Forgejo has expired');
    });

    test('beside a forge that is down keeps Retry and that forge status link, and says both', () => {
      const c = bannerCopy(
        [expired, { ...fj, statusPageUrl: 'https://s/' }],
        fmt,
      );
      expect(c.headline).toBe(
        'Forgejo is unreachable. GitHub needs you to sign in again.',
      );
      expect(c.signIn).toBe(true);
      expect(c.retry).toBe(true);
      expect(c.statusLink?.label).toBe('Forgejo status');
    });

    test('offers no Sign in for any other cause', () => {
      for (const errorKind of [
        'unreachable',
        'unauthorized',
        'unknown',
        'rate_limited',
      ]) {
        const c = bannerCopy([{ ...gh, errorKind }], fmt);
        expect(c.signIn).toBe(false);
        expect(c.retry).toBe(true);
      }
    });

    test('the copied details carry the cause code under the forge label', () => {
      const c = bannerCopy(
        [expired, { ...fj, errorKind: 'signin_expired' }],
        fmt,
      );
      expect(
        bannerFactLines(c, [expired, { ...fj, errorKind: 'signin_expired' }]),
      ).toEqual(
        expect.arrayContaining([
          'GitHub error kind: signin_expired',
          'Forgejo error kind: signin_expired',
        ]),
      );
    });
  });

  test('a bad instance URL says so, and the retry sentence is not repeated', () => {
    const c = bannerCopy([{ ...fj, errorKind: 'not_found' }, gh], fmt);
    expect(c.detail).toContain('Check the instance URL in Settings.');
    expect(c.detail.match(/Retrying automatically/g)?.length).toBe(1);
  });

  describe('incident reported by the forge status page (#3633)', () => {
    const status = {
      indicator: 'minor' as const,
      incidents: ['Degraded performance'],
      components: ['Pull Requests'],
    };

    test('names the incident and what it affects, as a second sentence', () => {
      const c = bannerCopy([{ ...gh, providerStatus: status }], fmt);
      expect(c.incident).toBe(
        'GitHub reports an incident: Degraded performance. Affects: Pull Requests.',
      );
      // The first line is untouched.
      expect(c.headline).toBe('GitHub is unreachable.');
    });

    test('several incidents and components are all listed', () => {
      const c = bannerCopy(
        [
          {
            ...gh,
            providerStatus: {
              indicator: 'major',
              incidents: ['Slow Actions', 'Webhook delays'],
              components: ['Actions', 'Webhooks'],
            },
          },
        ],
        fmt,
      );
      expect(c.incident).toBe(
        'GitHub reports an incident: Slow Actions; Webhook delays. Affects: Actions, Webhooks.',
      );
    });

    test('a degraded component with no incident title still says so', () => {
      const c = bannerCopy(
        [
          {
            ...gh,
            providerStatus: { indicator: 'minor', components: ['Actions'] },
          },
        ],
        fmt,
      );
      expect(c.incident).toBe('GitHub reports trouble with: Actions.');
    });

    test('nothing reported, nothing added', () => {
      expect(bannerCopy([gh], fmt).incident).toBeUndefined();
      expect(
        bannerCopy([{ ...gh, providerStatus: { indicator: 'none' } }], fmt)
          .incident,
      ).toBeUndefined();
    });

    test('with both forges down it is still GitHub that reports', () => {
      const c = bannerCopy([fj, { ...gh, providerStatus: status }], fmt);
      expect(c.incident).toBe(
        'GitHub reports an incident: Degraded performance. Affects: Pull Requests.',
      );
    });

    test('a starting-up forge is not blamed on GitHub', () => {
      const c = bannerCopy(
        [{ ...gh, startupGap: true, providerStatus: status }],
        fmt,
      );
      expect(c.incident).toBeUndefined();
    });
  });

  // What the last refresh did, said without guessing why (#4977).
  describe('failure details', () => {
    const failure = {
      path: 'error' as const,
      at: '2026-01-01T09:00:00Z',
      consecutive: 3,
      lastReadAt: '2026-01-01T06:28:00Z',
      request: 'refresh' as const,
    };
    const rows = (f: DownForge) => bannerCopy([f], fmt).details?.[0];

    test('a forge with no failure from the server gets no details', () => {
      expect(bannerCopy([gh, fj], fmt).details).toBeUndefined();
    });

    test('says in plain words what kind of refresh it was, per path', () => {
      const what = (path: 'error' | 'deadline' | 'skipped') =>
        rows({ ...gh, failure: { ...failure, path } })?.what;

      expect(what('error')).toBe('The last refresh failed.');
      expect(what('deadline')).toBe(
        'The last refresh got no answer in time and was given up.',
      );
      expect(what('skipped')).toBe(
        'The last refresh was skipped because the one before it was still running. Nothing was asked.',
      );
    });

    test('gives when it was recorded, how many in a row and when rows were last read', () => {
      expect(rows({ ...gh, failure })?.facts).toEqual([
        { term: 'Asked', value: 'The whole refresh' },
        { term: 'Recorded', value: 'T(2026-01-01T09:00:00Z)' },
        { term: 'In a row', value: '3 refreshes' },
        { term: 'Rows last read', value: 'T(2026-01-01T06:28:00Z)' },
      ]);
    });

    test('one in a row is singular, and a forge never read says so', () => {
      const { lastReadAt: _never, ...unread } = failure;
      expect(
        rows({ ...gh, failure: { ...unread, consecutive: 1 } })?.facts,
      ).toEqual([
        { term: 'Asked', value: 'The whole refresh' },
        { term: 'Recorded', value: 'T(2026-01-01T09:00:00Z)' },
        { term: 'In a row', value: '1 refresh' },
        { term: 'Rows last read', value: 'Never' },
      ]);
    });

    test('says which request failed, in words', () => {
      const asked = (request: 'listing' | 'querying' | 'refresh') =>
        rows({ ...gh, failure: { ...failure, request } })?.facts[0];

      expect(asked('listing')).toEqual({
        term: 'Asked',
        value: 'Which repositories the forge has',
      });
      expect(asked('querying')).toEqual({
        term: 'Asked',
        value: 'The repositories themselves',
      });
      expect(asked('refresh')).toEqual({
        term: 'Asked',
        value: 'The whole refresh',
      });
    });

    test('says how a request that got no response failed, when the server knows', () => {
      const how = (fault?: string) =>
        rows({
          ...gh,
          failure: { ...failure, request: 'querying', fault } as never,
        })?.facts.find((f) => f.term === 'How it failed')?.value;

      expect(how('timeout')).toBe('No answer in time');
      expect(how('dns')).toBe('The name did not resolve');
      expect(how('refused')).toBe('Nothing was listening');
      expect(how('reset')).toBe('The connection was dropped');
      expect(how('tls')).toBe('The secure handshake failed');
      expect(how('resources')).toBe(
        'This machine ran short of files, memory or ports',
      );
      expect(how(undefined)).toBeUndefined();
    });

    test('one entry per forge that has a failure, in the banner order', () => {
      const c = bannerCopy(
        [
          { ...fj, failure },
          { ...gh, failure },
          { ...gh, forge: 'x', label: 'X' },
        ],
        fmt,
      );
      expect(c.details?.map((d) => d.label)).toEqual(['GitHub', 'Forgejo']);
    });

    test('never carries text from the server or a guess at the cause', () => {
      const d = rows({
        ...gh,
        errorKind: 'unreachable',
        failure: { ...failure, path: 'deadline' },
      });
      const all = JSON.stringify(d).toLowerCase();
      expect(all).not.toMatch(
        /outage|down for|because the (forge|server) is|http|token|dial/,
      );
    });
  });

  // The server's facts about where the fault is and how much data is old
  // (#5641, #5644). Absent means nothing extra is said.
  describe('shared failure', () => {
    const shared = (looksLocal: boolean, signals: string[]) =>
      ({ looksLocal, signals }) as never;

    test('says nothing extra without the fact', () => {
      const c = bannerCopy([gh, fj], fmt);
      expect(c.local).toBeUndefined();
      expect(c.shared).toBeUndefined();
    });

    test('says nothing extra when it does not look local', () => {
      const c = bannerCopy([gh, fj], fmt, shared(false, ['deadline']));
      expect(c.local).toBeUndefined();
      expect(c.shared).toBeUndefined();
    });

    test('says the problem looks to be on this side, with one shared cause', () => {
      expect(bannerCopy([gh, fj], fmt, shared(true, ['timeout'])).local).toBe(
        'This looks like a problem on this side, not at the forges. They most likely share one cause.',
      );
    });

    test('does not name a forge when only one is shown, since the fact covers all of them', () => {
      expect(bannerCopy([gh], fmt, shared(true, ['dns'])).local).toBe(
        'This looks like a problem on this side, not at the forges.',
      );
    });

    test('does not say every forge is unreachable when the fault looks shared and local', () => {
      expect(
        bannerCopy([gh, fj], fmt, shared(true, ['timeout'])).headline,
      ).toBe('GitHub and Forgejo did not answer this server.');
      expect(
        bannerCopy([gh, fj], fmt, shared(false, ['timeout'])).headline,
      ).toBe('GitHub and Forgejo are unreachable.');
    });

    test('still says starting up when every forge is in a startup gap, even if it looks local', () => {
      expect(
        bannerCopy(
          [
            { ...gh, startupGap: true },
            { ...fj, startupGap: true },
          ],
          fmt,
          shared(true, ['timeout']),
        ).headline,
      ).toBe('GitHub and Forgejo are starting up.');
    });

    test('keeps the one-forge headline when the fault looks local', () => {
      expect(bannerCopy([gh], fmt, shared(true, ['timeout'])).headline).toBe(
        'GitHub is unreachable.',
      );
    });

    test('puts the signals in plain words in the details, in the order sent', () => {
      expect(
        bannerCopy(
          [gh, fj],
          fmt,
          shared(true, ['dns', 'deadline', 'timeout', 'resources']),
        ).shared,
      ).toEqual([
        'The name did not resolve',
        'A refresh got no answer in time or was not asked',
        'No answer in time',
        'This machine ran short of files, memory or ports',
      ]);
    });

    test('says looks local with no signal as an empty list, never invents one', () => {
      expect(bannerCopy([gh], fmt, shared(true, [])).shared).toEqual([]);
    });
  });

  describe('older data', () => {
    test('says nothing without the facts', () => {
      expect(bannerCopy([gh], fmt).older).toBeUndefined();
    });

    test('says how many repositories show older data and when the freshest read was', () => {
      expect(
        bannerCopy(
          [
            {
              ...gh,
              staleRepoCount: 3,
              freshestReadAt: '2026-01-01T07:30:00Z',
            },
          ],
          fmt,
        ).older,
      ).toEqual([
        'GitHub: 3 repositories show older data. The freshest read was T(2026-01-01T07:30:00Z).',
      ]);
    });

    test('one repository is singular', () => {
      expect(bannerCopy([{ ...gh, staleRepoCount: 1 }], fmt).older).toEqual([
        'GitHub: 1 repository shows older data.',
      ]);
    });

    test('says only what is present, per forge', () => {
      expect(
        bannerCopy(
          [
            { ...fj, freshestReadAt: '2026-01-01T07:30:00Z' },
            { ...gh, staleRepoCount: 2 },
          ],
          fmt,
        ).older,
      ).toEqual([
        'GitHub: 2 repositories show older data.',
        'Forgejo: The freshest read was T(2026-01-01T07:30:00Z).',
      ]);
    });
  });
});

describe('a failed full refresh with newer reads is not an outage (#6364)', () => {
  const freshest = '2026-01-01T07:30:00Z';
  const partial: DownForge = {
    ...gh,
    errorKind: 'unknown',
    freshestReadAt: freshest,
  };

  test('says the full refresh failed and gives both times', () => {
    const c = bannerCopy([{ ...partial, staleRepoCount: 43 }], fmt);
    expect(c.headline).toBe("GitHub's last full refresh failed.");
    expect(c.detail).toBe(
      `The last complete read was at T(${gh.staleSince}), A(${gh.staleSince}). The freshest read was T(${freshest}). Something went wrong talking to it.`,
    );
    expect(c.age?.since).toBe(gh.staleSince);
    expect(c.older).toEqual(['GitHub: 43 repositories show older data.']);
  });

  test.each([
    ['nothing was read since', { freshestReadAt: gh.staleSince }],
    ['the server says nothing of it', { freshestReadAt: undefined }],
    ['the failure has a known kind', { errorKind: 'unreachable' }],
  ])('keeps the unreachable wording when %s', (_, change) => {
    const c = bannerCopy([{ ...partial, ...change }], fmt);
    expect(c.headline).toBe('GitHub is unreachable.');
    expect(c.detail).toStartWith('Showing data from ');
  });

  test('beside a forge that does not answer, each is dated on its own', () => {
    const c = bannerCopy([partial, fj], fmt);
    expect(c.headline).toBe(
      "Forgejo is unreachable. GitHub's last full refresh failed.",
    );
    expect(c.detail).toBe(
      `Showing data from T(${fj.staleSince}), A(${fj.staleSince}). GitHub's last complete read was at T(${gh.staleSince}), and its freshest read was T(${freshest}). Something went wrong talking to it. Retrying automatically.`,
    );
    expect(c.age?.since).toBe(fj.staleSince);
  });

  test('two such forges share the headline', () => {
    const other: DownForge = {
      ...fj,
      errorKind: 'unknown',
      freshestReadAt: freshest,
    };
    expect(bannerCopy([partial, other], fmt).headline).toBe(
      'The last full refresh of GitHub and Forgejo failed.',
    );
  });
});

// The snapshot of the 2026-12-10 report (#6823): a failed full refresh marked
// both forges unreachable while the freshest read was just now. Freshness is
// decided once, from the snapshot's own time, never from the clock.
describe('a forge read a moment ago is not called unreachable (#6823)', () => {
  const generatedAt = '2026-12-10T22:15:30Z';
  const read = '2026-12-10T22:15:20Z';
  type Entry = {
    forge: string;
    reachable: boolean;
    errorKind?: string;
    staleSince?: string;
    freshestReadAt?: string;
    staleRepoCount?: number;
    upstreamStatus?: number;
    error?: string;
  };
  const forgeEntry = (forge: string, more: Partial<Entry> = {}): Entry => ({
    forge,
    reachable: false,
    errorKind: 'unreachable',
    staleSince: read,
    freshestReadAt: read,
    staleRepoCount: 40,
    ...more,
  });
  const copyOf = (
    entries: Entry[],
    page: { at?: string; now?: number; recentlyStarted?: boolean } = {},
  ) =>
    bannerCopy(
      downForges(
        entries.map((e) => markFreshRead(e, page.at ?? generatedAt)),
        {
          readOnly: new Set(),
          now: page.now,
          recentlyStarted: page.recentlyStarted,
        },
      ),
      fmt,
    );
  const both = (more: Partial<Entry> = {}) =>
    ['github', 'forgejo'].map((f) => forgeEntry(f, more));

  test('says the full refresh failed, with the time once, never unreachable', () => {
    const c = copyOf(both());
    expect(c.headline).toBe(
      'The last full refresh of GitHub and Forgejo failed.',
    );
    expect(c.detail).not.toContain('Showing data from');
    expect(c.detail).not.toContain('freshest read');
    expect(c.detail.split(`T(${read})`)).toHaveLength(3);
  });

  test('a lone forge says its time once too', () => {
    const c = copyOf([forgeEntry('github')]);
    expect(c.headline).toBe("GitHub's last full refresh failed.");
    expect(c.detail).toBe(
      `The last complete read was at T(${read}), A(${read}). Retrying automatically.`,
    );
  });

  test('gives both times when a scoped read landed after the complete one', () => {
    const newer = '2026-12-10T22:15:25Z';
    const c = copyOf([
      forgeEntry('github', {
        staleSince: '2026-12-10T22:10:00Z',
        freshestReadAt: newer,
      }),
    ]);
    expect(c.headline).toBe("GitHub's last full refresh failed.");
    expect(c.detail).toContain(`The freshest read was T(${newer}).`);
  });

  test('the same snapshot says the same thing whatever the clock reads', () => {
    const at = (now: number) => copyOf(both(), { now });
    const soon = Date.parse(generatedAt);
    expect(at(soon + 10 * 60_000)).toEqual(at(soon));
  });

  test('keeps the unreachable wording when no read succeeded', () => {
    const c = copyOf(both({ freshestReadAt: undefined }));
    expect(c.headline).toBe('GitHub and Forgejo are unreachable.');
    expect(c.detail).toStartWith('Showing data from ');
  });

  test('fresh up to a minute, then not (59.999s against 60s)', () => {
    const at = (ms: number) =>
      copyOf(both(), { at: new Date(Date.parse(read) + ms).toISOString() })
        .headline;
    expect(at(59_999)).toBe(
      'The last full refresh of GitHub and Forgejo failed.',
    );
    expect(at(60_000)).toBe('GitHub and Forgejo are unreachable.');
  });

  test.each([
    ['a wrong token', { errorKind: 'unauthorized' }],
    ['a wrong instance URL', { errorKind: 'not_found' }],
    ['no kind at all', { errorKind: undefined }],
  ])('%s keeps its own wording however fresh the read', (_, change) => {
    const c = copyOf([forgeEntry('github', change)]);
    expect(c.headline).toBe('GitHub is unreachable.');
  });

  test('an upstream error keeps saying what the forge answered', () => {
    const c = copyOf([
      forgeEntry('github', {
        errorKind: 'upstream_error',
        upstreamStatus: 502,
        error: 'GitHub answered 502',
      }),
    ]);
    expect(c.headline).toBe('GitHub answered 502.');
  });

  // A fresh read wins over the start-up and the local-fault wording: the forge
  // did answer, so there is nothing to start up or blame (#6925). The live
  // region reads the same forge through healthFacts and says the same.
  test('right after a restart, a fresh read still says the full refresh failed', () => {
    const c = bannerCopy(
      downForges(
        both().map((e) => markFreshRead(e, generatedAt)),
        {
          readOnly: new Set(),
          recentlyStarted: true,
        },
      ),
      fmt,
      { looksLocal: true, signals: ['dns'] },
    );
    expect(c.headline).toBe(
      'The last full refresh of GitHub and Forgejo failed.',
    );
  });

  describe('a forge restarting with a fresh read (#6925)', () => {
    const restarting = { recentlyStarted: true };

    test('headline and spoken line both say the full refresh failed', () => {
      const entry = forgeEntry('github');
      const c = copyOf([entry], restarting);
      const [spoken] = healthFacts([entry], generatedAt);
      expect(c.headline).toBe("GitHub's last full refresh failed.");
      expect(c.headline).not.toContain('starting up');
      expect(healthSentence('GitHub', spoken)).toBe(
        'GitHub full refresh failed',
      );
    });

    test('beside a forge still starting up, each keeps its own wording', () => {
      const c = copyOf(
        [
          forgeEntry('github'),
          forgeEntry('forgejo', {
            staleSince: '2026-12-10T22:00:00Z',
            freshestReadAt: undefined,
          }),
        ],
        restarting,
      );
      expect(c.headline).toBe(
        "Forgejo is starting up. GitHub's last full refresh failed.",
      );
    });

    test('once the read is a minute old the forge is starting up again', () => {
      const c = copyOf([forgeEntry('github')], {
        ...restarting,
        at: new Date(Date.parse(read) + 60_000).toISOString(),
      });
      expect(c.headline).toBe('GitHub is starting up.');
    });
  });
});

describe('a rate-limited forge is not an outage (#6344)', () => {
  const resetsAt = '2026-01-01T09:05:00Z';
  const limited: DownForge = {
    ...gh,
    errorKind: 'rate_limited',
    limitResetsAt: resetsAt,
  };

  test('says the limit is reached and when it resets, never unreachable', () => {
    const copy = bannerCopy([limited], fmt);
    expect(copy.headline).toBe("GitHub's rate limit is reached.");
    expect(copy.detail).toEndWith(
      `GitHub is not down. Its limit resets at T(${resetsAt}), and the dashboard retries on its own.`,
    );
    expect(copy.headline + copy.detail).not.toContain('unreachable');
    expect(copy.statusLink).toBeUndefined();
  });

  // A throttle with no spent or low budget behind it can be a server error that
  // asked to be retried, so the banner claims nothing about the forge's health.
  test('with no budget to show for it, claims no outage either way', () => {
    const copy = bannerCopy([{ ...limited, limitResetsAt: undefined }], fmt);
    expect(copy.headline).toBe("GitHub's rate limit stopped the last read.");
    expect(copy.detail).toEndWith('. The dashboard retries on its own.');
    expect(copy.detail).not.toContain('not down');
    expect(copy.statusLink?.label).toBe('GitHub status');
  });

  test('beside a forge that does not answer, each sentence is about its own', () => {
    const copy = bannerCopy([limited, fj], fmt);
    expect(copy.headline).toBe(
      "Forgejo is unreachable. GitHub's rate limit is reached.",
    );
    expect(copy.detail).toBe(
      `Showing data from T(${gh.staleSince}), A(${gh.staleSince}). GitHub is not down. Its limit resets at T(${resetsAt}), and the dashboard retries on its own. Retrying automatically.`,
    );
  });

  test('after the reset, says the limit has reset instead of waiting for it', () => {
    const copy = bannerCopy(
      [{ ...limited, limitResetsAt: undefined, limitResetAt: resetsAt }],
      fmt,
    );
    expect(copy.headline).toBe("GitHub's rate limit stopped the last read.");
    expect(copy.detail).toEndWith(
      `GitHub is not down. Its limit reset at T(${resetsAt}), and the dashboard retries on its own.`,
    );
    expect(copy.statusLink).toBeUndefined();
  });

  test('two rate-limited forges share one sentence', () => {
    const other: DownForge = { ...fj, errorKind: 'rate_limited' };
    expect(
      bannerCopy([limited, { ...other, limitResetsAt: resetsAt }], fmt)
        .headline,
    ).toBe('GitHub and Forgejo have reached their rate limits.');
    expect(bannerCopy([limited, other], fmt).headline).toBe(
      'Rate limits stopped the last read of GitHub and Forgejo.',
    );
  });

  test('takes the latest reset still ahead of the budgets that are low or spent', () => {
    const now = Date.parse('2026-01-01T09:00:00Z');
    const budget = (
      name: 'graphql' | 'rest',
      remaining: number,
      at: string,
    ) => ({ name, limit: 5000, remaining, resetsAt: at });
    const resets = (rateLimits: ReturnType<typeof budget>[]) =>
      downForges(
        [
          {
            forge: 'github',
            reachable: false,
            errorKind: 'rate_limited',
            rateLimits,
          },
        ],
        { readOnly: new Set(), now },
      )[0];
    const of = (rateLimits: ReturnType<typeof budget>[]) =>
      resets(rateLimits).limitResetsAt;
    expect(
      of([
        budget('graphql', 100, resetsAt),
        budget('rest', 4000, '2026-01-01T09:50:00Z'),
      ]),
    ).toBe(resetsAt);
    expect(
      of([budget('graphql', 100, '2026-01-01T08:59:00Z')]),
    ).toBeUndefined();
    // A reset that has passed is kept apart, so it is never worded as ahead.
    for (const remaining of [0, 100])
      expect(
        resets([budget('graphql', remaining, '2026-01-01T08:59:00Z')])
          .limitResetAt,
      ).toBe('2026-01-01T08:59:00Z');
    expect(resets([budget('graphql', 100, resetsAt)]).limitResetAt).toBe(
      undefined,
    );
  });
});

// What Copy adds to the banner's sentence, for a bug report (#6912): the facts
// the Details disclosure and the sentence's side lines hold.
describe('bannerFactLines', () => {
  const failure = {
    path: 'error' as const,
    at: '2026-01-01T09:00:00Z',
    consecutive: 3,
    lastReadAt: '2026-01-01T06:28:00Z',
    request: 'querying' as const,
    fault: 'dns' as const,
  };
  const lines = (
    down: DownForge[],
    shared?: Parameters<typeof bannerCopy>[2],
  ) => bannerFactLines(bannerCopy(down, fmt, shared), down);

  test('has one line per fact the disclosure shows, under the forge', () => {
    expect(lines([{ ...gh, failure }])).toEqual([
      'GitHub error kind: unreachable',
      'GitHub: What: The last refresh failed.',
      'GitHub: Asked: The repositories themselves',
      'GitHub: How it failed: The name did not resolve',
      'GitHub: Recorded: T(2026-01-01T09:00:00Z)',
      'GitHub: In a row: 3 refreshes',
      'GitHub: Rows last read: T(2026-01-01T06:28:00Z)',
    ]);
  });

  test('keeps several forges apart, and adds the shared signals line', () => {
    const out = lines(
      [
        { ...fj, failure: { ...failure, fault: undefined } },
        { ...gh, failure },
      ],
      { looksLocal: true, signals: ['dns', 'timeout'] } as never,
    );
    expect(out.filter((l) => l.startsWith('GitHub: What'))).toHaveLength(1);
    expect(out.filter((l) => l.startsWith('Forgejo: What'))).toHaveLength(1);
    expect(out.indexOf('GitHub: What: The last refresh failed.')).toBeLessThan(
      out.indexOf('Forgejo: What: The last refresh failed.'),
    );
    expect(out.at(-1)).toBe(
      'Shared by every forge: The name did not resolve; No answer in time',
    );
  });

  test('says when the shared signals are none', () => {
    expect(lines([gh], { looksLocal: true, signals: [] } as never).at(-1)).toBe(
      'Shared by every forge: No single sign was recorded.',
    );
  });

  test('a forge with no failure gets its error kind and the older-data facts only', () => {
    expect(
      lines([
        {
          ...gh,
          staleRepoCount: 2,
          freshestReadAt: '2026-01-01T07:30:00Z',
        },
      ]),
    ).toEqual([
      'GitHub error kind: unreachable',
      'GitHub: 2 repositories show older data. The freshest read was T(2026-01-01T07:30:00Z).',
    ]);
  });

  test('leaves out a kind the server did not send', () => {
    expect(lines([{ ...gh, errorKind: undefined }])).toEqual([]);
  });

  test('passes through the scrub with no address, host name or email left', () => {
    const label =
      'https://git.example.com/x ops@example.com db.internal.lan:3000';
    const text = loadFailureText({
      error: 'x',
      facts: lines([{ ...gh, label, failure }]),
    });
    expect(text).toContain('[address]');
    expect(text).not.toMatch(/example\.com|internal\.lan|@|https?:/);
    expect(text).toContain('Rows last read: T(2026-01-01T06:28:00Z)');
  });
});
