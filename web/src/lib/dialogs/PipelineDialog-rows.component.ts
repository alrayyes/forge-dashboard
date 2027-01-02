import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { factsOf } from '../../../../tests/check-facts';
import { checkLinkName } from '../../../../tests/check-link-name-helper';
import { mockFeed } from '../../../.storybook/mock-feed';
import type { Check } from '../data/pipeline-checks';
import { dialogAxe } from './dialog-axe';
import PipelineDialog from './PipelineDialog.svelte';

// The job rows of the pipeline dialog: a long name wraps, every status offers
// its job action in one place, opening a job's output moves neither, and a
// queued job says what it waits for. The dialog draws itself with the
// app's styles, a stubbed job list on the stream and a stubbed log read.
// Moved from tests/pipeline-long-check-name.spec.ts,
// tests/pipeline-check-action-layout.spec.ts and
// tests/pipeline-check-waiting.spec.ts (#5931). Tickets #3878 and #3634.

type Scheme = 'light' | 'dark';

let restore: () => void = () => {};

const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialog);

async function open(
  checks: Check[],
  {
    forge = 'alpha',
    width = 390,
    scheme = 'light' as Scheme,
    log,
  }: {
    forge?: string;
    width?: number;
    scheme?: Scheme;
    log?: Promise<unknown>;
  } = {},
) {
  document.documentElement.setAttribute('data-theme', scheme);
  restore = mockFeed(
    () => ({ checks }),
    [
      {
        match: /\/api\/v1\/checks\/log/,
        body: { text: 'ok', truncated: false },
        until: log,
      },
      // No kept list from an earlier open.
      { match: /\/api\/v1\/pull-requests\/checks/, status: 404 },
    ],
  );
  await page.viewport(width, 900);
  const screen = await render(PipelineDialog);
  await document.fonts.ready;
  // Every row is wanted: skipped ones shown, the passed group opened below.
  sessionStorage.setItem('forge-dashboard:show-skipped-checks', '1');
  screen.component.open({
    subtitle: 'example/app#42',
    subject: {
      kind: 'pull_request',
      forge,
      fullName: 'example/app',
      number: 42,
    },
    repo: { forge, fullName: 'example/app' },
    forgeName: 'Alpha',
    emptyText: 'This pull request has no checks.',
    errorText: "Couldn't load the checks",
  });
  await expect
    .poll(() => {
      dialog()
        .querySelector<HTMLElement>(
          '.pipeline-group-toggle[aria-expanded="false"]',
        )
        ?.click();
      return dialog().querySelectorAll('.pipeline-check').length;
    })
    .toBe(checks.length);
  await document.fonts.ready;
  // The dialog slides in; boxes read during that would not compare.
  await Promise.all(
    dialog()
      .getAnimations()
      .map((a) => a.finished),
  );
}

async function expectAxeClean(context?: Element) {
  expect(await axeFor.clean(context), 'axe').toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
}

function row(name: string): HTMLElement {
  const found = [
    ...dialog().querySelectorAll<HTMLElement>('.pipeline-check'),
  ].find((el) => el.textContent?.includes(name));
  if (!found) throw new Error(`no row for ${name}`);
  return found;
}

const controls = (name: string) =>
  row(name).querySelectorAll<HTMLElement>('.run-actions a.run-icon-btn');

function box(el: Element) {
  const { x, y, width, height } = el.getBoundingClientRect();
  return { x, y, width, height };
}

afterEach(() => {
  axeFor.reset();
  document.querySelector('dialog')?.close();
  restore();
  sessionStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

// ---- A long name ------------------------------------------------------------

const LONG =
  'build (ubuntu-latest, node 22, with-a-very-long-matrix-axis-name=' +
  'x'.repeat(46) +
  ')';
const NAMES = [
  'lint',
  LONG,
  ...Array.from({ length: 34 }, (_, i) => `job-${i} ${LONG}`),
];

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 820]) {
    test(`a long check name stays readable at ${width}px, ${scheme}`, async () => {
      await open(
        NAMES.map((name) => ({
          name,
          ...factsOf('failure'),
          url: '',
          required: true,
        })),
        { width, scheme },
      );
      const name = [
        ...dialog().querySelectorAll<HTMLElement>('.pipeline-check-name'),
      ].find((el) => el.textContent?.includes(LONG)) as HTMLElement;
      await expect.element(name).toBeVisible();
      await expect
        .poll(
          () =>
            name.scrollWidth > name.clientWidth + 1 ||
            name.scrollHeight > name.clientHeight + 1,
          { message: 'the name is cut off' },
        )
        .toBe(false);
      await expect
        .poll(() => document.documentElement.scrollWidth > window.innerWidth)
        .toBe(false);
      await expectAxeClean();
    });
  }
}

// ---- The job action (#3878) -------------------------------------------------

const run = 'https://alpha.example/example/app/actions/runs/9';

// One row for each way a row can offer the job: a finished job with output, a
// held job, a queued and a running one (no log yet), a check from an
// external status (no job id) and a skipped one with nothing to open.
const ROWS: Check[] = [
  { name: 'failed-job', ...factsOf('failure'), url: run, jobId: 1 },
  { name: 'passed-job', ...factsOf('success'), url: run, jobId: 2 },
  {
    name: 'running-job',
    ...factsOf('running'),
    url: run,
    jobId: 3,
    logAvailable: 'unavailable',
  },
  { name: 'queued-job', ...factsOf('queued'), url: run, jobId: 4 },
  { name: 'external-check', ...factsOf('success'), url: `${run}/x` },
  { name: 'held-job', ...factsOf('awaiting_approval'), url: run },
  { name: 'skipped-job', ...factsOf('skipped'), url: run, jobId: 5 },
];

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 390, 1280]) {
    test(`every status offers the open-job action in one place with one control at ${width}px (${scheme}) (#3878)`, async () => {
      await open(ROWS, { width, scheme });
      const names = [
        ['failed-job', 'Open job on Alpha'],
        ['passed-job', 'Open job on Alpha'],
        ['running-job', 'Watch on Alpha'],
        ['queued-job', 'Open on Alpha'],
        ['external-check', 'Open check page'],
        ['held-job', 'Approve on Alpha'],
      ];
      const rights = new Set<number>();
      const sizes = new Set<string>();
      for (const [name, words] of names) {
        expect(controls(name)).toHaveLength(1);
        const control = controls(name)[0];
        await expect
          .element(control)
          .toHaveAccessibleName(checkLinkName(words, name));
        const b = control.getBoundingClientRect();
        const r = row(name).getBoundingClientRect();
        expect(b.width, `${name} control is drawn`).toBeGreaterThan(0);
        if (width < 761) {
          expect(b.width).toBeGreaterThanOrEqual(44);
          expect(b.height).toBeGreaterThanOrEqual(44);
        }
        // The guaranteed contract: same control, size and right edge for every
        // status. A row with output puts it on the line of its Show output
        // toggle, so it may sit on a second line below the name.
        rights.add(Math.round(r.x + r.width - (b.x + b.width)));
        sizes.add(`${Math.round(b.width)}x${Math.round(b.height)}`);
      }
      expect([...rights]).toHaveLength(1);
      expect([...sizes]).toHaveLength(1);

      // A row with nothing to open keeps its reason and has no control.
      expect(controls('skipped-job')).toHaveLength(0);

      await expectAxeClean(dialog());
    });
  }
}

test('Show output does not move the open-job link (#3878)', async () => {
  await open(ROWS);
  const link = controls('passed-job')[0];
  // Scrolled to first, so the click itself doesn't move the dialog.
  row('passed-job')
    .querySelector('button')
    ?.scrollIntoView({ block: 'nearest' });
  const before = box(link);
  await userEvent.click(
    page.getByRole('button', { name: 'Show output: passed-job' }),
  );
  await expect
    .element(page.getByRole('region', { name: 'Output: passed-job' }))
    .toBeVisible();
  expect(box(link)).toEqual(before);
});

test('the action line does not move while output loads (#3878)', async () => {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await open(ROWS, { log: held });
  await userEvent.click(
    page.getByRole('button', { name: 'Show output: passed-job' }),
  );
  const control = controls('passed-job')[0];
  const name = row('passed-job').querySelector(
    '.pipeline-check-name',
  ) as HTMLElement;
  const loading = [box(control), box(name)];
  release();
  await expect
    .element(page.getByRole('button', { name: 'Copy output: passed-job' }))
    .toBeVisible();
  // The output text below it changes the row's height, as it should; what
  // this ticket pins is that the top line and its action stay put.
  expect([box(control), box(name)]).toEqual(loading);
});

// ---- What a queued job waits for (#3634) ------------------------------------

// A job nothing has started is either waiting on the jobs it needs or
// waiting for a runner, and the server says which (waitingFor). A blocked job
// in a failed run gets no reason, and some forges never send one; both keep
// the plain wording.
const jobUrl = 'https://alpha.example/example/app/actions/runs/1/jobs/1';
const QUEUED: Check[] = [
  {
    name: 'blocked-job',
    status: 'queued',
    waitingFor: 'jobs',
    url: jobUrl,
    jobId: 1,
  },
  {
    name: 'waiting-job',
    status: 'queued',
    waitingFor: 'runner',
    url: jobUrl,
    jobId: 2,
  },
  { name: 'plain-job', status: 'queued', url: jobUrl, jobId: 3 },
  {
    name: 'skipped-job',
    status: 'completed',
    conclusion: 'skipped',
    url: jobUrl,
    jobId: 4,
  },
];

const hint = (name: string) =>
  row(name).querySelector('.pipeline-check-hint')?.textContent?.trim();

test('blocked reads as waiting on earlier jobs, waiting as queued for a runner (#3634)', async () => {
  await open(QUEUED);
  expect(hint('blocked-job')).toBe('Waiting on earlier jobs.');
  expect(hint('waiting-job')).toBe('Queued for a runner.');
  // No reason sent (a blocked job in a failed run): today's wording.
  expect(hint('plain-job')).toBe('Not started yet.');
  // A job that settled as skipped still reads Skipped, with no hint.
  expect(
    row('skipped-job').querySelector('.pipeline-check-status.skipped')
      ?.textContent,
  ).toContain('Skipped');
  expect(row('skipped-job').querySelector('.pipeline-check-hint')).toBeNull();

  await expectAxeClean();
});

test('a queued check from a forge that sends no reason keeps its wording (#3634)', async () => {
  await open(QUEUED, { forge: 'beta' });
  expect(hint('plain-job')).toBe('Not started yet.');
});

// ---- Links to the forge's check page ----------------------------------------

const done = (name: string, over: Partial<Check> = {}): Check => ({
  name,
  status: 'completed',
  conclusion: 'success',
  url: `https://alpha.example/checks/${name}`,
  ...over,
});

const checkLinks = (name: string) =>
  page
    .getByRole('link', { name: checkLinkName('Open check page', name) })
    .elements();

test('a skipped check shows its status but no "Open check page" link', async () => {
  await open([done('build'), done('deploy', { conclusion: 'skipped' })]);

  expect(dialog().querySelectorAll('.pipeline-check')).toHaveLength(2);
  expect(row('deploy').textContent).toContain('Skipped');
  expect(checkLinks('build')).toHaveLength(1);
  expect(checkLinks('deploy')).toHaveLength(0);
});

test('a check with no URL (a legacy commit status) shows no "Open check page" link', async () => {
  await open([done('build'), done('legacy-ci', { url: '' })]);

  expect(dialog().querySelectorAll('.pipeline-check')).toHaveLength(2);
  expect(row('legacy-ci').textContent).toContain('legacy-ci');
  expect(checkLinks('build')).toHaveLength(1);
  expect(checkLinks('legacy-ci')).toHaveLength(0);
});
