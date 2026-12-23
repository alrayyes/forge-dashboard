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

export const reply = (
  milestones: unknown[],
  extra: Record<string, unknown> = {},
) =>
  (async () =>
    new Response(
      JSON.stringify({
        milestones,
        forges: [
          { forge: 'github', readable: true },
          { forge: 'forgejo', readable: true },
        ],
        filling: false,
        ...extra,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as unknown as typeof fetch;

export const ready = () =>
  page.getByRole('heading', { name: 'Milestones', level: 1 });
