// A schedule line on Needs you draws the Scheduled runs row's facts and actions
// (#9440). It mounts two features and the page's own loader, so it sits beside
// the route.
import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { Schema } from '#lib/data/api.js';
import {
  type FailedScheduledRun,
  type InactiveSchedule,
  type MissedRun,
  NeedsYou,
} from '#lib/features/needs-you/index.js';
import { resetScheduledHandRuns } from '#lib/scheduled-hand-run.svelte.js';
import { resetScheduledReruns } from '#lib/scheduled-rerun.svelte.js';
import { createScheduleLines } from './needs-you/schedule-lines.svelte.js';
import '../../style.css';

type Row = Schema<'ScheduledWorkflow'>;

const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
const REPO = 'octo-demo/web';
const URL = `https://forge.example/${REPO}`;
const runUrl = `${URL}/actions/runs/9`;
const workflowUrl = `${URL}/actions/workflows/nightly.yml`;

const lastRun = {
  id: 9,
  status: 'failure' as const,
  url: runUrl,
  commit: 'd98f3c2',
  startedAt: at(-13),
  finishedAt: at(-13),
};

const row = (over: Partial<Row> = {}): Row =>
  ({
    forge: 'github',
    fullName: REPO,
    workflow: 'nightly.yml',
    name: 'Nightly build',
    url: workflowUrl,
    schedules: [{ cron: '0 3 * * *' }],
    state: 'active',
    dispatchable: true,
    since: at(-500),
    nextRunAt: at(11),
    lastRunStatus: 'run',
    lastRunReadAt: at(-1),
    lastRun,
    failingSince: at(-50),
    missed: null,
    rerun: { runId: 9, available: true },
    runByHand: { available: true },
    lastRunByHand: null,
    ...over,
  }) as Row;

const failure: FailedScheduledRun = {
  forge: 'github',
  fullName: REPO,
  workflow: 'nightly.yml',
  name: 'Nightly build',
  url: runUrl,
  commit: 'd98f3c2',
  at: at(-13),
  rerun: { runId: 9, available: true },
  lastRunByHand: null,
  hideId: 'failed-nightly',
} as FailedScheduledRun;

const miss: MissedRun = {
  forge: 'github',
  fullName: REPO,
  branch: 'main',
  workflow: 'nightly.yml',
  name: 'Nightly build',
  url: workflowUrl,
  state: 'active',
  lastRunAt: at(-60),
  lastRunUrl: runUrl,
  firstDueAt: at(-26),
  dueCount: 2,
  runByHand: { available: true },
  lastRunByHand: null,
  hideId: 'missed-nightly',
} as MissedRun;

const off: InactiveSchedule = {
  forge: 'github',
  fullName: REPO,
  workflow: 'nightly.yml',
  name: 'Nightly build',
  url: workflowUrl,
  hideId: 'off-nightly',
} as InactiveSchedule;

const missedRow = (over: Partial<Row> = {}) =>
  row({
    missed: { lastRunAt: at(-60), firstDueAt: at(-26), dueCount: 2 },
    lastRun: { ...lastRun, status: 'success' },
    failingSince: null,
    rerun: null,
    ...over,
  });

const offRow = () =>
  row({
    state: 'disabledInactivity',
    nextRunAt: null,
    lastRun: { ...lastRun, status: 'success' },
    failingSince: null,
    rerun: null,
    runByHand: null,
  });

const mounted: ReturnType<typeof mount>[] = [];
const opened = vi.fn();
let reads = 0;

type Lines = {
  scheduled?: FailedScheduledRun[];
  missed?: MissedRun[];
  inactive?: InactiveSchedule[];
};

// The answer to the scheduled workflows read: rows, or how it went wrong.
function draw(lines: Lines, answer: Row[] | 'failed' | 'pending') {
  vi.spyOn(window, 'fetch').mockImplementation((input) => {
    if (String(input).includes('scheduled-workflows')) {
      reads++;
      if (answer === 'pending') return new Promise<Response>(() => {});
      if (answer === 'failed')
        return Promise.resolve(new Response(null, { status: 500 }));
      return Promise.resolve(Response.json({ workflows: answer, unread: [] }));
    }
    return Promise.resolve(
      Response.json({
        canRun: true,
        workflows: [
          {
            file: 'nightly.yml',
            name: 'Nightly build',
            url: workflowUrl,
            inputs: [],
          },
        ],
      }),
    );
  });
  const schedules = createScheduleLines({ onchecks: opened });
  const { scheduled = [], missed = [], inactive = [] } = lines;
  schedules.want([...scheduled, ...missed, ...inactive]);
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, {
      target: el,
      props: {
        alerts: [],
        scheduled,
        missed,
        inactive,
        schedules,
        ago: () => '2h ago',
        onhide: async () => true,
        onrestore: async () => true,
      },
    }),
  );
  flushSync();
}

const line = () => document.querySelector('li') as HTMLElement;
const words = () => line().textContent?.replace(/\s+/g, ' ') ?? '';
const link = (name: RegExp) => page.getByRole('link', { name });
const button = (name: RegExp) => page.getByRole('button', { name });
const solid = () =>
  [...line().querySelectorAll<HTMLElement>('.needs-you-actions button')]
    .filter((b) => b.matches('.needs-you-rerun:not(.queued)'))
    .map((b) => b.textContent?.trim().replace(/\s+/g, ' '));
const times = (part: string) => words().split(part).length - 1;

async function withFacts() {
  await expect.poll(() => line().querySelector('.mb-who')).not.toBeNull();
}

beforeEach(() => {
  reads = 0;
  opened.mockReset();
});

afterEach(async () => {
  vi.restoreAllMocks();
  resetScheduledHandRuns();
  resetScheduledReruns();
  for (const part of mounted.splice(0)) await unmount(part);
  document.body.replaceChildren();
  await page.viewport(1280, 800);
});

test('a failed schedule line draws the row’s facts, pill and actions', async () => {
  draw({ scheduled: [failure] }, [row()]);
  await withFacts();

  expect(words()).toContain('Every day at 03:00 UTC');
  expect(words()).toContain('nightly.yml');
  expect(words()).toContain('Failing for 2 days');
  expect(words()).toContain('last run');
  expect(words()).toContain('next run');
  await expect.element(link(new RegExp(`^${REPO}`))).toBeVisible();
  await expect.element(button(/^Copy error details/)).toBeVisible();
  await expect.element(button(/^Run workflow/)).toBeVisible();
  expect(solid()).toEqual(['Rerun failed checks']);
  expect(link(/^Open run/).query()).toBeNull();

  await line().querySelector<HTMLElement>('.ci-slot button')?.click();
  expect(opened).toHaveBeenCalledWith(
    expect.objectContaining({ runUrl, runRef: '', runWorkflow: 'nightly.yml' }),
  );
});

test('a missed line says the miss once, and its pill is the way to the run', async () => {
  draw({ missed: [miss] }, [
    missedRow({
      lastRunByHand: { ...lastRun, id: 11, status: 'success' },
    }),
  ]);
  await withFacts();

  expect(words()).toContain('Every day at 03:00 UTC');
  expect(words()).toContain('run by hand');
  expect(words()).toContain('next run');
  expect(times('were due')).toBe(1);
  expect(times('last run') + times('No run since')).toBe(0);
  expect(times('The last scheduled run')).toBe(1);
  expect(solid()).toEqual(['Run workflow Nightly build in ' + REPO]);
  await expect.element(link(/^Open workflow/)).toBeVisible();
  expect(link(/^Last run/).query()).toBeNull();
  expect(line().querySelector('.ci-slot')?.textContent).toContain('Missed');
});

test('a switched-off line draws the row and keeps Open workflow', async () => {
  draw({ inactive: [off] }, [offRow()]);
  await withFacts();

  expect(words()).toContain('no next run while off');
  expect(words()).toContain('last run');
  expect(times('No activity for 60 days')).toBe(1);
  expect(times('had no activity')).toBe(0);
  expect(line().querySelector('.ci-slot')?.textContent).toContain('Turned off');
  await expect.element(link(/^Open workflow/)).toBeVisible();
  expect(button(/^Run workflow/).query()).toBeNull();
});

for (const [when, answer] of [
  ['are still loading', 'pending'],
  ['couldn’t be read', 'failed'],
] as const) {
  test(`a line shows as before while the workflows ${when}`, async () => {
    draw({ scheduled: [failure] }, answer);
    await expect.poll(() => reads).toBe(1);

    await expect.element(link(/^Open run/)).toBeVisible();
    await expect.element(button(/^Rerun failed checks/)).toBeVisible();
    expect(line().querySelector('.mb-who')).toBeNull();
  });
}

test('a line whose workflow is not listed keeps its own shape', async () => {
  draw({ scheduled: [failure] }, [row({ workflow: 'other.yml' })]);
  await expect.poll(() => reads).toBe(1);

  await expect.element(link(/^Open run/)).toBeVisible();
  expect(line().querySelector('.mb-who')).toBeNull();
});

test('the run’s link stays where the pill can’t open the run', async () => {
  draw({ scheduled: [failure] }, [
    row({ lastRun: null, lastRunStatus: 'unknown', rerun: null }),
  ]);
  await withFacts();

  await expect.element(link(/^Open run/)).toBeVisible();
});

test('nothing is read where no line is about a schedule', async () => {
  draw({}, []);

  expect(reads).toBe(0);
});

test('a failed line starts the workflow by hand', async () => {
  draw({ scheduled: [failure] }, [row()]);
  await withFacts();

  await button(/^Run workflow/).click();

  await expect.element(page.getByRole('dialog')).toBeVisible();
});

for (const width of [390, 768, 1280]) {
  test(`schedule lines fit and pass axe at ${width}px`, async () => {
    await page.viewport(width, 900);
    draw({ scheduled: [failure] }, [row()]);
    await withFacts();

    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect((await axe.run(document.body)).violations).toEqual([]);
  });
}
