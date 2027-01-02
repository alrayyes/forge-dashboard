import { afterEach, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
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
// The status pills, their hints and their contrast come from
// tests/pipeline-check-states.spec.ts (#9341). Tickets #1473, #1933, #3258.

type Scheme = 'light' | 'dark';

let restore: () => void = () => {};

const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialog);

async function open(
  checks: Check[],
  {
    forge = 'alpha',
    forgeName = 'Alpha',
    width = 390,
    scheme = 'light' as Scheme,
    log,
  }: {
    forge?: string;
    forgeName?: string;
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
    forgeName,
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

const emulate = (features: { name: string; value: string }[]) =>
  cdp().send('Emulation.setEmulatedMedia', { features });

afterEach(async () => {
  await emulate([]);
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

// ---- What each state looks like (#1473) -------------------------------------

const STATES = [
  { state: 'success', label: 'Passed' },
  { state: 'failure', label: 'Failed' },
  { state: 'timed_out', label: 'Timed out' },
  { state: 'running', label: 'Running' },
  { state: 'queued', label: 'Queued' },
  { state: 'skipped', label: 'Skipped' },
  { state: 'cancelled', label: 'Cancelled' },
  { state: 'awaiting_approval', label: 'Waiting for approval' },
];

const actionRun = 'https://github.com/alrayyes/forge-dashboard/actions/runs/9';

const ONE_OF_EACH: Check[] = STATES.map((s) => ({
  name: `check-${s.state}`,
  ...factsOf(s.state),
  url: s.state === 'awaiting_approval' ? actionRun : '',
  required: true,
}));

const onGitHub = (
  checks: Check[],
  { width = 1280, scheme = 'light' as Scheme } = {},
) => open(checks, { forge: 'github', forgeName: 'GitHub', width, scheme });

const status = (state: string) =>
  dialog().querySelector(`.pipeline-check-status.${state}`) as HTMLElement;

const glyphs = (state: string) =>
  [...status(state).querySelectorAll('svg')].filter(
    (g) =>
      g.checkVisibility({ visibilityProperty: true }) &&
      g.getBoundingClientRect().width > 0,
  );

async function reducedMotion(value: 'reduce' | 'no-preference') {
  await emulate([{ name: 'prefers-reduced-motion', value }]);
  expect(matchMedia(`(prefers-reduced-motion: ${value})`).matches).toBe(true);
}

test('each state has its own glyph and label (#1473)', async () => {
  await onGitHub(ONE_OF_EACH);
  const drawn = new Map<string, string>();
  for (const { state, label } of STATES) {
    expect(status(state).textContent).toContain(label);
    expect(glyphs(state), state).toHaveLength(1);
    const [glyph] = glyphs(state);
    expect(glyph.getAttribute('aria-hidden')).toBe('true');
    drawn.set(state, glyph.innerHTML);
  }
  // Failed and timed out share the cross; every other state differs.
  expect(drawn.get('failure')).toBe(drawn.get('timed_out'));
  drawn.delete('timed_out');
  expect(new Set(drawn.values()).size).toBe(drawn.size);
});

test('queued is not amber and running is (#1473)', async () => {
  await onGitHub(ONE_OF_EACH);
  const color = (state: string) => getComputedStyle(status(state)).color;
  const root = getComputedStyle(document.documentElement).getPropertyValue(
    '--warning',
  );
  expect(root.trim()).not.toBe('');
  const warning = () => {
    const p = document.createElement('i');
    p.style.color = 'var(--warning)';
    document.body.appendChild(p);
    const c = getComputedStyle(p).color;
    p.remove();
    return c;
  };
  // Re-read together until the three pills settle: queued apart from running
  // and skipped, running on the warning colour. An unset colour can't pass.
  await expect
    .poll(() => {
      const [queued, running, skipped, amber] = [
        color('queued'),
        color('running'),
        color('skipped'),
        warning(),
      ];
      return {
        queuedNotRunning: queued !== running,
        queuedNotSkipped: queued !== skipped,
        runningIsWarning: running === amber,
        read: [queued, running, skipped, amber].every((c) => c !== ''),
      };
    })
    .toEqual({
      queuedNotRunning: true,
      queuedNotSkipped: true,
      runningIsWarning: true,
      read: true,
    });
});

test('running shows a still clock under reduced motion (#1473)', async () => {
  await reducedMotion('reduce');
  await onGitHub(ONE_OF_EACH);
  expect(glyphs('running')).toHaveLength(1);
  const [glyph] = glyphs('running');
  expect(glyph.getAttribute('data-glyph')).toBe('clock');
  await expect.poll(() => getComputedStyle(glyph).animationName).toBe('none');
});

test('running spins an arc otherwise (#1473)', async () => {
  await reducedMotion('no-preference');
  await onGitHub(ONE_OF_EACH);
  expect(glyphs('running')).toHaveLength(1);
  const [glyph] = glyphs('running');
  expect(glyph.getAttribute('data-glyph')).toBe('arc');
  await expect
    .poll(() => getComputedStyle(glyph).animationName)
    .not.toBe('none');
});

const links = (name: string) => row(name).querySelectorAll('a[href]');

test('a held workflow links to its page to approve it (#1933)', async () => {
  await onGitHub(ONE_OF_EACH);
  const held = 'check-awaiting_approval';
  expect(links(held)).toHaveLength(1);
  expect(links(held)[0].getAttribute('title')).toBe('Approve on GitHub');
  expect(row(held).textContent).not.toContain('Passed');
  expect(row(held).textContent).not.toContain('Running');
});

test('a row without a control says why (#3258)', async () => {
  await onGitHub(ONE_OF_EACH);
  const hints = (state: string) =>
    row(`check-${state}`).querySelectorAll('.pipeline-check-hint');
  expect(hints('queued')).toHaveLength(1);
  expect(hint('check-queued')).toBe('Not started yet.');
  for (const state of [
    'success',
    'failure',
    'timed_out',
    'running',
    'cancelled',
  ]) {
    expect(hints(state), state).toHaveLength(1);
    expect(hint(`check-${state}`)).toBe('No page for this check.');
  }
  expect(hints('skipped')).toHaveLength(0);
  // A held workflow has its approve link.
  expect(hints('awaiting_approval')).toHaveLength(0);
  // Plain text, read once: no live region.
  expect(
    dialog().querySelectorAll(
      '.pipeline-check-hint[role], .pipeline-check-hint[aria-live]',
    ),
  ).toHaveLength(0);
});

const EXPLAINED: Check[] = [
  { name: 'check-queued', ...factsOf('queued'), url: actionRun, jobId: 1 },
  {
    name: 'check-running',
    ...factsOf('running'),
    url: actionRun,
    jobId: 2,
    logAvailable: 'unavailable',
  },
];

// Both hint rows, at phone and desktop width, in both themes.
for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test(`a queued check with a page and a running GitHub job explain themselves at ${width}px, ${scheme} (#3258)`, async () => {
      await onGitHub(EXPLAINED, { width, scheme });
      expect(hint('check-queued')).toBe('Not started yet.');
      expect(links('check-queued')).toHaveLength(1);
      expect(links('check-queued')[0].getAttribute('title')).toBe(
        'Open on GitHub',
      );
      expect(hint('check-running')).toBe(
        'Output is available when it finishes.',
      );
      expect(links('check-running')).toHaveLength(1);
      expect(links('check-running')[0].getAttribute('title')).toBe(
        'Watch on GitHub',
      );
      await expectAxeClean();
    });
  }
}

test('a failed, timed-out or held required check carries its Blocking badge', async () => {
  await onGitHub(ONE_OF_EACH);
  expect(
    page.elementLocator(dialog()).getByText('Blocking').elements(),
  ).toHaveLength(3);
});

// Relative luminance contrast of two computed rgb() colours.
function contrast(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = (c.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
      const s = Number(v) / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Skipped has no fill: use what actually sits behind the pill.
function behind(el: Element): string {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const c = getComputedStyle(n).backgroundColor;
    if (!/rgba\(.*, 0\)$/.test(c) && c !== 'transparent') return c;
  }
  return 'rgb(255, 255, 255)';
}

for (const scheme of ['light', 'dark'] as const) {
  test(`every state has no axe-core violations and clears contrast, ${scheme} (#1473)`, async () => {
    await reducedMotion('reduce');
    await onGitHub(ONE_OF_EACH, { scheme });

    // Axe skips svg glyphs: hold every glyph to 3:1 (1.4.11) and every label
    // to 4.5:1 (1.4.3) against its own pill, skipped included.
    for (const { state } of STATES) {
      // Re-measured until both ratios clear, so a pill still taking its
      // colour doesn't fail it.
      await expect
        .poll(
          () => {
            const pill = status(state);
            const [glyph] = glyphs(state);
            const bg = behind(pill);
            return {
              label: contrast(getComputedStyle(pill).color, bg) >= 4.5,
              glyph: contrast(getComputedStyle(glyph).color, bg) >= 3,
            };
          },
          { message: `${state} label and glyph contrast` },
        )
        .toEqual({ label: true, glyph: true });
    }

    // Last: its contrast half closes the dialog.
    await expectAxeClean();
  });
}
