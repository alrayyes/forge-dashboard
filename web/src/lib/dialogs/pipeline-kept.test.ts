/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { factsOf } from '../data/check-facts-fixture';
import { readKeptChecks } from './pipeline-kept';

const subject = {
  kind: 'pull_request' as const,
  forge: 'github',
  fullName: 'o/r',
  number: 7,
};

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('readKeptChecks', () => {
  test('asks the kept copy of the pull request, and draws a 200 from it', async () => {
    const checks = [{ name: 'lint', ...factsOf('success'), url: '' }];
    const urls: string[] = [];
    const got = await readKeptChecks(subject, async (url) => {
      urls.push(url);
      return reply(200, { checks, readAt: '2026-12-09T10:00:00Z' });
    });
    expect(urls).toEqual([
      '/api/v1/pull-requests/checks?forge=github&fullName=o%2Fr&number=7&cached=true',
    ]);
    expect(got).toEqual(checks);
  });

  test('reads a 404 as no kept copy, without an error', async () => {
    const got = await readKeptChecks(subject, async () =>
      reply(404, { error: 'no read of these checks is good to answer with' }),
    );
    expect(got).toBeUndefined();
  });

  test('reads any other failure as no kept copy', async () => {
    expect(
      await readKeptChecks(subject, async () => reply(502, {})),
    ).toBeUndefined();
    expect(
      await readKeptChecks(subject, async () => {
        throw new Error('offline');
      }),
    ).toBeUndefined();
  });

  test('has no kept copy for a branch', async () => {
    let asked = false;
    const got = await readKeptChecks(
      { kind: 'main_branch', forge: 'github', fullName: 'o/r' },
      async () => {
        asked = true;
        return reply(200, { checks: [] });
      },
    );
    expect(got).toBeUndefined();
    expect(asked).toBe(false);
  });

  test('gives up on a call that never answers, as on any failure', async () => {
    const hung = (_url: string, init?: { signal?: AbortSignal }) =>
      new Promise<Response>((_, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new Error('t'))),
      );
    expect(await readKeptChecks(subject, hung, 20)).toBeUndefined();
  });
});
