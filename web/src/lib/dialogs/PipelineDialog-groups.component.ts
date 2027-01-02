import { afterEach, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../../.storybook/mock-feed';
import { checkFeed } from '../check-feed';
import type { Check } from '../data/pipeline-checks';
import { dialogAxe } from './dialog-axe';
import PipelineDialog, { type PipelineTarget } from './PipelineDialog.svelte';

// How the dialog sorts a run's checks: by status, with skipped ones hidden and
// passed ones folded while the run still needs a look.

const target: PipelineTarget = {
  subtitle: 'example/app#42',
  subject: {
    kind: 'pull_request',
    forge: 'alpha',
    fullName: 'example/app',
    number: 42,
  },
  repo: { forge: 'alpha', fullName: 'example/app' },
  emptyText: 'This pull request has no checks.',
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
const running = { status: 'in_progress', conclusion: '' };

const MIXED = [
  check('skip', { conclusion: 'skipped' }),
  check('ok'),
  check('off', { conclusion: 'cancelled' }),
  check('wait', { status: 'queued', conclusion: '' }),
  check('run', running),
  check('advisory', { conclusion: 'failure' }),
  check('gate', { conclusion: 'failure', required: true }),
];

let restore: () => void = () => {};
let answer: Check[] = [];

const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialog);

afterEach(() => {
  axeFor.reset();
  restore();
  dialog()?.close();
  sessionStorage.clear();
});

async function open(checks: Check[]) {
  answer = checks;
  restore = mockFeed(() => ({ checks: answer }));
  const screen = await render(PipelineDialog);
  screen.component.open(target);
  await expect.poll(() => headings().length).toBeGreaterThan(0);

  return screen;
}

const headings = () =>
  [...(dialog()?.querySelectorAll('.pipeline-group-title') ?? [])].map((h) =>
    h.textContent?.replace(/[▸▾]/g, '').replace(/\s+/g, ' ').trim(),
  );
const rows = () =>
  [...dialog().querySelectorAll('.pipeline-check-name')].map((n) =>
    n.textContent?.trim(),
  );
const skipSwitch = (n = 1) =>
  page.getByRole('switch', { name: `Show skipped (${n})` });
const passed = (n: number) =>
  page.getByRole('button', { name: `Passed (${n})` });

test('groups the checks by status, required ones first and tagged', async () => {
  await open(MIXED);

  expect(headings()).toEqual([
    'Needs attention (2)',
    'Running (1)',
    'Queued (1)',
    'Passed (1)',
    'Cancelled (1)',
  ]);
  expect(rows()).toEqual(['gate', 'advisory', 'run', 'wait', 'off']);
  const gate = dialog().querySelector('.pipeline-check') as HTMLElement;
  expect(gate.textContent).toContain('Required');
  expect(gate.textContent).toContain('Blocking');
  expect(dialog().querySelectorAll('.pipeline-check-required').length).toBe(1);
});

test('hides skipped checks until the switch is on, and remembers it', async () => {
  const screen = await open(MIXED);
  await expect.element(skipSwitch()).toHaveAttribute('aria-checked', 'false');
  expect(rows()).not.toContain('skip');

  await skipSwitch().click();
  await expect.element(skipSwitch()).toHaveAttribute('aria-checked', 'true');
  expect(headings().at(-1)).toBe('Skipped (1)');
  expect(rows().at(-1)).toBe('skip');

  // The close event lands a task later, as it does for a person.
  const closed = new Promise((done) =>
    dialog().addEventListener('close', done, { once: true }),
  );
  dialog().close();
  await closed;
  screen.component.open(target);
  await expect.element(skipSwitch()).toHaveAttribute('aria-checked', 'true');
  await expect.poll(rows).toContain('skip');
});

test('offers no switch when nothing was skipped', async () => {
  await open([check('ok')]);

  expect(dialog().querySelector('[role="switch"]')).toBeNull();
});

test('folds Passed while the run needs a look, and opens it on request', async () => {
  await open([check('ok'), check('run', running)]);
  await expect.element(passed(1)).toHaveAttribute('aria-expanded', 'false');
  expect(rows()).toEqual(['run']);

  await passed(1).click();
  await expect.element(passed(1)).toHaveAttribute('aria-expanded', 'true');
  expect(rows()).toEqual(['run', 'ok']);
});

test('opens Passed once the run is done', async () => {
  await open([check('ok'), check('off', { conclusion: 'cancelled' })]);

  await expect.element(passed(1)).toHaveAttribute('aria-expanded', 'true');
  expect(rows()).toEqual(['ok', 'off']);
});

test('names the workflow on rows that share a name', async () => {
  await open([
    check('build', { runName: 'ci', runId: 1 }),
    check('build', { runName: 'release', runId: 2, url: 'https://x.example' }),
    check('lint', { runName: 'ci', runId: 1 }),
  ]);

  expect(
    [...dialog().querySelectorAll('.pipeline-check-workflow')].map((n) =>
      n.textContent?.trim(),
    ),
  ).toEqual(['ci', 'release']);
});

test('a check that changes group keeps the focus it had', async () => {
  await open([check('a', running), check('b', running)]);
  const link = () =>
    dialog().querySelector<HTMLElement>('a[href$="/checks/b"]');
  link()?.focus();

  answer = [check('a', running), check('b', { conclusion: 'failure' })];
  await checkFeed.refresh(target.subject);

  await expect.poll(() => headings()[0]).toBe('Needs attention (1)');
  await expect.poll(() => document.activeElement).toBe(link());
});

test('a focused check that folds away hands focus to Passed', async () => {
  await open([check('a', running), check('b', running)]);
  dialog().querySelector<HTMLElement>('a[href$="/checks/b"]')?.focus();

  answer = [check('a', running), check('b')];
  await checkFeed.refresh(target.subject);

  await expect.element(passed(1)).toHaveFocus();
});

test('the switch and the Passed button are 44px targets and pass axe', async () => {
  await page.viewport(390, 780);
  await open([...MIXED]);

  for (const control of [skipSwitch().element(), passed(1).element()]) {
    expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  await userEvent.click(skipSwitch());
  await userEvent.click(passed(1));
  expect(await axeFor.clean()).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

const forcedColors = (value: 'active' | 'none') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value }],
  });

test('forced colors still draws the skipped switch thumb, off and on', async () => {
  await forcedColors('active');
  try {
    await open(MIXED);
    const thumb = () => {
      const track = dialog().querySelector('.pipeline-skip-track') as Element;
      return getComputedStyle(track, '::after').backgroundColor;
    };
    const behind = () => getComputedStyle(dialog()).backgroundColor;

    expect(thumb()).not.toBe(behind());
    await skipSwitch().click();
    await expect.element(skipSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(thumb()).not.toBe(behind());
  } finally {
    await forcedColors('none');
  }
});
