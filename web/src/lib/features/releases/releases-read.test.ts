import { describe, expect, test } from 'bun:test';
import { defaultFilters, type ReleaseQuery } from '../../releases-view';
import { readReleases } from './releases-read';

const query: ReleaseQuery = {
  filters: defaultFilters(),
  sort: 'newest',
  page: 1,
  perPage: 25,
  now: 0,
};
const answer = (status: number, body: string) => async () =>
  new Response(body, { status });

describe('readReleases', () => {
  test('gives the reply', async () => {
    const reply = { releases: [], total: 3, all: 5, page: 1, filling: false };
    const read = await readReleases(query, answer(200, JSON.stringify(reply)));
    expect(read).toEqual({ kind: 'ready', reply } as never);
  });

  test('says the reader is signed out on a 401', async () => {
    expect(await readReleases(query, answer(401, ''))).toEqual({
      kind: 'signed-out',
    });
  });

  test("uses the server's own words for a failure", async () => {
    const read = await readReleases(query, answer(502, '{"error":"no forge"}'));
    expect(read).toEqual({ kind: 'error', message: 'no forge' });
  });

  test('gives the status where the failure has no words', async () => {
    const read = await readReleases(query, answer(502, '<html>'));
    expect(read).toEqual({
      kind: 'error',
      message: 'the server answered 502',
    });
  });

  test('never throws when the request fails', async () => {
    const read = await readReleases(query, async () => {
      throw new TypeError('offline');
    });
    expect(read).toEqual({ kind: 'error', message: 'check the connection' });
  });
});
