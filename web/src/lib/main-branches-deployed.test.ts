/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { MainBranch } from './main-branches';
import { deployedLine } from './main-branches-deployed';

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
  test('is kept for an http(s) address only', () => {
    const line = deployedLine(
      row([
        { ...prod, url: 'https://example.com/run/1' },
        { ...staging, url: 'javascript:alert(1)' },
      ]),
      NOW,
    );

    expect(line?.entries.map((e) => e.url)).toEqual([
      'https://example.com/run/1',
      null,
    ]);
  });
});
