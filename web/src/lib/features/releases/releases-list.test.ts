import { describe, expect, test } from 'bun:test';
import { defaultFilters, type ReleaseQuery } from '../../releases-view';
import { createReleasesList } from './releases-list.svelte.ts';
import type { ReleasesRead } from './releases-read';

type Waiting = (read: ReleasesRead) => void;

const ready = (total: number, page = 1) =>
  ({ kind: 'ready', reply: { total, page } }) as unknown as ReleasesRead;

function setUp() {
  let page = 1;
  let search = '';
  const answers: Waiting[] = [];
  const list = createReleasesList({
    query: (): ReleaseQuery => ({
      filters: { ...defaultFilters(), search },
      sort: 'newest',
      page,
      perPage: 25,
      now: Date.now(),
    }),
    given: (given) => {
      page = given;
    },
    read: () => new Promise((resolve) => answers.push(resolve)),
  });
  return {
    list,
    answers,
    page: () => page,
    turnTo: (next: number) => {
      page = next;
    },
    type: (text: string) => {
      search = text;
    },
  };
}

describe('createReleasesList', () => {
  test('an older answer never replaces a newer one', async () => {
    const { list, answers } = setUp();
    const first = list.load();
    const second = list.load();
    answers[1]?.(ready(2));
    answers[0]?.(ready(1));
    await Promise.all([first, second]);
    expect(list.shown?.reply.total).toBe(2);
  });

  test('a failed re-read keeps what was read', async () => {
    const { list, answers } = setUp();
    const first = list.load();
    answers[0]?.(ready(1));
    await first;
    const again = list.load();
    answers[1]?.({ kind: 'error', message: 'no forge' });
    await again;
    expect([list.phase, list.shown?.reply.total]).toEqual(['ready', 1]);
  });

  test('a page turn that failed goes back and says why', async () => {
    const { list, answers, page, turnTo } = setUp();
    const first = list.load();
    answers[0]?.(ready(60));
    await first;
    turnTo(2);
    const next = list.load();
    answers[1]?.({ kind: 'error', message: 'no forge' });
    await next;
    expect([page(), list.message]).toEqual([1, 'no forge']);
  });

  test('a first read that fails is the error state', async () => {
    const { list, answers } = setUp();
    const first = list.load();
    answers[0]?.({ kind: 'error', message: 'no forge' });
    await first;
    expect([list.phase, list.message]).toEqual(['error', 'no forge']);
  });

  test('a held re-read of the rows on screen is not drawn', async () => {
    const { list, answers } = setUp();
    const first = list.load();
    answers[0]?.(ready(1));
    await first;
    let dropped = 0;
    const again = list.load({ held: () => true, dropped: () => dropped++ });
    answers[1]?.(ready(2));
    await again;
    expect([list.shown?.reply.total, dropped]).toEqual([1, 1]);
  });

  test('a hold never keeps back a query not on screen yet', async () => {
    const { list, answers, turnTo } = setUp();
    const first = list.load();
    answers[0]?.(ready(60));
    await first;
    turnTo(2);
    const next = list.load({ held: () => true, dropped: () => {} });
    answers[1]?.(ready(60, 2));
    await next;
    expect(list.shown?.reply.page).toBe(2);
  });

  test('a search is asked for once, after a pause', async () => {
    const { list, answers, type } = setUp();
    type('a');
    list.loadAfterPause();
    type('ab');
    list.loadAfterPause();
    await Bun.sleep(350);
    expect(answers).toHaveLength(1);
  });
});
