// One start by hand, seen from the Needs you line and the Scheduled runs tab.
// It mounts two features, so it sits beside the route.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import {
  missedScheduledRuns,
  NeedsYou,
} from '#lib/features/needs-you/index.js';
import {
  DEFAULT_SCHEDULE_FILTER,
  ScheduledRuns,
} from '#lib/features/scheduled-runs/index.js';
import type { MainBranch } from '#lib/main-branches.js';
import { resetScheduledHandRuns } from '#lib/scheduled-hand-run.svelte.js';

const mounted: ReturnType<typeof mount>[] = [];

function draw(missed: ReturnType<typeof missedScheduledRuns>) {
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, {
      target: el,
      props: {
        alerts: [],
        reports: [],
        runners: [],
        deployments: [],
        scheduled: [],
        access: [],
        missed,
        ago: () => '2h ago',
        onhide: async () => true,
        onrestore: async () => true,
      },
    }),
  );
  flushSync();
}

const runButton = () => page.getByRole('button', { name: /^Run workflow/ });

afterEach(async () => {
  vi.restoreAllMocks();
  resetScheduledHandRuns();
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  await page.viewport(1280, 800);
});

// Not a passing one: the server lists no missed line once a run by hand passed.
const earlier = {
  id: 9,
  status: 'failure' as const,
  url: 'https://forge.example/octo-demo/web/actions/runs/9',
  commit: 'd98f3c2',
  startedAt: new Date(Date.now() - 3600_000).toISOString(),
  finishedAt: new Date(Date.now() - 3600_000).toISOString(),
};
const schedule = {
  forge: 'forgejo' as const,
  fullName: 'octo-demo/web',
  workflow: 'backups.yml',
  name: 'Check the backups',
};
const overdue = new Date(Date.now() - 3 * 3600_000).toISOString();

const lineOf = (lastRunByHand: typeof earlier) =>
  missedScheduledRuns([
    {
      forge: schedule.forge,
      fullName: schedule.fullName,
      branch: 'main',
      missedSchedules: [
        {
          workflow: schedule.workflow,
          name: schedule.name,
          url: 'https://forge.example/octo-demo/web/actions',
          state: 'unknown',
          lastRunAt: null,
          lastRunUrl: null,
          firstDueAt: overdue,
          dueCount: 1,
          hideId: 'missed-backups',
          runByHand: { available: true },
          lastRunByHand,
        },
      ],
    } as unknown as MainBranch,
  ]);

function answerBothPages() {
  const workflows = {
    canRun: true,
    workflows: [
      { file: schedule.workflow, name: schedule.name, url: '', inputs: [] },
    ],
  };
  const row = {
    ...schedule,
    url: 'https://forge.example/octo-demo/web/actions',
    schedules: [{ cron: '0 3 * * *' }],
    state: 'unknown',
    dispatchable: true,
    since: overdue,
    nextRunAt: null,
    lastRunStatus: 'none',
    lastRunReadAt: overdue,
    lastRun: null,
    failingSince: null,
    missed: { lastRunAt: null, firstDueAt: overdue, dueCount: 1 },
    rerun: null,
    runByHand: { available: true },
    lastRunByHand: earlier,
  };
  vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
    if (init?.method === 'POST') return new Response(null, { status: 204 });
    return Response.json(
      String(input).includes('scheduled-workflows')
        ? { workflows: [row], unread: [] }
        : workflows,
    );
  });
}

const drawLine = (lastRunByHand = earlier) => draw(lineOf(lastRunByHand));

function drawTab() {
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(ScheduledRuns, {
      target: el,
      props: {
        saved: DEFAULT_SCHEDULE_FILTER,
        onfilter: () => {},
        forges: [],
        branchOf: () => 'main',
      },
    }),
  );
}

async function leave() {
  for (const app of mounted.splice(0)) await unmount(app);
  document.body.replaceChildren();
}

async function start() {
  await runButton().click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Run workflow' })
    .click();
  await expect.element(startedButton()).toBeInTheDocument();
}

const startedButton = () => page.getByRole('button', { name: /^Run started/ });

for (const [from, to, first, second] of [
  ['its line', 'the tab', drawLine, drawTab],
  ['the tab', 'its line', drawTab, drawLine],
] as const) {
  test(`a run started from ${from} shows as started on ${to}`, async () => {
    answerBothPages();
    first();
    await start();
    await leave();

    second();

    await expect.element(startedButton()).toBeInTheDocument();
    expect(runButton().query()).toBeNull();
  });
}

test('the line offers the run again once it shows the one started', async () => {
  answerBothPages();
  drawTab();
  await start();
  await leave();

  drawLine({ ...earlier, id: 10 });

  await expect.element(runButton()).toBeInTheDocument();
});
