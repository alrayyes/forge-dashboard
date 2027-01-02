/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { CodeScanningAlert } from '#lib/data/code-scanning-alerts.js';
import type { SecretAlert } from '#lib/data/secret-alerts.js';
import type { VulnerabilityReport } from '#lib/data/vulnerability-reports.js';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../data/forges';
import { teachShippedForges } from '../../data/forges-fixture';
import {
  type AdvisoryItem,
  type AdvisoryList,
  alertRows,
  chipsOf,
  cvssBand,
  epssText,
  filterRows,
  forgeWords,
  listNote,
  olderNote,
  readAdvisoryList,
  referenceLinks,
  sameContent,
  severityCounts,
  showCounts,
  summaryOf,
  unreadableText,
} from './advisories-dialog';

beforeEach(teachShippedForges);

afterEach(resetForgeCapabilities);

const item = (over: Partial<AdvisoryItem> = {}): AdvisoryItem => ({
  number: 1,
  state: 'open',
  summary: 'A flaw',
  severity: 'high',
  ...over,
});

describe('severityCounts', () => {
  const items = [
    item({ number: 1, severity: 'critical' }),
    item({ number: 2, severity: 'high' }),
    item({ number: 3, severity: 'high' }),
    item({ number: 4, severity: 'low' }),
    item({ number: 5, severity: undefined }),
  ];

  test('counts each severity, and an advisory with none under no level', () => {
    expect(severityCounts(items)).toEqual({
      critical: 1,
      high: 2,
      medium: 0,
      low: 1,
    });
  });
});

describe('the one list of alerts', () => {
  const secret = (number: number) => ({ number }) as SecretAlert;
  const report = (id: string, severity?: AdvisoryItem['severity']) =>
    ({ id, severity }) as VulnerabilityReport;
  const finding = (number: number, severity?: AdvisoryItem['severity']) =>
    ({ number, severity }) as CodeScanningAlert;
  const rows = alertRows(
    [secret(7)],
    [report('GHSA-r', 'high'), report('GHSA-u')],
    [finding(3, 'high'), finding(4, 'critical')],
    [
      item({ number: 1, severity: 'critical' }),
      item({ number: 2, severity: 'high' }),
      item({ number: 5, severity: 'high' }),
      item({ number: 6, severity: 'low' }),
    ],
  );
  const keys = (list: typeof rows) => list.map((r) => r.key);

  // Leaked secrets, then the worst severity. Inside one severity: a report,
  // then a code finding, then a dependency advisory, each in the order given.
  test('puts the most urgent first', () => {
    expect(keys(rows)).toEqual([
      'secret-7',
      'code-4',
      '1',
      'GHSA-r',
      'code-3',
      '2',
      '5',
      '6',
      'GHSA-u',
    ]);
  });

  test('counts every alert, and each severity across the kinds', () => {
    expect(showCounts(rows)).toEqual({
      all: 9,
      leaked: 1,
      reported: 2,
      critical: 2,
      high: 4,
      medium: 0,
      low: 1,
    });
  });

  test('a choice keeps only its own rows, in the same order', () => {
    expect(keys(filterRows(rows, 'all'))).toEqual(keys(rows));
    expect(keys(filterRows(rows, 'leaked'))).toEqual(['secret-7']);
    expect(keys(filterRows(rows, 'reported'))).toEqual(['GHSA-r', 'GHSA-u']);
    expect(keys(filterRows(rows, 'critical'))).toEqual(['code-4', '1']);
  });
});

describe('chipsOf', () => {
  test('package and ecosystem, scope, then relationship', () => {
    expect(
      chipsOf(
        item({
          package: 'certifi',
          ecosystem: 'pip',
          scope: 'runtime',
          relationship: 'direct',
        }),
      ),
    ).toEqual([
      { kind: 'package', text: 'certifi', detail: 'pip' },
      { kind: 'scope', text: 'runtime' },
      { kind: 'relationship', text: 'direct' },
    ]);
  });

  test('leaves out what GitHub did not say', () => {
    expect(chipsOf(item({ package: 'x' }))).toEqual([
      { kind: 'package', text: 'x', detail: '' },
    ]);
    expect(chipsOf(item())).toEqual([]);
  });
});

describe('referenceLinks', () => {
  test('keeps only http(s) links, each with its host', () => {
    expect(
      referenceLinks([
        'https://nvd.nist.gov/vuln/detail/CVE-1',
        'javascript:alert(1)',
        'not a url',
        'http://example.com/a',
      ]),
    ).toEqual([
      { url: 'https://nvd.nist.gov/vuln/detail/CVE-1', host: 'nvd.nist.gov' },
      { url: 'http://example.com/a', host: 'example.com' },
    ]);
  });

  test('no references is no links', () => {
    expect(referenceLinks(undefined)).toEqual([]);
  });
});

describe('cvssBand', () => {
  test('names the band the score falls in, as the CVSS spec does', () => {
    expect(cvssBand(0)).toBe('None');
    expect(cvssBand(3.9)).toBe('Low');
    expect(cvssBand(4)).toBe('Medium');
    expect(cvssBand(6.9)).toBe('Medium');
    expect(cvssBand(7)).toBe('High');
    expect(cvssBand(8.9)).toBe('High');
    expect(cvssBand(9)).toBe('Critical');
  });
});

describe('epssText', () => {
  test('a probability and its percentile, in percent', () => {
    expect(epssText({ percentage: 0.0084, percentile: 0.78 })).toBe(
      '0.84% (78th percentile)',
    );
  });

  test('says "under 0.01%" instead of 0.00%', () => {
    expect(epssText({ percentage: 0.00001, percentile: 0.01 })).toBe(
      'under 0.01% (1st percentile)',
    );
  });
});

// A restart answers 503 for a few seconds; the dialog's read waits it out (#7471).
describe('readAdvisoryList across a restart', () => {
  const body: AdvisoryList = { state: 'known', advisories: [item()] };
  const env = () => {
    let t = 0;
    return {
      now: () => t,
      random: () => 0,
      sleep: async (ms: number) => {
        t += ms;
      },
    };
  };
  const answers = (...codes: number[]) => {
    let calls = 0;
    const fetcher = async () => {
      const code = codes[Math.min(calls++, codes.length - 1)];
      return new Response(JSON.stringify(code === 200 ? body : {}), {
        status: code,
      });
    };
    return { fetcher, calls: () => calls };
  };

  test('a 503 then a 200 reads the list', async () => {
    const { fetcher } = answers(503, 200);
    expect(
      await readAdvisoryList('github', 'a/b', fetcher, {
        retry: { env: env() },
      }),
    ).toEqual({ kind: 'ready', list: body });
  });

  test('a 503 that never clears ends in the usual error', async () => {
    const { fetcher } = answers(503);
    expect(
      await readAdvisoryList('github', 'a/b', fetcher, {
        retry: { env: env() },
      }),
    ).toEqual({
      kind: 'error',
      message: 'The advisories could not be read (503).',
    });
  });

  test('a 500 is read once, not retried', async () => {
    const { fetcher, calls } = answers(500, 200);
    await readAdvisoryList('github', 'a/b', fetcher, { retry: { env: env() } });
    expect(calls()).toBe(1);
  });

  test('says it is waiting while it waits', async () => {
    const { fetcher } = answers(503, 200);
    let waited = 0;
    await readAdvisoryList('github', 'a/b', fetcher, {
      retry: { env: env(), onWaiting: () => waited++ },
    });
    expect(waited).toBe(1);
  });

  test('without the retry option a 503 is read once', async () => {
    const { fetcher, calls } = answers(503, 200);
    await readAdvisoryList('github', 'a/b', fetcher);
    expect(calls()).toBe(1);
  });
});

describe('readAdvisoryList', () => {
  const ok = (body: AdvisoryList) => async () =>
    new Response(JSON.stringify(body), { status: 200 });

  test('asks for the repo on its forge and returns the list', async () => {
    let asked = '';
    const body: AdvisoryList = {
      state: 'known',
      advisories: [item()],
    };
    const result = await readAdvisoryList('github', 'acme/x', async (url) => {
      asked = String(url);
      return new Response(JSON.stringify(body), { status: 200 });
    });
    expect(asked).toBe(
      '/api/v1/main-branches/advisories?forge=github&fullName=acme%2Fx',
    );
    expect(result).toEqual({ kind: 'ready', list: body });
  });

  test('an unknown list is still ready: the dialog says why', async () => {
    const body: AdvisoryList = {
      state: 'unknown',
      reason: 'refused',
      advisories: [],
    };
    expect(await readAdvisoryList('github', 'a/b', ok(body))).toEqual({
      kind: 'ready',
      list: body,
    });
  });

  test('a 401 means sign in again', async () => {
    const result = await readAdvisoryList(
      'github',
      'a/b',
      async () => new Response('{}', { status: 401 }),
    );
    expect(result).toEqual({ kind: 'signed-out' });
  });

  test('an error answer carries the server reason', async () => {
    const result = await readAdvisoryList(
      'github',
      'a/b',
      async () =>
        new Response(JSON.stringify({ error: 'rate limited' }), {
          status: 429,
        }),
    );
    expect(result).toEqual({ kind: 'error', message: 'rate limited' });
  });

  test('a dropped request is an error, not a throw', async () => {
    const result = await readAdvisoryList('github', 'a/b', async () => {
      throw new TypeError('network down');
    });
    expect(result).toEqual({ kind: 'error', message: 'network down' });
  });
});

describe('forgeWords', () => {
  test('a Forgejo list talks about OSV and lock files, not alerts', () => {
    const w = forgeWords('forgejo');
    expect(w.linkName).toBe('OSV');
    expect(w.fileLabel).toBe('Lock file');
    expect(w.dateWord).toBe('Published');
    expect(w.patchedLabel).toBe('Fixed in');
    expect(w.empty).toContain('OSV');
    expect(w.empty).not.toContain('Dependabot');
  });

  test('a GitHub list keeps the alert words', () => {
    const w = forgeWords('github');
    expect(w.linkName).toBe('GitHub');
    expect(w.foundIn).toBe('Detected in');
    expect(w.dateWord).toBe('Opened');
    expect(w.patchedLabel).toBe('Patched in');
    expect(w.empty).toContain('Dependabot');
  });
});

describe('unreadableText', () => {
  test('a Forgejo failure also names the forge not answering', () => {
    expect(unreadableText('forgejo', 'failed')).toMatch(/forge did not answer/);
  });

  test('a Forgejo cause is never the GitHub permission advice', () => {
    for (const reason of [undefined, 'not_enabled', 'failed', 'too_many']) {
      const text = unreadableText('forgejo', reason);
      expect(text).not.toMatch(/Dependabot|permission|GitHub/);
    }
  });

  test('each Forgejo cause says what happened', () => {
    expect(unreadableText('forgejo', 'not_enabled')).toContain(
      'OSV_ADVISORIES',
    );
    expect(unreadableText('forgejo', 'failed')).toContain('OSV could not');
    expect(unreadableText('forgejo', 'too_many')).toContain('more');
    expect(unreadableText('forgejo', undefined)).toContain('lock file');
  });

  test('a GitHub cause keeps the permission advice', () => {
    expect(unreadableText('github', 'refused')).toContain('Dependabot');
    expect(unreadableText('github', 'throttled')).toContain('rate limiting');
  });
});

describe('wording follows the advisory source, not the forge name', () => {
  test('a forge described as an OSV source gets the OSV words', () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: {
          label: 'Gitea',
          advisorySource: 'osv',
          advisorySourceLabel: 'OSV',
          advisoryUnknownNeedsReason: true,
        },
      },
    ]);

    expect(forgeWords('gitea').linkName).toBe('OSV');
    expect(unreadableText('gitea', 'failed')).toContain('OSV could not');
  });

  test('the source name in the words is the one the server sent', () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: {
          label: 'Gitea',
          advisorySource: 'osv',
          advisorySourceLabel: 'Vulndb',
          advisoryUnknownNeedsReason: true,
        },
      },
    ]);

    expect(forgeWords('gitea').linkName).toBe('Vulndb');
    expect(forgeWords('gitea').empty).toContain('Vulndb lists none');
    expect(unreadableText('gitea', 'failed')).toContain('Vulndb could not');
    expect(unreadableText('gitea', 'failed')).not.toContain('OSV');
  });

  test('a source the server did not name is said neutrally, not by a guess', () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: {
          label: 'Gitea',
          advisorySource: 'osv',
          advisoryUnknownNeedsReason: true,
        },
      },
    ]);

    expect(forgeWords('gitea').linkName).toBe('the advisory');
    expect(unreadableText('gitea', 'failed')).not.toContain('OSV');
  });

  test('a Dependabot-style source says its empty list with the server name', () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: {
          label: 'Gitea',
          advisorySource: 'dependabot',
          advisorySourceLabel: 'Alertbot',
          advisoryUnknownNeedsReason: false,
        },
      },
    ]);

    expect(forgeWords('gitea').empty).toBe(
      'No open advisories. Alertbot reports none for this repository.',
    );
  });

  test('a Dependabot-style source with no name says its empty list neutrally', () => {
    registerForgeCapabilities([
      {
        forge: 'gitea',
        capabilities: {
          label: 'Gitea',
          advisorySource: 'dependabot',
          advisoryUnknownNeedsReason: false,
        },
      },
    ]);

    expect(forgeWords('gitea').empty).toBe(
      'No open advisories for this repository.',
    );
  });

  test('an undescribed forge gets neither GitHub nor OSV words', () => {
    const w = forgeWords('nowhere');
    expect(JSON.stringify(w)).not.toMatch(/GitHub|Dependabot|OSV/);
    expect(unreadableText('nowhere', 'refused')).not.toMatch(
      /GitHub|Dependabot|OSV/,
    );
  });
});

describe('readAdvisoryList with a refresh', () => {
  test('asks the server to read live only when told to', async () => {
    const asked: string[] = [];
    const fetcher = async (url: string) => {
      asked.push(url);
      return new Response(JSON.stringify({ state: 'known', advisories: [] }));
    };
    await readAdvisoryList('github', 'acme/x', fetcher);
    await readAdvisoryList('github', 'acme/x', fetcher, { refresh: true });
    expect(asked[0]).not.toContain('refresh');
    expect(asked[1]).toContain('refresh=true');
  });
});

describe('sameContent', () => {
  const list = (over: Partial<AdvisoryList> = {}): AdvisoryList => ({
    state: 'known',
    readAt: '2026-11-17T10:00:00Z',
    advisories: [item()],
    ...over,
  });

  test('a later read time alone is the same content', () => {
    expect(sameContent(list(), list({ readAt: '2026-11-17T10:09:00Z' }))).toBe(
      true,
    );
  });

  test('a changed advisory is not', () => {
    const next = list({ advisories: [item({ severity: 'low' })] });
    expect(sameContent(list(), next)).toBe(false);
  });

  test('a flip of the failed flag alone is the same content', () => {
    expect(sameContent(list(), list({ refreshFailed: 'failed' }))).toBe(true);
    expect(sameContent(list({ refreshFailed: 'throttled' }), list())).toBe(
      true,
    );
  });
});

describe('summaryOf', () => {
  const row = { state: 'known' as const, count: 1, highest: 'low' as const };
  const list = (advisories: AdvisoryItem[]): AdvisoryList => ({
    state: 'known',
    advisories,
  });

  test("says the row's count until a list is here", () => {
    expect(summaryOf(row, null)).toBe('1 advisory, low');
  });

  test('says what the list holds once it is here', () => {
    const two = list([
      item({ severity: 'low' }),
      item({ number: 2, severity: 'critical' }),
    ]);
    expect(summaryOf(row, two)).toBe('2 advisories, critical');
  });

  test('says none for a known empty list', () => {
    expect(summaryOf(row, list([]))).toBe('No open advisories');
  });

  test("keeps the row's words for a list that is not known", () => {
    expect(summaryOf(row, { state: 'unknown', advisories: [] })).toBe(
      '1 advisory, low',
    );
  });
});

describe('olderNote', () => {
  const now = Date.parse('2026-11-17T10:30:00Z');

  test('says the list is older and when it was read', () => {
    expect(olderNote('2026-11-17T10:00:00Z', now)).toBe(
      "Couldn't refresh. Showing the list read 30 min ago.",
    );
  });

  test('says so without a time when the server gave none', () => {
    expect(olderNote(undefined, now)).toBe(
      "Couldn't refresh. Showing the last list that was read.",
    );
  });
});

describe('listNote', () => {
  const now = Date.parse('2026-11-17T10:30:00Z');
  const base = { state: 'known', advisories: [] } as unknown as AdvisoryList;

  test('says when a list that read fine was read', () => {
    expect(listNote({ ...base, readAt: '2026-11-17T10:26:00Z' }, now)).toBe(
      'Read 4 min ago.',
    );
    expect(listNote({ ...base, readAt: '2026-11-17T10:30:00Z' }, now)).toBe(
      'Read just now.',
    );
  });

  test('says nothing when the server gave no read time', () => {
    expect(listNote(base, now)).toBe('');
  });

  test('a failed refresh keeps the older wording', () => {
    expect(
      listNote(
        { ...base, readAt: '2026-11-17T10:00:00Z', refreshFailed: 'failed' },
        now,
      ),
    ).toBe("Couldn't refresh. Showing the list read 30 min ago.");
  });
});

describe('unreadableText names the forge by its label', () => {
  test('a Dependabot-sourced forge reads as its own label', () => {
    registerForgeCapabilities([
      {
        forge: 'github',
        capabilities: {
          label: 'Octoforge',
          advisorySource: 'dependabot',
          advisoryUnknownNeedsReason: false,
        },
      },
    ]);
    for (const reason of ['refused', 'throttled', 'bogus']) {
      const text = unreadableText('github', reason);
      expect(text).toContain('Octoforge');
      expect(text).not.toContain('GitHub');
    }
  });
});
