/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { MainBranch } from './main-branches';
import { deployedLine, failedDeployments } from './main-branches-deployed';

// Where a repository is deployed (#8052).

const NOW = Date.parse('2026-12-21T12:00:00Z');

type Deployment = {
  environment: string;
  state: 'success' | 'failed';
  tag?: string;
  sha: string;
  at: string | null;
  url?: string;
  live?: { tag?: string; sha: string };
  behind?: number;
};

const prod: Deployment = {
  environment: 'production',
  state: 'success',
  tag: 'v2.4.1',
  sha: '1234567',
  at: '2026-12-19T12:00:00Z',
};
const staging: Deployment = {
  environment: 'staging',
  state: 'success',
  sha: 'd98f3c2',
  at: '2026-12-21T11:00:00Z',
};

const row = (deployments?: Deployment[]) =>
  ({ deployments }) as unknown as MainBranch;

describe('the row line', () => {
  test('nothing deployed draws no line', () => {
    expect(deployedLine(row(), NOW)).toBeNull();
    expect(deployedLine(row([]), NOW)).toBeNull();
  });

  test('an environment names the tag when a tag was deployed, else the commit', () => {
    const line = deployedLine(row([prod, staging]), NOW);

    expect(line?.entries.map((e) => [e.environment, e.version])).toEqual([
      ['production', 'v2.4.1'],
      ['staging', 'd98f3c2'],
    ]);
  });

  test('says whether the version is a tag, which gets the tag icon (#8252)', () => {
    const line = deployedLine(row([prod, staging]), NOW);

    expect(line?.entries.map((e) => e.tagged)).toEqual([true, false]);
  });

  test('a failure says whether what is still live is a tag (#8252)', () => {
    const failed = (live: Deployment['live']): Deployment => ({
      ...prod,
      state: 'failed',
      live,
    });

    expect(
      deployedLine(row([failed({ tag: 'v1.12.0', sha: 'aaaaaaa' })]), NOW)
        ?.entries[0].stillOnTagged,
    ).toBe(true);
    expect(
      deployedLine(row([failed({ sha: 'aaaaaaa' } as Deployment['live'])]), NOW)
        ?.entries[0].stillOnTagged,
    ).toBe(false);
  });

  test('each entry says how long ago', () => {
    expect(deployedLine(row([prod]), NOW)?.entries[0].age).toBe('2 d ago');
  });

  test('a failure says what is still live', () => {
    const failed: Deployment = {
      ...prod,
      state: 'failed',
      tag: 'v1.12.1',
      at: '2026-12-21T11:40:00Z',
      live: { tag: 'v1.12.0', sha: 'aaaaaaa' },
    };

    const [entry] = deployedLine(row([failed]), NOW)?.entries ?? [];

    expect(entry).toMatchObject({
      failed: true,
      version: 'v1.12.1',
      age: '20 min ago',
      stillOn: 'v1.12.0',
    });
  });

  test('a failure with nothing live before it names no version still live', () => {
    const failed: Deployment = { ...prod, state: 'failed' };

    expect(deployedLine(row([failed]), NOW)?.entries[0].stillOn).toBeNull();
  });
});

describe('how far behind the default branch', () => {
  const behind = (d: Deployment) =>
    deployedLine(row([d]), NOW)?.entries[0].behind;

  test('says by how many commits', () => {
    expect(behind({ ...prod, behind: 5 })).toBe('5 commits behind');
  });

  test('one commit is singular', () => {
    expect(behind({ ...prod, behind: 1 })).toBe('1 commit behind');
  });

  test('says nothing with no count', () => {
    expect(behind(prod)).toBeNull();
  });
});

describe('how many environments show', () => {
  const env = (name: string, extra: Partial<Deployment> = {}): Deployment => ({
    ...prod,
    environment: name,
    ...extra,
  });

  test('two, then a count of the rest', () => {
    const line = deployedLine(
      row([env('a'), env('b'), env('c'), env('d')]),
      NOW,
    );

    expect(line?.entries.map((e) => e.environment)).toEqual(['a', 'b']);
    expect(line?.more).toBe(2);
  });

  test('a failed environment always shows, beyond the two', () => {
    const line = deployedLine(
      row([env('a'), env('b'), env('c'), env('d', { state: 'failed' })]),
      NOW,
    );

    expect(line?.entries.map((e) => e.environment)).toEqual(['a', 'b', 'd']);
    expect(line?.more).toBe(1);
  });
});

describe('the log link', () => {
  const bad = (d: Deployment): Deployment => ({ ...d, state: 'failed' });

  test('is kept for an http(s) address only', () => {
    const line = deployedLine(
      row([
        { ...bad(prod), url: 'https://example.com/run/1' },
        { ...bad(staging), url: 'javascript:alert(1)' },
      ]),
      NOW,
    );

    expect(line?.entries.map((e) => e.url)).toEqual([
      'https://example.com/run/1',
      null,
    ]);
  });

  test('is dropped for a deployment that succeeded (#8257)', () => {
    const line = deployedLine(
      row([{ ...prod, url: 'https://example.com/run/1' }]),
      NOW,
    );

    expect(line?.entries[0].url).toBeNull();
  });

  test('in a mix, only the failed entry keeps it (#8257)', () => {
    const line = deployedLine(
      row([
        { ...prod, url: 'https://example.com/run/1' },
        { ...bad(staging), url: 'https://example.com/run/2' },
      ]),
      NOW,
    );

    expect(line?.entries.map((e) => e.url)).toEqual([
      null,
      'https://example.com/run/2',
    ]);
  });
});

describe('failed deployments for Needs you', () => {
  const failed = (environment: string): Deployment => ({
    ...prod,
    environment,
    state: 'failed',
    tag: 'v1.12.1',
    at: '2026-12-21T11:40:00Z',
    url: 'https://example.com/run/9',
    live: { tag: 'v1.12.0', sha: 'aaaaaaa' },
  });
  const repo = (fullName: string, deployments?: Deployment[]) =>
    ({ forge: 'github', fullName, deployments }) as unknown as MainBranch;

  test('lists only the failed deployments, one per environment', () => {
    const list = failedDeployments([
      repo('demo/ok', [prod, staging]),
      repo('demo/gadgets', [failed('production'), failed('staging'), prod]),
      repo('demo/none'),
    ]);

    expect(list.map((d) => [d.fullName, d.environment])).toEqual([
      ['demo/gadgets', 'production'],
      ['demo/gadgets', 'staging'],
    ]);
  });

  test('says what failed, what is still live, when and where the log is', () => {
    const [d] = failedDeployments([
      repo('demo/gadgets', [failed('production')]),
    ]);

    expect(d).toEqual({
      forge: 'github',
      fullName: 'demo/gadgets',
      environment: 'production',
      version: 'v1.12.1',
      stillOn: 'v1.12.0',
      at: '2026-12-21T11:40:00Z',
      url: 'https://example.com/run/9',
    });
  });

  test('keeps a log link that is an http(s) address only', () => {
    const bad = { ...failed('production'), url: 'javascript:alert(1)' };

    expect(failedDeployments([repo('demo/gadgets', [bad])])[0].url).toBeNull();
  });
});
