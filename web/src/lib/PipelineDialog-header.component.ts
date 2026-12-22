import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../.storybook/mock-feed';
import { checkFeed } from './check-feed';
import { dialogAxe } from './dialog-axe';
import { branchPill, branchPillModel } from './main-branches';
import PipelineDialog, { type PipelineTarget } from './PipelineDialog.svelte';
import type { Check } from './pipeline-checks';

// The dialog's header: the run's own pill, drawn as the row draws it but not
// a control, and the words that say the list follows the run.

// The board's own pill for the jobs the dialog lists, as its row draws it.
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

const target = (
  kind: 'pull_request' | 'main_branch',
  over: Partial<PipelineTarget> = {},
): PipelineTarget => ({
  pill: rowPill,
  subtitle: 'example/app#42',
  subject:
    kind === 'pull_request'
      ? { kind, forge: 'alpha', fullName: 'example/app', number: 42 }
      : { kind, forge: 'alpha', fullName: 'example/app' },
  repo: { forge: 'alpha', fullName: 'example/app' },
  emptyText: 'No checks.',
  errorText: "Couldn't load the checks",
  forgeName: 'Alpha',
  ...over,
});

const check = (name: string, over: Partial<Check> = {}): Check => ({
  name,
  status: 'completed',
  conclusion: 'success',
  url: `https://alpha.example/checks/${name}`,
  ...over,
});
const running = { status: 'in_progress', conclusion: '' };

let restore: () => void = () => {};
let answer: Check[] = [];

const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialog);
const header = () =>
  dialog().querySelector('.pipeline-dialog-header') as HTMLElement;
const pill = () => header().querySelector('.ci-pill') as HTMLElement | null;

afterEach(() => {
  axeFor.reset();
  restore();
  dialog()?.close();
  sessionStorage.clear();
});

async function open(
  checks: Check[],
  kind: 'pull_request' | 'main_branch',
  over: Partial<PipelineTarget> = {},
  feed: () => object = () => ({ checks: answer }),
) {
  answer = checks;
  restore = mockFeed(feed as never);
  const screen = await render(PipelineDialog);
  screen.component.open(target(kind, over));
  await expect.poll(pill).not.toBeNull();

  return screen;
}

for (const kind of ['pull_request', 'main_branch'] as const) {
  test(`the ${kind} header shows the run's pill with done over total`, async () => {
    await open(
      [check('a'), check('b'), check('c', running), check('d', running)],
      kind,
    );

    expect(pill()?.textContent).toContain('Running');
    expect(pill()?.textContent).toContain('2/4');
    expect(pill()?.closest('button, a')).toBeNull();
    expect(header().textContent).toContain('Updates live');
  });
}

test('the pill follows the checks as they change', async () => {
  await open([check('a'), check('b', running)], 'pull_request');
  expect(pill()?.textContent).toContain('1/2');

  answer = [check('a'), check('b')];
  await checkFeed.refresh(target('pull_request').subject);

  await expect.poll(() => pill()?.textContent).toContain('Passed');
});

test('a failed run says Failed in the header', async () => {
  await open([check('a', { conclusion: 'failure' })], 'main_branch');

  expect(pill()?.textContent).toContain('Failed');
});

test('a run that no runner can take says so under the pill', async () => {
  await open([check('a', running)], 'main_branch', {
    notice: () => 'No runner is online to take this run.',
  });

  expect(header().textContent).toContain(
    'No runner is online to take this run.',
  );
});

test('a run with a runner to take it says nothing of runners', async () => {
  await open([check('a', running)], 'main_branch', {
    notice: () => undefined,
  });

  expect(header().textContent).not.toContain('No runner');
});

const live = () =>
  header().querySelector('.pipeline-dialog-live')?.textContent ?? '';

test('says Updates live while it follows the run', async () => {
  await open([check('a', running)], 'pull_request');

  expect(live()).toContain('Updates live');
});

test('does not say Updates live while updates are paused', async () => {
  await open([check('a', running)], 'pull_request', { paused: () => true });
  void checkFeed.refresh(target('pull_request').subject);
  await expect
    .poll(() => dialog().querySelector('.pipeline-paused-note')?.textContent)
    .toContain('paused');

  expect(live()).not.toContain('Updates live');
});

test('does not say Updates live once a refresh failed', async () => {
  let asked = 0;
  await open([], 'pull_request', {}, () =>
    asked++ === 0 ? { checks: [check('a', running)] } : { error: 'no answer' },
  );
  expect(live()).toContain('Updates live');
  void checkFeed.refresh(target('pull_request').subject);
  await expect
    .poll(() => dialog().querySelector('.pipeline-paused-note')?.textContent)
    .toContain("Couldn't refresh");

  expect(live()).not.toContain('Updates live');
});

test('passes axe at 390px with the pill', async () => {
  await page.viewport(390, 780);
  await open([check('a', running)], 'pull_request');

  expect(await axeFor.clean()).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

test('a settled pill reserves no count room before Updates live', async () => {
  await page.viewport(390, 780);
  await open([check('a')], 'pull_request');

  const note = header().querySelector(
    '.pipeline-dialog-live > span:not(.ci-pill)',
  ) as HTMLElement;
  const track = header().querySelector(
    '.pipeline-dialog-live .ci-track',
  ) as HTMLElement;
  const gap =
    note.getBoundingClientRect().left - track.getBoundingClientRect().right;

  // The pill's own 8px gap to the note, not the 40px count slot as well.
  expect(gap).toBeLessThanOrEqual(12);
});
