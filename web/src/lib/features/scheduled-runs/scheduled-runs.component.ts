import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../../style.css';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '#lib/data/forges.js';
import { resetScheduledHandRuns } from '#lib/scheduled-hand-run.svelte.js';
import { resetScheduledReruns } from '#lib/scheduled-rerun.svelte.js';
import ScheduledRuns from './ScheduledRuns.svelte';
import {
  DEFAULT_SCHEDULE_FILTER,
  type ScheduledRead,
  type ScheduledRow,
} from './scheduled-runs.js';

const realFetch = window.fetch;
const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

const row = (over: Partial<ScheduledRow>): ScheduledRow => ({
  forge: 'github',
  fullName: 'acme/shop',
  workflow: 'nightly.yml',
  name: 'Nightly tests',
  url: 'https://example.test/wf',
  schedules: [{ cron: '0 3 * * *' }],
  state: 'active',
  dispatchable: false,
  since: at(-2000),
  nextRunAt: at(15),
  lastRunStatus: 'run',
  lastRunReadAt: at(-0.7),
  lastRun: {
    id: 1,
    status: 'success',
    url: 'https://example.test/run/1',
    commit: 'd98f3c2',
    startedAt: at(-9),
    finishedAt: at(-9),
  },
  failingSince: null,
  missed: null,
  rerun: null,
  runByHand: null,
  lastRunByHand: null,
  ...over,
});

const failing = row({
  lastRun: {
    id: 2,
    status: 'failure',
    url: 'https://example.test/run/2',
    commit: 'd98f3c2',
    startedAt: at(-9),
    finishedAt: at(-9),
  },
  failingSince: at(-73),
});
const passing = row({
  forge: 'forgejo',
  fullName: 'acme/api',
  workflow: 'backup.yml',
  name: 'Backup',
});
const fresh = row({
  fullName: 'acme/docs',
  workflow: 'links.yml',
  name: 'Link check',
  lastRunStatus: 'none',
  lastRun: null,
  state: 'active',
});

let answer: () => Promise<Response>;
let reads = 0;
const posts: { url: string; body: unknown }[] = [];
const asked: string[] = [];

const runnable = {
  canRun: true,
  workflows: [
    {
      file: 'deploy.yml',
      name: 'Deploy',
      url: 'https://example.test/deploy',
      inputs: [],
    },
    {
      file: 'nightly.yml',
      name: 'Nightly tests',
      url: 'https://example.test/wf',
      inputs: [{ name: 'full', type: 'boolean', required: false }],
    },
  ],
};
let rerunAnswer: () => Response;
let workflows: () => Response;

const serve = (read: Partial<ScheduledRead>) => {
  answer = () =>
    Promise.resolve(Response.json({ workflows: [], unread: [], ...read }));
};

beforeEach(async () => {
  resetScheduledReruns();
  resetScheduledHandRuns();
  workflows = () => Response.json(runnable);
  posts.length = 0;
  asked.length = 0;
  rerunAnswer = () => new Response(null, { status: 204 });
  reads = 0;
  serve({ workflows: [failing, passing, fresh] });
  window.fetch = ((input: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push({ url: input, body: JSON.parse(String(init.body)) });
      return Promise.resolve(rerunAnswer());
    }
    if (input.startsWith('/api/v1/workflows?')) {
      asked.push(input);
      return Promise.resolve(workflows());
    }
    reads += 1;
    return answer();
  }) as unknown as typeof fetch;
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
    { forge: 'forgejo', capabilities: { label: 'Forgejo' } },
  ]);
  await page.viewport(1280, 900);
});

afterEach(() => {
  window.fetch = realFetch;
  resetForgeCapabilities();
  delete document.documentElement.dataset.theme;
});

const draw = (props: Record<string, unknown> = {}) =>
  render(ScheduledRuns, {
    saved: DEFAULT_SCHEDULE_FILTER,
    onfilter: () => {},
    forges: [],
    ...props,
  });

const rows = () => [...document.querySelectorAll<HTMLElement>('li.mb-row')];
const names = () =>
  rows().map((r) => r.querySelector('.mb-subject')?.textContent?.trim());
const flat = (el: Element | null | undefined) =>
  el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const pills = (group: string) =>
  [
    ...document.querySelectorAll(
      `[aria-labelledby="${group}-label"] .filter-pill`,
    ),
  ].map(flat);
const text = () => flat(document.body);

test('each workflow is a row with its schedule, runs, pill and link', async () => {
  await draw();
  await expect
    .poll(() => names())
    .toEqual(['Nightly tests', 'Backup', 'Link check']);

  const [first] = rows();
  expect(flat(first.querySelector('.mb-repo'))).toBe('acme/shop');
  expect(flat(first)).toContain('Every day at 03:00 UTC');
  expect(flat(first)).toContain('nightly.yml');
  expect(flat(first)).toContain('last run 9 h ago');
  expect(flat(first)).toContain('next run in 15h');
  expect(flat(first)).toContain('Failing for 3 days');
  expect(flat(first.querySelector('.ci-word'))).toBe('Failed');
  const run = first.querySelector<HTMLAnchorElement>('.sched-act a');
  expect(flat(run)).toBe('Open run Nightly tests in acme/shop');
  expect(run?.href).toBe('https://example.test/run/2');

  const never = rows()[2];
  expect(flat(never)).toContain('no run yet');
  expect(flat(never.querySelector('.sched-act a'))).toContain('Open workflow');
  expect(never.querySelector<HTMLAnchorElement>('.sched-act a')?.href).toBe(
    'https://example.test/wf',
  );
  expect(text()).toContain('3 scheduled');
});

test('a past run’s exact time is a tip away, and an old one is a date', async () => {
  serve({
    workflows: [
      row({
        lastRun: {
          id: 3,
          status: 'success',
          url: 'https://example.test/run/3',
          commit: 'd98f3c2',
          startedAt: '2023-11-08T03:00:00Z',
          finishedAt: null,
        },
      }),
    ],
  });
  await draw();
  await expect.poll(() => rows().length).toBe(1);

  const when = rows()[0].querySelector<HTMLElement>('time');
  expect(flat(when)).toBe('8 Nov 2023');
  expect(when?.getAttribute('datetime')).toBe('2023-11-08T03:00:00Z');
  const tip = document.getElementById(
    when?.closest('[aria-describedby]')?.getAttribute('aria-describedby') ?? '',
  );
  expect(flat(tip)).toContain('2023');
  expect(flat(tip)).toMatch(/\d\d:00/);
});

test('a running row says when its run started', async () => {
  serve({
    workflows: [
      row({
        lastRun: {
          id: 4,
          status: 'running',
          url: 'https://example.test/run/4',
          commit: 'd98f3c2',
          startedAt: at(-2),
          finishedAt: null,
        },
      }),
    ],
  });
  await draw();
  await expect.poll(() => rows().length).toBe(1);

  expect(flat(rows()[0])).toContain('started 2 h ago');
  expect(flat(rows()[0])).not.toContain('last run');
});

test('a missed run has its pill, its box, its filter and its workflow link', async () => {
  serve({
    workflows: [
      failing,
      row({
        name: 'Check the backups',
        workflow: 'backups.yml',
        state: 'unknown',
        missed: { lastRunAt: at(-34), firstDueAt: at(-10), dueCount: 1 },
      }),
    ],
  });
  draw();
  await expect.poll(() => rows().length).toBe(2);
  const late = rows()[1];
  expect(flat(late)).toContain('Missed');
  expect(flat(late)).toContain('No run since');
  expect(flat(late)).toContain('It may be turned off in GitHub.');
  expect(flat(late.querySelector('.sched-act'))).toContain('Open workflow');

  const pill = [...document.querySelectorAll<HTMLElement>('button')].find((b) =>
    flat(b).startsWith('Missed'),
  );
  expect(pill?.dataset.status).toBe('missed');
  pill?.click();
  await expect.poll(() => rows().length).toBe(1);
});

test('loading shows the skeleton and says so', async () => {
  answer = () => new Promise(() => {});
  await draw();
  await expect.element(page.getByRole('status').first()).toBeInTheDocument();
  expect(text()).toContain('Loading scheduled runs');
  expect(document.querySelector('[aria-busy="true"] .list-skeleton')).not.toBe(
    null,
  );
  expect(document.querySelector('#sched-search')).toBe(null);
});

test('a failed load says so and reads again on Retry', async () => {
  answer = () => Promise.resolve(new Response(null, { status: 500 }));
  await draw();
  await expect.poll(() => text()).toContain('Couldn’t load scheduled runs.');

  serve({ workflows: [passing] });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => names()).toEqual(['Backup']);
});

test('no scheduled workflows says so', async () => {
  serve({});
  await draw();
  await expect.poll(() => text()).toContain('No scheduled workflows yet.');
});

test('a repository not read yet is never called empty', async () => {
  serve({
    unread: [
      {
        forge: 'github',
        fullName: 'acme/shop',
        reason: 'failed',
        readAt: null,
      },
    ],
  });
  await draw();
  await expect
    .poll(() => text())
    .toContain('acme/shop couldn’t be read, so its workflows may be missing.');
  expect(text()).not.toContain('No scheduled workflows yet.');
});

test('only the choices with rows are offered, and each narrows the list', async () => {
  const saved = vi.fn();
  await draw({ onfilter: saved });
  await expect.poll(() => rows().length).toBe(3);

  expect(pills('sched-status')).toEqual([
    'All',
    'Failing 1',
    'Passing 1',
    'No runs yet 1',
  ]);
  expect(pills('sched-forge')).toEqual(['All', 'Forgejo 1', 'GitHub 2']);

  await page.getByRole('radio', { name: 'Failing 1' }).click();
  await expect.poll(() => names()).toEqual(['Nightly tests']);
  expect(saved).toHaveBeenLastCalledWith(
    expect.objectContaining({ status: 'failed' }),
  );

  document.getElementById('clear-filters-button')?.click();
  await expect.poll(() => rows().length).toBe(3);

  await page.getByRole('searchbox').fill('backup');
  await expect.poll(() => names()).toEqual(['Backup']);
  await page.getByRole('searchbox').fill('nothing like it');
  await expect
    .poll(() => text())
    .toContain('No scheduled runs match these filters.');
  document.querySelector<HTMLButtonElement>('.mb-no-match button')?.click();
  await expect.poll(() => rows().length).toBe(3);
});

test('the rows can be sorted and narrowed to a repository', async () => {
  await draw();
  await expect.poll(() => rows().length).toBe(3);

  await page.getByLabelText('Sort scheduled runs by').selectOptions('repo');
  await expect.poll(() => names()[0]).toBe('Backup');

  await page
    .getByLabelText('Repository', { exact: true })
    .selectOptions('github:acme/docs');
  await expect.poll(() => names()).toEqual(['Link check']);
});

const emptyUnread = {
  unread: [
    {
      forge: 'github' as const,
      fullName: 'acme/shop',
      reason: 'failed' as const,
      readAt: at(-3),
    },
  ],
};

test('no rows and a repository not read since never leaves the tab blank', async () => {
  serve(emptyUnread);
  await draw();
  await expect
    .poll(() => text())
    .toContain(
      'No scheduled workflows when last read. acme/shop couldn’t be read since, so it may have new ones.',
    );
});

test('a queued run is not started yet, not "none yet"', async () => {
  serve({
    workflows: [
      row({
        lastRun: {
          id: 5,
          status: 'queued',
          url: 'https://example.test/run/5',
          commit: 'd98f3c2',
          startedAt: null,
          finishedAt: null,
        },
      }),
    ],
  });
  await draw();
  await expect.poll(() => rows().length).toBe(1);
  expect(flat(rows()[0])).toContain('run not started yet');
});

test('a saved repository or forge with no rows stays chosen', async () => {
  await draw({
    saved: {
      ...DEFAULT_SCHEDULE_FILTER,
      repo: 'forgejo:acme/gone',
      forge: 'forgejo',
    },
  });
  await expect.poll(() => text()).toContain('No scheduled runs match');
  const select = document.querySelector<HTMLSelectElement>('#sched-repository');
  expect(select?.value).toBe('forgejo:acme/gone');
  expect(select?.selectedOptions[0]?.textContent).toContain('acme/gone');
});

test('a saved forge keeps its pills when only the other has rows', async () => {
  serve({ workflows: [failing] });
  await draw({ saved: { ...DEFAULT_SCHEDULE_FILTER, forge: 'forgejo' } });
  await expect.poll(() => text()).toContain('No scheduled runs match');
  await expect
    .element(page.getByRole('radio', { name: 'Forgejo 0' }))
    .toBeVisible();
});

test('links keep a forge’s sub-path, and a bad address draws no link', async () => {
  serve({
    workflows: [
      row({ url: 'https://host.test/forgejo/acme/shop/actions' }),
      row({
        workflow: 'bad.yml',
        name: 'Zed',
        url: 'not a url',
        lastRun: null,
        lastRunStatus: 'none',
      }),
    ],
  });
  await draw();
  await expect.poll(() => rows().length).toBe(2);
  expect(rows()[0].querySelector<HTMLAnchorElement>('a.mb-repo')?.href).toBe(
    'https://host.test/forgejo/acme/shop',
  );
  expect(rows()[1].querySelectorAll('a').length).toBe(0);
  expect(flat(rows()[1])).toContain('acme/shop');
});

test('a stale row says why when its forge is healthy', async () => {
  serve({ workflows: [failing], ...emptyUnread });
  await draw();
  await expect.poll(() => rows().length).toBe(1);
  await page
    .getByRole('button', { name: 'About stale Nightly tests in acme/shop' })
    .click();
  expect(flat(rows()[0])).toContain('This row is as read 3 h ago.');
});

test('a turned-off or missed row has no failing streak', async () => {
  serve({
    workflows: [
      { ...failing, state: 'disabledManually' },
      {
        ...failing,
        workflow: 'late.yml',
        missed: { lastRunAt: at(-34), firstDueAt: at(-10), dueCount: 1 },
      },
    ],
  });
  await draw();
  await expect.poll(() => rows().length).toBe(2);
  expect(text()).not.toContain('Failing for');
});

const down = {
  forge: 'github',
  reachable: false,
  errorKind: 'upstream_error',
};

test('an unreachable forge’s rows are marked stale', async () => {
  await draw({ forges: [down] });
  await expect.poll(() => rows().length).toBe(3);

  expect(text()).toMatch(
    /GitHub can’t be read right now, so its rows are the ones last read 4\d min ago\./,
  );
  expect(rows().map((r) => r.querySelector('.mb-stale') !== null)).toEqual([
    true,
    false,
    true,
  ]);
});

test('a spent limit says when the rows update', async () => {
  await draw({
    forges: [
      {
        forge: 'github',
        reachable: true,
        rateLimits: [
          { kind: 'core', limit: 5000, remaining: 0, resetsAt: at(1) },
        ],
      },
    ],
  });
  await expect.poll(() => rows().length).toBe(3);
  expect(text()).toContain('GitHub’s request limit is used up');
  expect(text()).toContain('They update after');
});

test('reads again when the page asks', async () => {
  const screen = await draw({ refreshed: 0 });
  await expect.poll(() => reads).toBe(1);
  await screen.rerender({ refreshed: 1 });
  await expect.poll(() => reads).toBe(2);
});

test.each(['light', 'dark'])(
  'is axe clean and fits a phone, a tablet and a desktop, %s',
  async (theme) => {
    document.documentElement.dataset.theme = theme;
    serve({
      workflows: [
        failing,
        passing,
        fresh,
        row({
          workflow: 'old.yml',
          name: 'A workflow with a very long name that has to wrap somewhere',
          state: 'disabledInactivity',
          nextRunAt: null,
          schedules: [{ cron: '0 3 1-7 * 1', timezone: 'Europe/Amsterdam' }],
        }),
      ],
      ...emptyUnread,
    });
    await draw();
    await expect.poll(() => rows().length).toBe(4);

    for (const width of [390, 768, 1280]) {
      await page.viewport(width, 900);
      const wide = [...document.querySelectorAll('body *')]
        .filter((el) => el.getBoundingClientRect().right > width)
        .map((el) => `${el.tagName}.${el.className}`)
        .slice(0, 8);
      expect(
        document.documentElement.scrollWidth,
        `${wide}`,
      ).toBeLessThanOrEqual(width);
      const result = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
        rules: { 'document-title': { enabled: false } },
      });
      expect(
        result.violations.map((v) => `${v.id} ${v.nodes[0]?.html}`),
        `${width}px`,
      ).toEqual([]);
    }
  },
);

const rerunnable = row({ ...failing, rerun: { runId: 2, available: true } });
// The row once the forge lists a run other than the finished failure.
const attempt = (
  status: 'queued' | 'running' | 'awaitingApproval' | 'cancelled',
  id: number,
) =>
  row({
    ...rerunnable,
    lastRun: {
      id,
      status,
      url: `https://example.test/run/${id}`,
      commit: 'd98f3c2',
      startedAt: at(-0.01),
      finishedAt: status === 'cancelled' ? at(-0.01) : null,
    },
  });
const act = () => rows()[0].querySelector<HTMLElement>('.sched-act > *');

test('a failed run that can be rerun is rerun from its row', async () => {
  serve({ workflows: [rerunnable] });
  await draw();
  await expect.poll(() => flat(act())).toContain('Rerun failed checks');
  expect(flat(act())).toContain('Nightly tests in acme/shop');

  act()?.click();
  await expect.poll(() => flat(act())).toContain('Rerun queued');
  expect(posts).toEqual([
    {
      url: '/api/v1/scheduled-workflows/rerun-checks',
      body: { forge: 'github', fullName: 'acme/shop', workflow: 'nightly.yml' },
    },
  ]);
  expect(act()?.getAttribute('aria-disabled')).toBe('true');
  expect(flat(document.querySelector('.sched > [role="status"]'))).toBe(
    'Rerun queued for Nightly tests in acme/shop.',
  );
  act()?.click();
  expect(posts).toHaveLength(1);
});

test.each(['queued', 'running', 'awaitingApproval'] as const)(
  'the new attempt listed %s still reads Rerun queued',
  async (status) => {
    serve({ workflows: [rerunnable] });
    const screen = await draw();
    await expect.poll(() => flat(act())).toContain('Rerun failed checks');
    act()?.click();
    await expect.poll(() => flat(act())).toContain('Rerun queued');

    serve({ workflows: [attempt(status, 2)] });
    await screen.rerender({ refreshed: 1 });
    await expect.poll(() => flat(rows()[0])).not.toContain('Failed');
    expect(flat(act())).toContain('Rerun queued');
    expect(act()?.getAttribute('aria-disabled')).toBe('true');
    act()?.click();
    expect(posts).toHaveLength(1);
  },
);

test.each(['queued', 'running', 'cancelled'] as const)(
  'a newer run that is %s offers no rerun of the older one',
  async (status) => {
    serve({ workflows: [attempt(status, 3)] });
    await draw();
    await expect.poll(() => rows().length).toBe(1);
    expect(rows()[0].querySelector('.sched-act button')).toBe(null);
    expect(flat(act())).toContain('Open run');
  },
);

test('a row offering a rerun still opens its run', async () => {
  serve({ workflows: [rerunnable] });
  await draw();
  await expect.poll(() => flat(act())).toContain('Rerun failed checks');
  const link = rows()[0].querySelector<HTMLAnchorElement>('.sched-act a');
  expect(flat(link)).toContain('Open run');
  expect(link?.href).toBe('https://example.test/run/2');
});

test('after a permission refusal the row has Open run and no button', async () => {
  serve({ workflows: [rerunnable] });
  rerunAnswer = () =>
    Response.json(
      { code: 'permission', message: 'Its connection may not rerun checks.' },
      { status: 403 },
    );
  await draw();
  await expect.poll(() => flat(act())).toContain('Rerun failed checks');
  act()?.click();

  await expect
    .poll(() => flat(rows()[0]))
    .toContain('Its connection may not rerun checks.');
  expect(rows()[0].querySelector('.sched-act button')).toBe(null);
  expect(flat(act())).toContain('Open run');
});

test('a refused rerun says why on the row and can be tried again', async () => {
  serve({ workflows: [rerunnable] });
  rerunAnswer = () =>
    Response.json(
      { code: 'forge_refused', message: 'This run is already running.' },
      { status: 409 },
    );
  await draw();
  await expect.poll(() => flat(act())).toContain('Rerun failed checks');
  act()?.click();

  await expect
    .poll(() => flat(rows()[0].querySelector('.status-area')))
    .toContain('GitHub refused the rerun');
  expect(flat(rows()[0])).toContain('This run is already running.');
  expect(flat(act())).toContain('Rerun failed checks');
  expect(act()?.getAttribute('aria-disabled')).toBe(null);
});

test('a run that can’t be rerun says why and opens the run', async () => {
  const reason = 'GitHub can’t rerun a run older than 30 days.';
  serve({
    workflows: [
      row({
        ...failing,
        rerun: { runId: 2, available: false, code: 'run_too_old', reason },
      }),
      row({
        ...failing,
        workflow: 'fork.yml',
        name: 'Zed',
        state: 'disabledFork',
        rerun: {
          runId: 2,
          available: false,
          code: 'workflow_disabled',
          reason: 'The workflow is turned off.',
        },
      }),
    ],
  });
  await draw();
  await expect.poll(() => rows().length).toBe(2);
  for (const [i, why] of [reason, 'The workflow is turned off.'].entries()) {
    expect(flat(rows()[i])).toContain(why);
    expect(rows()[i].querySelector('.sched-act button')).toBe(null);
    const link = rows()[i].querySelector<HTMLAnchorElement>('.sched-act a');
    expect(flat(link)).toContain('Open run');
    expect(link?.href).toBe('https://example.test/run/2');
  }
});

const missed = row({
  lastRunStatus: 'run',
  missed: { lastRunAt: at(-60), firstDueAt: at(-10), dueCount: 1 },
  dispatchable: true,
  runByHand: { available: true },
});
const branchOf = () => 'main';
const action = () =>
  rows()[0].querySelector<HTMLElement>('.sched-act > button, .sched-act > a');
const drawer = () => document.querySelector<HTMLDialogElement>('dialog[open]');
const runButton = () =>
  [...(drawer()?.querySelectorAll('button') ?? [])].find(
    (b) => flat(b) === 'Run workflow',
  );
const handRun = (status: 'success' | 'failure' | 'running', id = 9) => ({
  id,
  status,
  url: 'https://example.test/run/9',
  commit: 'd98f3c2',
  startedAt: at(-2 / 60),
  finishedAt: status === 'running' ? null : at(-2 / 60),
});

test('a missed workflow is run from its row, with the form on it', async () => {
  serve({ workflows: [missed] });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);
  expect(flat(action())).toBe('Run workflow Nightly tests in acme/shop');

  action()?.click();
  await expect.poll(() => flat(drawer())).toContain('Run a workflow');
  await expect.poll(() => flat(drawer())).toContain('What Nightly tests asks');
  expect(flat(drawer())).toContain('acme/shop · main');
  expect(asked).toEqual([
    '/api/v1/workflows?forge=github&fullName=acme%2Fshop&ref=main',
  ]);
  const results = await axe.run(document.body);
  expect(results.violations).toEqual([]);

  runButton()?.click();
  await expect.poll(() => drawer()).toBe(null);
  expect(posts).toEqual([
    {
      url: '/api/v1/workflows/run',
      body: {
        forge: 'github',
        fullName: 'acme/shop',
        workflow: 'nightly.yml',
        ref: 'main',
        inputs: { full: 'false' },
      },
    },
  ]);
  await expect
    .poll(() => flat(action()))
    .toBe('Run started Nightly tests in acme/shop');
  expect(action()?.getAttribute('aria-disabled')).toBe('true');
  expect(text()).toContain('Asked GitHub to run Nightly tests on main.');
  action()?.click();
  expect(drawer()).toBe(null);
});

test('a workflow with no runs yet offers a run by hand too', async () => {
  serve({
    workflows: [
      row({ ...fresh, dispatchable: true, runByHand: { available: true } }),
    ],
  });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);
  expect(flat(action())).toContain('Run workflow');
});

test('a workflow that can’t be started says why and opens its file', async () => {
  const reason = 'Your GitHub connection can’t start it.';
  const runByHand = {
    available: false,
    code: 'permission' as const,
    reason,
  };
  serve({
    workflows: [row({ ...missed, runByHand }), row({ ...fresh, runByHand })],
  });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(2);
  for (const r of rows()) {
    expect(flat(r)).toContain(reason);
    expect(r.querySelector('.sched-act button')).toBe(null);
    const link = r.querySelector<HTMLAnchorElement>('.sched-act a');
    expect(flat(link)).toContain('Open workflow');
    expect(link?.href).toBe('https://example.test/wf');
  }
});

test.each([
  ['success', 'passed'],
  ['failure', 'failed'],
] as const)(
  'a run by hand that ended in %s is said on the row, which stays Missed',
  async (status, word) => {
    serve({ workflows: [row({ ...missed, lastRunByHand: handRun(status) })] });
    await draw({ branchOf });
    await expect.poll(() => rows().length).toBe(1);
    expect(flat(rows()[0])).toContain(`run by hand 2 min ago: ${word}`);
    expect(flat(rows()[0].querySelector('.ci-slot'))).toBe('Missed');
    expect(flat(action())).toContain('Run workflow');
  },
);

test.each([
  ['success', true],
  ['failure', false],
] as const)(
  'a failed row says of a run by hand since that ended in %s',
  async (status, said) => {
    const lastRunByHand = { ...handRun(status), branch: 'main' };
    serve({ workflows: [{ ...failing, lastRunByHand }] });
    await draw({ branchOf });
    await expect.poll(() => rows().length).toBe(1);
    const link = [...rows()[0].querySelectorAll('a')].find((a) =>
      flat(a).startsWith('A run by hand on main passed at '),
    );
    expect(link?.getAttribute('href')).toBe(
      said ? lastRunByHand.url : undefined,
    );
    expect(flat(rows()[0])).not.toContain('run by hand 2');
    expect(flat(rows()[0].querySelector('.ci-slot'))).toBe('Failed');
  },
);

test.each([
  ['success', true],
  ['failure', false],
] as const)(
  'a missed row that also failed says of a %s run by hand from before the miss',
  async (status, said) => {
    const lastRunByHand = {
      ...handRun(status),
      branch: 'main',
      startedAt: at(-20),
      finishedAt: at(-20),
    };
    serve({
      workflows: [
        missedFailing({ runByHand: { available: true }, lastRunByHand }),
      ],
    });
    await draw({ branchOf });
    await expect.poll(() => rows().length).toBe(1);
    const link = [...rows()[0].querySelectorAll('a')].find((a) =>
      flat(a).startsWith('A run by hand on main passed at '),
    );
    expect(link?.getAttribute('href')).toBe(
      said ? lastRunByHand.url : undefined,
    );
    expect(flat(rows()[0])).not.toContain('run by hand 2');
    if (link) {
      expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    }
  },
);

test('a run by hand still going reads Run started', async () => {
  serve({ workflows: [row({ ...missed, lastRunByHand: handRun('running') })] });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);
  expect(flat(rows()[0])).toContain('run by hand 2 min ago: running');
  expect(flat(action())).toContain('Run started');
});

test('the run that was started finishing offers the run again', async () => {
  serve({ workflows: [row({ ...missed, lastRunByHand: handRun('failure') })] });
  const screen = await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);
  action()?.click();
  await expect
    .poll(() => runButton()?.getAttribute('aria-disabled'))
    .toBe('false');
  runButton()?.click();
  await expect.poll(() => flat(action())).toContain('Run started');

  serve({
    workflows: [row({ ...missed, lastRunByHand: handRun('success', 10) })],
  });
  await screen.rerender({ refreshed: 1 });
  await expect.poll(() => flat(action())).toContain('Run workflow');
});

test.each([
  [
    'the branch has no such workflow',
    () => Response.json({ canRun: true, workflows: [runnable.workflows[0]] }),
    'Nightly tests can’t be run by hand on main.',
  ],
  [
    'the connection may not start it',
    () =>
      Response.json({ ...runnable, canRun: false, reason: 'No write access.' }),
    'No write access.',
  ],
  [
    'the read fails',
    () => Response.json({ error: 'GitHub is down' }, { status: 502 }),
    'Couldn’t read the workflows. The forge didn',
  ],
])('the drawer says so when %s', async (_case, reply, words) => {
  workflows = reply;
  serve({ workflows: [missed] });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);
  action()?.click();
  await expect.poll(() => flat(drawer())).toContain(words);
  expect(drawer()?.querySelector('form')).toBe(null);
});

test('the drawer is held to the row’s workflow', async () => {
  serve({ workflows: [missed] });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);
  action()?.click();
  await expect.poll(() => flat(drawer())).toContain('What Nightly tests asks');
  expect(drawer()?.querySelector('select')).toBe(null);
});

test('a branch without the row’s workflow starts nothing', async () => {
  serve({ workflows: [missed] });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);
  action()?.click();
  await expect.poll(() => flat(drawer())).toContain('What Nightly tests asks');

  workflows = () =>
    Response.json({ canRun: true, workflows: [runnable.workflows[0]] });
  const ref = drawer()?.querySelector<HTMLInputElement>('#run-ref');
  if (ref) ref.value = 'old';
  ref?.dispatchEvent(new Event('input', { bubbles: true }));
  runButton()?.click();
  await expect
    .poll(() => flat(drawer()))
    .toContain('Nightly tests can’t be run by hand on old.');
  expect(flat(drawer())).not.toContain('Deploy');
  expect(runButton()?.getAttribute('aria-disabled')).toBe('true');
  expect(posts).toEqual([]);
  expect(flat(action())).toContain('Run workflow');
});

const missedFailing = (over: Partial<ScheduledRow> = {}) =>
  row({
    ...rerunnable,
    missed: missed.missed,
    dispatchable: true,
    ...over,
  });
const actions = () =>
  [...rows()[0].querySelectorAll('.sched-act > button, .sched-act > a')].map(
    (el) => flat(el).replace(' Nightly tests in acme/shop', ''),
  );

test('a missed row with a failed run offers both the run and the rerun', async () => {
  serve({ workflows: [missedFailing({ runByHand: { available: true } })] });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);
  expect(actions()).toEqual([
    'Run workflow',
    'Rerun failed checks',
    'Open run',
  ]);
  // A component drawn on its own has no landmark.
  const results = await axe.run(document.body, {
    rules: { region: { enabled: false } },
  });
  expect(results.violations).toEqual([]);
});

const noStart = {
  available: false,
  code: 'permission' as const,
  reason: 'Your GitHub connection can’t start it.',
};

test('a missed row that can’t be started keeps Open workflow beside the rerun', async () => {
  serve({ workflows: [missedFailing({ runByHand: noStart })] });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);
  expect(actions()).toEqual([
    'Open workflow',
    'Rerun failed checks',
    'Open run',
  ]);
  expect(flat(rows()[0])).toContain(noStart.reason);
});

test('a missed row that can be neither started nor rerun says both', async () => {
  const rerun = { runId: 2, available: false, reason: 'Over 30 days old.' };
  serve({ workflows: [missedFailing({ runByHand: noStart, rerun })] });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);
  expect(actions()).toEqual(['Open workflow', 'Open run']);
  expect(flat(rows()[0])).toContain(noStart.reason);
  expect(flat(rows()[0])).toContain(rerun.reason);
});

const lastRunLinks = () =>
  [...rows()[0].querySelectorAll<HTMLAnchorElement>('.sched-act a')]
    .filter((a) => a.href === 'https://example.test/run/2')
    .map((a) => flat(a));

test.each([
  [
    'missed, with a run by hand',
    { missed: missed.missed, runByHand: { available: true } },
  ],
  ['missed, without one', { missed: missed.missed, runByHand: noStart }],
  ['turned off', { state: 'disabledManually' as const }],
  ['not read again', { lastRunStatus: 'unknown' as const }],
  ['passed', {}],
])('a row that is %s opens its last run once', async (_, over) => {
  serve({
    workflows: [
      row({
        lastRun: {
          id: 2,
          status: 'success',
          url: 'https://example.test/run/2',
          commit: 'd98f3c2',
          startedAt: at(-60),
          finishedAt: at(-60),
        },
        ...over,
      }),
    ],
  });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);

  expect(lastRunLinks()).toEqual(['Open run Nightly tests in acme/shop']);
});

test('a last run whose address is no web address is not linked', async () => {
  serve({
    workflows: [
      row({
        ...missed,
        lastRun: {
          id: 2,
          status: 'success',
          url: 'javascript:alert(1)',
          commit: 'd98f3c2',
          startedAt: at(-60),
          finishedAt: at(-60),
        },
      }),
    ],
  });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);

  expect(actions()).toEqual(['Run workflow']);
});

test.each([
  ['accepts it', () => new Response(null, { status: 204 }), 'Run started'],
  [
    'refuses it',
    () => Response.json({ error: 'No.' }, { status: 403 }),
    'Run workflow',
  ],
])(
  'closing the drawer while the run is sent holds the row until the forge %s',
  async (_case, reply, after) => {
    const errors: unknown[] = [];
    const note = (e: Event) => errors.push(e);
    window.addEventListener('error', note);
    window.addEventListener('unhandledrejection', note);
    let release = () => {};
    const served = window.fetch;
    window.fetch = ((input: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return served(input, init);
      posts.push({ url: input, body: null });
      return new Promise<Response>((done) => {
        release = () => done(reply());
      });
    }) as typeof fetch;

    serve({ workflows: [missed] });
    await draw({ branchOf });
    await expect.poll(() => rows().length).toBe(1);
    action()?.click();
    await expect
      .poll(() => runButton()?.getAttribute('aria-disabled'))
      .toBe('false');
    runButton()?.click();
    await expect.poll(() => posts.length).toBe(1);
    drawer()?.close();
    // `close()` drops `open` at once, but the drawer is only unmounted by the
    // close event that follows. A real answer arrives long after that.
    await expect
      .poll(() => document.querySelector('.pipeline-dialog'))
      .toBe(null);
    await expect.poll(() => flat(action())).toContain('Starting…');
    expect(action()?.getAttribute('aria-disabled')).toBe('true');
    action()?.click();
    expect(drawer()).toBe(null);

    release();
    await expect.poll(() => flat(action())).toContain(after);
    expect(text().includes('Couldn’t start the workflow')).toBe(
      after === 'Run workflow',
    );
    expect(posts.length).toBe(1);
    expect(errors).toEqual([]);
    window.removeEventListener('error', note);
    window.removeEventListener('unhandledrejection', note);
  },
);

test.each([320, 390])(
  'at %ipx a stack of actions has its own full-width row',
  async (width) => {
    // The page's own list styles make the row a grid; they aren't loaded here.
    const grid = document.head.appendChild(document.createElement('style'));
    grid.textContent = '.mb-row { display: grid; gap: 6px 16px; }';
    serve({
      workflows: [missedFailing({ runByHand: { available: true } })],
    });
    await draw({ branchOf });
    await expect.poll(() => rows().length).toBe(1);
    await page.viewport(width, 900);
    const box = (selector: string) =>
      rows()[0].querySelector(selector)!.getBoundingClientRect();
    const act = box('.sched-act');
    expect(act.top).toBeGreaterThanOrEqual(box('.mb-who').bottom);
    expect(act.width).toBeGreaterThanOrEqual(box('.mb-who').width);
    // The pill's row is no taller than the pill.
    expect(box('.mb-top').top - box('.ci-slot').bottom).toBeLessThan(24);
    grid.remove();
  },
);

const pillButtons = () =>
  rows().map((r) => r.querySelector<HTMLButtonElement>('.ci-slot button'));

test('the pill of a row with a run opens that run’s checks', async () => {
  const onchecks = vi.fn();
  await draw({ onchecks });
  await expect.poll(() => rows().length).toBe(3);

  pillButtons()[0]?.click();

  expect(onchecks).toHaveBeenCalledTimes(1);
  const [target] = onchecks.mock.calls[0];
  expect(target.subtitle).toContain('acme/shop · Nightly tests · ');
  expect(target.opener).toBe(pillButtons()[0]);
});

test('a row with no run, or a run not known, has a pill that is no button', async () => {
  serve({
    workflows: [
      fresh,
      row({
        name: 'Unread',
        workflow: 'a.yml',
        lastRun: null,
        lastRunStatus: 'unknown',
      }),
      row({
        name: 'Off',
        workflow: 'b.yml',
        state: 'disabledManually',
        lastRun: null,
        lastRunStatus: 'none',
      }),
      row({
        name: 'Odd',
        workflow: 'c.yml',
        lastRun: {
          id: 9,
          status: 'other',
          url: 'https://example.test/run/9',
          commit: 'd98f3c2',
          startedAt: null,
          finishedAt: null,
        },
      }),
    ],
  });
  await draw({ onchecks: () => {} });
  await expect.poll(() => rows().length).toBe(4);

  expect(pillButtons()).toEqual([null, null, null, null]);
});

// The pill's dialog links to the last run, so the row leaves its own link out.
const onchecks = () => {};

test.each([
  ['passed', {}],
  ['turned off', { state: 'disabledManually' as const }],
  ['missed, with a run by hand', { missed: missed.missed, runByHand: noStart }],
  ['run by hand', { missed: missed.missed, runByHand: { available: true } }],
  [
    'past rerunning',
    { rerun: { runId: 2, available: false, reason: 'Over 30 days old.' } },
  ],
  ['offered a rerun', rerunnable],
])('a row that is %s leaves its run to the pill', async (_, over) => {
  serve({ workflows: [row({ lastRun: failing.lastRun, ...over })] });
  await draw({ branchOf, onchecks });
  await expect.poll(() => rows().length).toBe(1);

  expect(lastRunLinks()).toEqual([]);
  expect(actions()).not.toContain('Open run');
});

test('a missed row whose pill opens the run keeps Open workflow', async () => {
  serve({ workflows: [missedFailing({ runByHand: noStart })] });
  await draw({ branchOf, onchecks });
  await expect.poll(() => rows().length).toBe(1);

  expect(actions()).toEqual(['Open workflow', 'Rerun failed checks']);
});

test('a row whose state is not known keeps its forge link', async () => {
  serve({
    workflows: [row({ lastRun: null, lastRunStatus: 'unknown' })],
  });
  draw({ onchecks });
  await expect.poll(() => rows().length).toBe(1);

  expect(actions()).toContain('Open workflow');
});

const tipOf = (line: Element | null | undefined) =>
  flat(
    document.getElementById(line?.getAttribute('aria-describedby') ?? '') ??
      undefined,
  );
// The dated lines of a row, each without its tip.
const datedLines = (r: HTMLElement) =>
  [...r.querySelectorAll('.when-tip-host')].map((host) => {
    const copy = host.cloneNode(true) as HTMLElement;
    copy.querySelector('.when-tip')?.remove();
    return flat(copy);
  });

test('a row’s file is fixed-width meta text, and each time is one dated line', async () => {
  serve({
    workflows: [row({ ...missed, lastRunByHand: handRun('success') })],
  });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);

  const [only] = rows();
  expect(flat(only.querySelector('.mb-meta.mb-sha'))).toBe('nightly.yml');
  expect(only.querySelector('dl')).toBe(null);
  expect(datedLines(only)).toEqual([
    'run by hand 2 min ago: passed',
    'last run 9 h ago',
    'next run in 15h',
  ]);
  for (const line of only.querySelectorAll<HTMLElement>('.when-tip-host')) {
    expect(line.tabIndex).toBe(0);
    expect(tipOf(line)).toMatch(/\d\d:\d\d/);
  }
});

const untimedRun = (status: 'queued' | 'awaitingApproval' | 'success') => ({
  id: 5,
  status,
  url: 'https://example.test/run/5',
  commit: 'd98f3c2',
  startedAt: null,
  finishedAt: null,
});

test.each([
  ['queued', { lastRun: untimedRun('queued') }, 'run not started yet'],
  [
    'waiting for approval',
    { lastRun: untimedRun('awaitingApproval') },
    'run not started yet',
  ],
  [
    'of no known time',
    { lastRun: untimedRun('success') },
    'last run not known',
  ],
  ['never run', { lastRun: null, lastRunStatus: 'none' }, 'no run yet'],
  ['turned off', { state: 'disabledManually' }, 'no next run while off'],
  ['with no next run', { nextRunAt: null }, 'next run not known'],
  ['due', { nextRunAt: at(-0.1) }, 'next run due now'],
] as const)('a row %s says %s', async (_, over, words) => {
  serve({ workflows: [row(over)] });
  await draw();
  await expect.poll(() => rows().length).toBe(1);
  expect(flat(rows()[0].querySelector('.mb-who'))).toContain(words);
});

// GitHub gives a run that hasn't started its creation time as the start.
test.each(['queued', 'awaitingApproval'] as const)(
  'a %s run with a start time says it has not started',
  async (status) => {
    const lastRun = { ...untimedRun(status), startedAt: at(-0.05) };
    serve({ workflows: [row({ lastRun })] });
    await draw();
    await expect.poll(() => rows().length).toBe(1);
    const who = flat(rows()[0].querySelector('.mb-who'));
    expect(who).toContain('run not started yet');
    expect(who).not.toContain('last run');
  },
);

test('a failing streak is red', async () => {
  serve({ workflows: [failing] });
  await draw();
  await expect.poll(() => rows().length).toBe(1);
  const probe = document.body.appendChild(document.createElement('span'));
  probe.style.color = 'var(--critical)';
  const note = rows()[0].querySelector('.sched-note')!;
  expect(getComputedStyle(note).color).toBe(getComputedStyle(probe).color);
  probe.remove();
});

test('a run by hand with no time is a plain line', async () => {
  const lastRunByHand = { ...untimedRun('queued') };
  serve({ workflows: [row({ ...missed, lastRunByHand })] });
  await draw({ branchOf });
  await expect.poll(() => rows().length).toBe(1);
  const line = [...rows()[0].querySelectorAll('.mb-meta')].find(
    (p) => flat(p) === 'run by hand: queued',
  );
  expect(line).toBeDefined();
  expect(line?.querySelector('[tabindex]')).toBe(null);
});

test('a run waiting for approval has a short pill with the long name', async () => {
  serve({ workflows: [row({ lastRun: untimedRun('awaitingApproval') })] });
  await draw();
  await expect.poll(() => rows().length).toBe(1);
  const pill = rows()[0].querySelector('.ci-slot');
  expect(flat(pill?.querySelector('.ci-word'))).toBe('Approval');
  expect(flat(pill)).toContain('Waiting for approval');
});

test('the repository link says that it opens in a new tab', async () => {
  serve({
    workflows: [row({ url: 'https://host.test/acme/shop/actions' })],
  });
  await draw();
  await expect.poll(() => rows().length).toBe(1);
  expect(rows()[0].querySelector('a.mb-repo')?.getAttribute('aria-label')).toBe(
    'acme/shop (opens in a new tab)',
  );
});

test.each([
  ['nightly te', '.mb-subject', 'Nightly te'],
  ['ly.yml', '.mb-sha', 'ly.yml'],
  [' ACME/SH ', '.mb-repo', 'acme/sh'],
])('a search for %s marks it in %s', async (query, where, marked) => {
  await draw({ saved: { ...DEFAULT_SCHEDULE_FILTER, query } });
  await expect.poll(() => rows().length).toBe(1);
  expect([...rows()[0].querySelectorAll(`${where} mark`)].map(flat)).toEqual([
    marked,
  ]);
});

test('at 1280px the pill has the shared 144px slot', async () => {
  const grid = document.head.appendChild(document.createElement('style'));
  grid.textContent = '.mb-row { display: grid; gap: 6px 16px; }';
  await draw();
  await expect.poll(() => rows().length).toBe(3);
  const slot = rows()[0].querySelector('.ci-slot')!;
  expect(slot.getBoundingClientRect().width).toBe(144);
  const track = slot.querySelector('.ci-track')!;
  expect(track.getBoundingClientRect().width).toBe(100);
  grid.remove();
});
