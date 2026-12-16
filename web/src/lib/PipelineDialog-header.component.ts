import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../.storybook/mock-feed';
import { checkFeed } from './check-feed';
import { dialogAxe } from './dialog-axe';
import PipelineDialog, { type PipelineTarget } from './PipelineDialog.svelte';
import type { Check } from './pipeline-checks';

// The dialog's header: the run's own pill, drawn as the row draws it but not
// a control, and the words that say the list follows the run.

const target = (kind: 'pull_request' | 'main_branch'): PipelineTarget => ({
  subtitle: 'example/app#42',
  subject:
    kind === 'pull_request'
      ? { kind, forge: 'alpha', fullName: 'example/app', number: 42 }
      : { kind, forge: 'alpha', fullName: 'example/app' },
  repo: { forge: 'alpha', fullName: 'example/app' },
  emptyText: 'No checks.',
  errorText: "Couldn't load the checks",
  forgeName: 'Alpha',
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

async function open(checks: Check[], kind: 'pull_request' | 'main_branch') {
  answer = checks;
  restore = mockFeed(() => ({ checks: answer }));
  const screen = await render(PipelineDialog);
  screen.component.open(target(kind));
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

test('passes axe at 390px with the pill', async () => {
  await page.viewport(390, 780);
  await open([check('a', running)], 'pull_request');

  expect(await axeFor.clean()).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});
