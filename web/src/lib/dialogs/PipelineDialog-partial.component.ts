import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../../.storybook/mock-feed';
import type { Check } from '../data/pipeline-checks';
import { branchPill, branchPillModel } from '../main-branches';
import { dialogAxe } from './dialog-axe';
import PipelineDialog, { type PipelineTarget } from './PipelineDialog.svelte';

// A cold main-branch open lists the checks the server already holds from
// deliveries, marked still loading (#7891). The complete list replaces them in
// place. The marker is a status line in the header, not a new surface.

const rowPill = (checks: Check[]) =>
  branchPillModel(
    branchPill(
      {
        status: 'none',
        checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
        failingJobs: [],
        runs: [],
      } as never,
      checks,
    ),
    false,
  );

const subject = {
  kind: 'main_branch',
  forge: 'alpha',
  fullName: 'example/app',
} as const;

const target: PipelineTarget = {
  pill: rowPill,
  subtitle: 'example/app',
  subject,
  repo: { forge: 'alpha', fullName: 'example/app' },
  emptyText: 'No checks.',
  errorText: "Couldn't load the checks",
  forgeName: 'Alpha',
};

const check = (name: string, over: Partial<Check> = {}): Check => ({
  name,
  status: 'completed',
  conclusion: 'success',
  url: `https://alpha.example/checks/${name}`,
  ...over,
});

let restore: () => void = () => {};
const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialog);
const live = () =>
  dialog().querySelector('.pipeline-dialog-live')?.textContent ?? '';
const announced = () =>
  dialog().querySelector('.pipeline-live-status')?.textContent ?? '';
const rows = () => dialog().querySelectorAll('.pipeline-dialog-body li');

afterEach(() => {
  axeFor.reset();
  restore();
  dialog()?.close();
  sessionStorage.clear();
});

const failing = () =>
  check('test', {
    conclusion: 'failure',
    jobId: 21,
    excerptUrl: '/api/v1/excerpt/21',
  });

// The excerpt reads the page made, so a test can say none was made yet.
let excerptReads = 0;

async function openPartial() {
  excerptReads = 0;
  const feed = mockFeed(
    () => ({ checks: [failing(), check('lint')], partial: true }),
    [
      {
        match: /\/api\/v1\/excerpt\//,
        body: { text: 'log line' },
        onCall: () => {
          excerptReads += 1;
        },
      },
    ],
  );
  restore = feed;
  const screen = await render(PipelineDialog);
  screen.component.open(target);
  await expect.poll(live).toContain('Still loading the full list');

  return feed;
}

test('a partial list says it is still loading, in place of Live updating', async () => {
  await openPartial();

  expect(live()).not.toContain('Live updating');
  expect(rows().length).toBeGreaterThan(0);
});

test('a pull request opens on a partial list the same way, and the whole list replaces it', async () => {
  const pr = { ...subject, kind: 'pull_request', number: 42 } as const;
  const feed = mockFeed(() => ({
    checks: [failing(), check('lint')],
    partial: true,
  }));
  restore = feed;
  const screen = await render(PipelineDialog);
  screen.component.open({ ...target, subject: pr, subtitle: 'example/app#42' });
  await expect.poll(live).toContain('Still loading the full list');
  expect(rows().length).toBeGreaterThan(0);

  feed.send(pr, { checks: [failing(), check('lint')] });

  await expect.poll(live).toContain('Live updating');
  expect(live()).not.toContain('Still loading');
});

for (const width of [390, 768, 1280]) {
  test(`a partial pull request list passes axe at ${width}px`, async () => {
    await page.viewport(width, 780);
    const feed = mockFeed(() => ({
      checks: [failing(), check('lint')],
      partial: true,
    }));
    restore = feed;
    const screen = await render(PipelineDialog);
    screen.component.open({
      ...target,
      subject: { ...subject, kind: 'pull_request', number: 42 },
      subtitle: 'example/app#42',
    });
    await expect.poll(live).toContain('Still loading the full list');

    expect(await axeFor.clean()).toEqual([]);
    expect(await axeFor.contrastClean()).toEqual([]);
  });
}

test('the announcer says the list is a start, and again when it is whole', async () => {
  const feed = await openPartial();
  await expect.poll(announced).toContain('Still loading the full list');

  feed.send(subject, {
    checks: [check('test', { conclusion: 'failure' }), check('lint')],
  });

  await expect.poll(live).toContain('Live updating');
  expect(live()).not.toContain('Still loading');
  await expect.poll(announced).toContain('Full list loaded');
});

test('no excerpt is asked for while the list is partial, and one is once it is whole', async () => {
  const feed = await openPartial();
  // The reads start from the list's arrival, so a beat is time enough for a
  // wrongly asked one to land.
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(excerptReads).toBe(0);

  feed.send(subject, { checks: [failing(), check('lint')] });

  await expect.poll(() => excerptReads).toBe(1);
});

test('the complete list takes the marker away without moving the header', async () => {
  await page.viewport(390, 780);
  const feed = await openPartial();
  const height = () =>
    dialog().querySelector('.pipeline-dialog-header')!.getBoundingClientRect()
      .height;
  const before = height();

  feed.send(subject, {
    checks: [check('test', { conclusion: 'failure' }), check('lint')],
  });
  await expect.poll(live).toContain('Live updating');

  expect(height()).toBe(before);
});

for (const width of [390, 768, 1280]) {
  test(`a partial list passes axe at ${width}px`, async () => {
    await page.viewport(width, 780);
    await openPartial();

    expect(await axeFor.clean()).toEqual([]);
    expect(await axeFor.contrastClean()).toEqual([]);
  });
}
