import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { factsOf } from '../../../../tests/check-facts';
import { mockFeed } from '../../../.storybook/mock-feed';
import type { Check } from '../data/pipeline-checks';
import { dialogAxe } from './dialog-axe';
import PipelineDialog from './PipelineDialog.svelte';

// Opening the pipeline panel at one job: the row is scrolled to and focused
// once the list arrives, so a keyboard or screen reader user lands on it. Many
// failed jobs so the row starts below the fold of the panel's own scroll.

let restore: () => void = () => {};
const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialog);
const run = 'https://alpha.example/example/app/actions/runs/9';
const subject = {
  kind: 'main_branch' as const,
  forge: 'alpha',
  fullName: 'example/app',
};

const ROWS: Check[] = [
  ...Array.from({ length: 14 }, (_, i) => ({
    name: `shard ${i + 1}`,
    ...factsOf('failure'),
    url: run,
    jobId: i + 1,
  })),
  { name: 'e2e-playwright', ...factsOf('failure'), url: run, jobId: 99 },
];

async function open(
  job?: string,
  width = 390,
  rows: Check[] = ROWS,
  extra: Parameters<typeof mockFeed>[1] = [],
) {
  restore = mockFeed(() => ({ checks: rows }), extra);
  await page.viewport(width, 700);
  const screen = await render(PipelineDialog);
  screen.component.open({
    subtitle: 'example/app · main',
    subject,
    repo: { forge: 'alpha', fullName: 'example/app' },
    forgeName: 'Alpha',
    emptyText: 'No checks.',
    errorText: "Couldn't load the checks",
    job,
  });
  await expect
    .poll(() => dialog().querySelectorAll('.pipeline-check').length)
    .toBe(rows.length);
}

afterEach(() => {
  axeFor.reset();
  document.querySelector('dialog')?.close();
  restore();
});

test('opened at a job, focus lands on that job and it is in view', async () => {
  await open('e2e-playwright');

  const row = [
    ...dialog().querySelectorAll<HTMLElement>('.pipeline-check'),
  ].find(
    (li) =>
      li.querySelector('.pipeline-check-name')?.textContent ===
      'e2e-playwright',
  ) as HTMLElement;
  await expect.poll(() => document.activeElement).toBe(row);
  const body = dialog().querySelector('.pipeline-dialog-body') as HTMLElement;
  // Polled: the panel's layout can still settle a pixel or two after the row
  // takes focus, and what counts is where the row ends up.
  await expect
    .poll(() => {
      const box = row.getBoundingClientRect();
      const view = body.getBoundingClientRect();
      return box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
    })
    .toBe(true);
  expect(await axeFor.clean()).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

test('a log excerpt landing above the job leaves it in view', async () => {
  // Only the shards above the job have a log to read, so they grow and the job
  // is pushed down.
  const rows = ROWS.map((row) => ({
    ...row,
    ...(row.jobId === 99 ? {} : { excerptUrl: `/api/v1/excerpt/${row.jobId}` }),
  }));
  await open('e2e-playwright', 390, rows, [
    {
      match: /\/api\/v1\/excerpt\//,
      body: {
        text: Array.from({ length: 8 }, (_, i) => `log line ${i}`).join('\n'),
      },
      delayMs: 300,
    },
  ]);
  const row = [
    ...dialog().querySelectorAll<HTMLElement>('.pipeline-check'),
  ].find(
    (li) =>
      li.querySelector('.pipeline-check-name')?.textContent ===
      'e2e-playwright',
  ) as HTMLElement;
  await expect.poll(() => document.activeElement).toBe(row);
  await expect.poll(() => dialog().textContent).toContain('log line 7');
  const body = dialog().querySelector('.pipeline-dialog-body') as HTMLElement;
  await expect
    .poll(() => {
      const box = row.getBoundingClientRect();
      const view = body.getBoundingClientRect();
      return box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
    })
    .toBe(true);
});

test('opened with no job, or one the list lacks, focus stays where the panel put it', async () => {
  await open('gone-job');

  await expect.poll(() => dialog().contains(document.activeElement)).toBe(true);
  expect(document.activeElement?.classList.contains('pipeline-check')).toBe(
    false,
  );
});
