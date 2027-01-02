import { page } from 'vitest/browser';

// Milestones relative to the real today, so overdue and "next 14 days" hold
// whenever the suite runs.
const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

const m = (over: Record<string, unknown>) => ({
  forge: 'github',
  repo: 'demo-org/gadget-api',
  number: 1,
  title: 'v2.1 release',
  description: 'Ship the gadget.',
  state: 'open',
  dueOn: null,
  openCount: 3,
  closedCount: 4,
  url: 'https://github.com/demo-org/gadget-api/milestone/1',
  updatedAt: '2026-12-10T10:00:00Z',
  ...over,
});

// The page follows the dashboard stream, and no server answers it here. A test
// that speaks for the stream puts its own in over this one.
window.EventSource = class {
  addEventListener() {}
  close() {}
} as unknown as typeof EventSource;

export const LIST = [
  m({ number: 1, title: 'Overdue one', dueOn: day(-8), description: 'Late.' }),
  m({
    number: 2,
    title: 'Due soon',
    dueOn: day(3),
    repo: 'demo-org/widget-ui',
  }),
  m({ number: 3, title: 'Far off', dueOn: day(90), repo: 'demo-org/zeta' }),
  m({
    number: 4,
    title: 'Done and dusted',
    forge: 'forgejo',
    repo: 'demo-org/forge-tools',
    openCount: 0,
    closedCount: 5,
    description: '',
  }),
  m({
    number: 5,
    title: 'Shipped long ago',
    state: 'closed',
    openCount: 0,
    closedCount: 9,
    dueOn: day(-60),
    repo: 'demo-org/old',
  }),
];

// What the server says about LIST under the page's first query: open, by due.
export const counts = (over: Record<string, unknown> = {}) => ({
  state: { open: 4, closed: 1, all: 5 },
  due: { any: 4, overdue: 1, soon: 1, none: 1 },
  forge: { all: 4, github: 3, forgejo: 1 },
  ...over,
});

// One page of `rows`, as GET /api/v1/milestones answers a paged read.
export const body = (rows: unknown[], extra: Record<string, unknown> = {}) => ({
  milestones: rows,
  forges: [
    { forge: 'github', readable: true, pushed: true },
    { forge: 'forgejo', readable: true, pushed: false },
  ],
  filling: false,
  total: rows.length,
  all: rows.length,
  page: 1,
  perPage: 25,
  counts: counts(),
  ...extra,
});

export const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// A canned answer per query, not a second server: filtering and ordering are
// the server's and tested there.
export const listAnswer = (query: URLSearchParams) => {
  const [late, soon, far, done, shipped] = LIST;
  if (query.get('q')) return body([], { all: 5 });
  if (query.get('due') === 'overdue' && query.get('state') === 'closed')
    return body([], {
      all: 5,
      counts: counts({
        state: { open: 1, closed: 0, all: 1 },
        due: { any: 1, overdue: 0, soon: 0, none: 0 },
        forge: { all: 0, github: 0, forgejo: 0 },
      }),
    });
  if (query.get('due') === 'overdue')
    return body([late], {
      all: 5,
      counts: counts({ forge: { all: 1, github: 1, forgejo: 0 } }),
    });
  if (query.get('forge') === 'forgejo')
    return body([done], {
      all: 5,
      counts: counts({ due: { any: 1, overdue: 0, soon: 0, none: 1 } }),
    });
  if (query.get('state') === 'closed') return body([shipped], { all: 5 });
  if (query.get('state') === null) return body(LIST);
  if (query.get('sort') === 'repo')
    return body([done, late, soon, far], { all: 5 });
  return body([late, soon, far, done], { all: 5 });
};

/** A fetch that answers each read of the list from `answer`. */
export const server = (
  answer: (query: URLSearchParams) => unknown = listAnswer,
  asked: string[] = [],
) =>
  ((url: string) => {
    asked.push(String(url));
    return Promise.resolve(
      json(answer(new URL(String(url), location.origin).searchParams)),
    );
  }) as unknown as typeof fetch;

export const ready = () =>
  page.getByRole('heading', { name: 'Milestones', level: 1 });
