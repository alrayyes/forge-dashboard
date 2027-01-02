import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../../.storybook/mock-feed';
import { checkFeed } from '../check-feed';
import type { Check } from '../data/pipeline-checks';
import { branchPill, branchPillModel } from '../main-branches';
import { dialogAxe } from './dialog-axe';
import PipelineDialog, { type PipelineTarget } from './PipelineDialog.svelte';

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
    expect(header().textContent).toContain('Live updating');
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

const note = () => header().querySelector('.live-note') as HTMLElement | null;

test('says Live updating while it follows the run', async () => {
  await open([check('a', running)], 'pull_request');

  expect(live()).toContain('Live updating');
});

test('draws the note as a read-only pill in the Live control shape', async () => {
  await open([check('a', running)], 'pull_request');

  const el = note() as HTMLElement;
  const style = getComputedStyle(el);
  expect(el.title).toBe('This list updates as the checks change');
  expect(el.querySelector('.live-status')?.textContent).toBe('Live');
  expect(el.querySelector('.live-updated')?.textContent).toBe('updating');
  expect(style.borderTopWidth).toBe('1px');
  expect(style.borderTopLeftRadius).toBe('999px');
  expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
  expect(style.cursor).not.toBe('pointer');
  expect(el.tabIndex).toBe(-1);
  expect(el.closest('button, a')).toBeNull();
  expect(
    getComputedStyle(el.querySelector('.live-status') as Element).fontWeight,
  ).toBe('600');
});

test('the note does not overflow at 320px', async () => {
  await page.viewport(320, 640);
  await open([check('a', running)], 'pull_request');

  const box = dialog().querySelector('.pipeline-dialog-header') as HTMLElement;
  expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
});

test('does not say Live updating while updates are paused', async () => {
  await open([check('a', running)], 'pull_request', { paused: () => true });
  void checkFeed.refresh(target('pull_request').subject);
  await expect
    .poll(() => dialog().querySelector('.pipeline-paused-note')?.textContent)
    .toContain('paused');

  expect(note()).toBeNull();
});

test('does not say Live updating once a refresh failed', async () => {
  let asked = 0;
  await open([], 'pull_request', {}, () =>
    asked++ === 0 ? { checks: [check('a', running)] } : { error: 'no answer' },
  );
  expect(live()).toContain('Live updating');
  void checkFeed.refresh(target('pull_request').subject);
  await expect
    .poll(() => dialog().querySelector('.pipeline-paused-note')?.textContent)
    .toContain("Couldn't refresh");

  expect(note()).toBeNull();
});

test('passes axe at 390px with the pill', async () => {
  await page.viewport(390, 780);
  await open([check('a', running)], 'pull_request');

  expect(await axeFor.clean()).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

for (const width of [1280, 768, 390]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`passes axe with the Live note at ${width}px, ${scheme}`, async () => {
      document.documentElement.setAttribute('data-theme', scheme);
      try {
        await page.viewport(width, 780);
        await open([check('a', running)], 'pull_request');
        expect(note()).not.toBeNull();

        expect(await axeFor.clean()).toEqual([]);
        expect(await axeFor.contrastClean()).toEqual([]);
      } finally {
        document.documentElement.removeAttribute('data-theme');
      }
    });
  }
}

test('a settled pill reserves no count room before the Live note', async () => {
  await page.viewport(390, 780);
  await open([check('a')], 'pull_request');

  const note = header().querySelector(
    '.pipeline-dialog-live > .live-note',
  ) as HTMLElement;
  const track = header().querySelector(
    '.pipeline-dialog-live .ci-track',
  ) as HTMLElement;
  const gap =
    note.getBoundingClientRect().left - track.getBoundingClientRect().right;

  // The pill's own 8px gap to the note, not the 40px count slot as well.
  expect(gap).toBeLessThanOrEqual(12);
});
