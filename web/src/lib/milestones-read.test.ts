/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { type MilestoneQuery, readMilestones } from './milestones-read';
import { defaultFilters } from './milestones-view';

const query = (over: Partial<MilestoneQuery> = {}): MilestoneQuery => ({
  filters: defaultFilters(),
  sort: 'due',
  page: 1,
  today: '2026-12-26',
  ...over,
});

const askedFor = async (q: MilestoneQuery) => {
  let asked = '';
  await readMilestones(q, async (url) => {
    asked = url;
    return new Response('{}', { status: 500 });
  });
  return asked;
};

const reply = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status });

describe('readMilestones', () => {
  test('asks for one page of the open milestones by due date, with the reader’s day', async () => {
    expect(await askedFor(query())).toBe(
      '/api/v1/milestones?state=open&today=2026-12-26&sort=due&page=1&perPage=25',
    );
  });

  test('sends each filter that is set, the search trimmed', async () => {
    const asked = await askedFor(
      query({
        filters: {
          state: 'closed',
          due: 'overdue',
          forge: 'forgejo',
          search: '  road map ',
        },
        sort: 'repo',
        page: 3,
      }),
    );
    expect(asked).toBe(
      '/api/v1/milestones?state=closed&due=overdue&forge=forgejo&q=road+map&today=2026-12-26&sort=repo&page=3&perPage=25',
    );
  });

  test('leaves the state out for All', async () => {
    const asked = await askedFor(
      query({ filters: { ...defaultFilters(), state: 'all', search: ' ' } }),
    );
    expect(asked).toBe(
      '/api/v1/milestones?today=2026-12-26&sort=due&page=1&perPage=25',
    );
  });

  test('hands back the page, its figures and the forges', async () => {
    const body = {
      milestones: [{ number: 1 }],
      forges: [{ forge: 'github', readable: true }],
      filling: true,
      total: 26,
      all: 30,
      page: 2,
      perPage: 25,
      counts: { state: {}, due: {}, forge: { all: 26 } },
    };
    const { perPage, ...page } = body;
    expect(perPage).toBe(25);
    const read = await readMilestones(query(), reply(200, body));
    expect(read as unknown).toEqual({ kind: 'ready', ...page });
  });

  test('a 401 is signed out', async () => {
    expect(await readMilestones(query(), reply(401, {}))).toEqual({
      kind: 'signed-out',
    });
  });

  test("other failures carry the server's words, else the status", async () => {
    expect(
      await readMilestones(query(), reply(500, { error: 'boom' })),
    ).toEqual({
      kind: 'error',
      message: 'boom',
    });
    expect(
      await readMilestones(
        query(),
        async () => new Response('x', { status: 502 }),
      ),
    ).toEqual({
      kind: 'error',
      message: 'The milestones could not be read (502).',
    });
  });

  test('a network failure is a result, not a throw', async () => {
    expect(
      await readMilestones(query(), async () => {
        throw new Error('offline');
      }),
    ).toEqual({
      kind: 'error',
      message: 'The milestones could not be read. Check the connection.',
    });
  });
});
