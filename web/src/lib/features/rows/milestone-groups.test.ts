/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { resetForgeCapabilities } from '../../data/forges';
import { teachShippedForges } from '../../data/forges-fixture';
import { listMilestoneGroups } from './milestone-groups';

// Issues grouped by milestone: which rows share a heading, what the heading
// says about them, and the order of the groups. The browser tests cover how
// the heading is drawn.

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

const NOW = Date.parse('2026-03-10T12:00:00Z');

interface Ms {
  number: number;
  title: string;
  state: 'open' | 'closed';
  dueOn: string | null;
  openCount: number;
  closedCount: number;
}

const ms = (over: Partial<Ms> = {}): Ms => ({
  number: 1,
  title: 'v2.0',
  state: 'open',
  dueOn: null,
  openCount: 1,
  closedCount: 1,
  ...over,
});

const row = (
  number: number,
  milestone: Ms | null,
  repo = 'acme/app',
  forge = 'github',
) => ({ forge, repo, number, milestone });

const groups = (rows: ReturnType<typeof row>[]) =>
  listMilestoneGroups(rows, NOW);
const facts = (rows: ReturnType<typeof row>[]) => groups(rows)[0].milestone;

describe('listMilestoneGroups', () => {
  test('puts one name from several repositories in one group, whatever its case', () => {
    const [group, ...rest] = groups([
      row(1, ms({ title: 'v2.0' })),
      row(2, ms({ title: 'V2.0', number: 4 }), 'acme/web'),
    ]);

    expect(rest).toEqual([]);
    expect(group.name).toBe('v2.0');
    expect(group.count).toBe(2);
    expect(group.entries.map((e) => e.kind)).toEqual(['single', 'single']);
    expect(group.milestone.repos).toEqual(['acme/app', 'acme/web']);
  });

  test('names a group the same whichever row comes first', () => {
    const a = row(1, ms({ title: 'v2.0' }));
    const b = row(2, ms({ title: 'V2.0', number: 4 }), 'acme/web');

    expect(groups([b, a])[0].name).toBe(groups([a, b])[0].name);
  });

  test('sums progress once for each milestone, not once for each row', () => {
    const app = ms({ openCount: 5, closedCount: 3 });
    const web = ms({ number: 4, openCount: 6, closedCount: 6 });

    expect(
      facts([row(1, app), row(2, app), row(3, web, 'acme/web')]),
    ).toMatchObject({ closed: 9, total: 20 });
  });

  test('says which forge when two repositories share a name', () => {
    expect(
      facts([row(1, ms()), row(2, ms(), 'acme/app', 'forgejo')]).repos,
    ).toEqual(['acme/app (GitHub)', 'acme/app (Forgejo)']);
  });

  test('shows the earliest due date and says when they differ', () => {
    expect(
      facts([
        row(1, ms({ dueOn: '2026-04-20' })),
        row(2, ms({ dueOn: '2026-03-31', number: 2 }), 'acme/web'),
      ]),
    ).toMatchObject({
      due: { text: 'Due Mar 31', overdue: false },
      datesDiffer: true,
    });
  });

  test('says dates differ when one milestone has none', () => {
    expect(
      facts([
        row(1, ms({ dueOn: '2026-04-20' })),
        row(2, ms({ number: 2 }), 'acme/web'),
      ]).datesDiffer,
    ).toBe(true);
  });

  test('does not say dates differ when one is the same day written with a time', () => {
    const f = facts([
      row(1, ms({ dueOn: '2026-03-12' })),
      row(2, ms({ number: 2, dueOn: '2026-03-12T00:00:00Z' }), 'acme/web'),
    ]);

    expect(f.datesDiffer).toBe(false);
  });

  test('takes the earlier day when the two are written differently', () => {
    const f = facts([
      row(1, ms({ dueOn: '2026-03-14T00:00:00Z' })),
      row(2, ms({ number: 2, dueOn: '2026-03-12' }), 'acme/web'),
    ]);

    expect(f.due?.text).toBe('Due Mar 12');
  });

  test('does not say dates differ when they agree', () => {
    const due = ms({ dueOn: '2026-04-20' });

    expect(facts([row(1, due), row(2, due, 'acme/web')]).datesDiffer).toBe(
      false,
    );
  });

  test('counts the days an open milestone is overdue', () => {
    expect(facts([row(1, ms({ dueOn: '2026-03-07' }))]).due).toEqual({
      text: 'Overdue by 3 days',
      overdue: true,
    });
  });

  test('says closed, and never overdue, when every milestone is closed', () => {
    expect(
      facts([row(1, ms({ state: 'closed', dueOn: '2026-03-01' }))]),
    ).toMatchObject({ closedState: true, due: { overdue: false } });
  });

  test('is not closed while one of the merged milestones is open', () => {
    expect(
      facts([
        row(1, ms({ state: 'closed' })),
        row(2, ms({ number: 2 }), 'acme/web'),
      ]).closedState,
    ).toBe(false);
  });

  test('orders two groups due the same day by name, however the day is written', () => {
    const order = groups([
      row(1, ms({ title: 'Beta', dueOn: '2026-03-12' })),
      row(2, ms({ title: 'Alpha', number: 2, dueOn: '2026-03-12T00:00:00Z' })),
    ]).map((g) => g.name);

    expect(order).toEqual(['Alpha', 'Beta']);
  });

  test('orders overdue first, then by due date, then undated, then none', () => {
    const titled = (title: string, dueOn: string | null) =>
      ms({ title, dueOn, number: title.length });

    expect(
      groups([
        row(1, null),
        row(2, titled('undated-b', null)),
        row(3, titled('later', '2026-05-01')),
        row(4, titled('overdue', '2026-03-08')),
        row(5, titled('undated-a', null)),
        row(6, titled('soon', '2026-03-20')),
        row(7, titled('very-overdue', '2026-01-01')),
      ]).map((g) => g.name),
    ).toEqual([
      'very-overdue',
      'overdue',
      'soon',
      'later',
      'undated-a',
      'undated-b',
      'No milestone',
    ]);
  });

  test('gives the rows with no milestone a group with no progress or date', () => {
    const [group] = groups([row(1, null), row(2, null, 'acme/web')]);

    expect(group.count).toBe(2);
    expect(group.milestone).toMatchObject({
      repos: ['acme/app', 'acme/web'],
      total: 0,
      due: null,
      closedState: false,
    });
  });

  test('keeps a milestone titled "none" apart from no milestone', () => {
    expect(
      groups([row(1, null), row(2, ms({ title: 'No milestone' }))]).length,
    ).toBe(2);
  });
});
