import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { factsOf } from '../../../../tests/check-facts';
import { mockFeed } from '../../../.storybook/mock-feed';
import { checkFeed } from '../check-feed';
import type { Check } from '../data/pipeline-checks';
import { dialogAxe } from './dialog-axe';
import PipelineDialog from './PipelineDialog.svelte';

// The check rows of the pipeline dialog on a phone: Show output, Copy and the
// job link sit in one place on every row, whatever the name, status or
// badges, and open or closed. And the notice that the list could not be
// refreshed shows whole, apart from the header. Ticket #7434; compact
// controls #3732, #4192. A layout test, so it needs real styles and boxes:
// no unit test sees them, and no journey on the real stack adds to them.

type Scheme = 'light' | 'dark';

let restore: () => void = () => {};

const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialog);
const run = 'https://alpha.example/example/app/actions/runs/9';
const subject = {
  kind: 'pull_request' as const,
  forge: 'alpha',
  fullName: 'example/app',
  number: 42,
};

// Names of every length, with and without the badges that share the line.
const ROWS: Check[] = [
  { name: 'lint', ...factsOf('running'), url: run, jobId: 1 },
  {
    name: 'unit tests (ubuntu, node 22)',
    ...factsOf('queued'),
    url: run,
    jobId: 2,
  },
  {
    name: 'build',
    ...factsOf('success'),
    url: run,
    jobId: 3,
    required: true,
    startedAt: '2026-01-01T00:00:00Z',
    completedAt: '2026-01-01T00:04:10Z',
  },
  {
    name: 'integration tests / api',
    ...factsOf('failure'),
    url: run,
    jobId: 4,
    required: true,
  },
  { name: 'docs', ...factsOf('success'), url: run, jobId: 5 },
];

async function open(
  answer: Parameters<typeof mockFeed>[0],
  { width, scheme }: { width: number; scheme: Scheme },
) {
  document.documentElement.setAttribute('data-theme', scheme);
  restore = mockFeed(answer, [
    {
      match: /\/api\/v1\/checks\/log/,
      body: { text: 'ok', truncated: false },
    },
    { match: /\/api\/v1\/pull-requests\/checks/, status: 404 },
  ]);
  await page.viewport(width, 900);
  const screen = await render(PipelineDialog);
  await document.fonts.ready;
  sessionStorage.setItem('forge-dashboard:show-skipped-checks', '1');
  screen.component.open({
    subtitle: 'example/app#42',
    subject,
    repo: { forge: 'alpha', fullName: 'example/app' },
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
    .toBe(ROWS.length);
  await document.fonts.ready;
  await Promise.all(
    dialog()
      .getAnimations()
      .map((a) => a.finished),
  );
}

afterEach(() => {
  axeFor.reset();
  document.querySelector('dialog')?.close();
  restore();
  sessionStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

function row(name: string): HTMLElement {
  const found = [
    ...dialog().querySelectorAll<HTMLElement>('.pipeline-check'),
  ].find(
    (el) => el.querySelector('.pipeline-check-name')?.textContent === name,
  );
  if (!found) throw new Error(`no row for ${name}`);
  return found;
}

// Where a control sits inside its row: gaps to the row's top and right edge,
// so rows of different heights or widths compare.
function placed(el: Element, within: Element) {
  const b = el.getBoundingClientRect();
  const r = within.getBoundingClientRect();
  return {
    top: Math.round(b.top - r.top),
    right: Math.round(r.right - b.right),
    width: Math.round(b.width),
    height: Math.round(b.height),
  };
}

const toggleOf = (name: string) =>
  row(name).querySelector('.run-toggle') as HTMLElement;
const linkOf = (name: string) =>
  row(name).querySelector('.run-actions a.run-icon-btn') as HTMLElement;

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 390, 768, 1280]) {
    test(`Show output, and the job link, sit in one place on every row at ${width}px (${scheme}) (#7434)`, async () => {
      await open(() => ({ checks: ROWS }), { width, scheme });
      // The failed row also carries a Blocking badge, which may wrap the head
      // onto a line of its own; its right edge is held to the same account.
      const names = ROWS.map((c) => c.name).filter(
        (n) => n !== 'integration tests / api',
      );

      // A queued job has no log to open yet: only its link.
      const toggles = new Set(
        names
          .filter((n) => n !== 'unit tests (ubuntu, node 22)')
          .map((n) => JSON.stringify(placed(toggleOf(n), row(n)))),
      );
      const links = new Set(
        names.map((n) => JSON.stringify(placed(linkOf(n), row(n)))),
      );
      expect([...toggles], 'Show output moves between rows').toHaveLength(1);
      expect([...links], 'the job link moves between rows').toHaveLength(1);
      const failed = 'integration tests / api';
      expect(placed(toggleOf(failed), row(failed)).right).toBe(
        placed(toggleOf('docs'), row('docs')).right,
      );

      // Open, "Hide output" is where "Show output" was, and so is the link.
      const before = placed(toggleOf('docs'), row('docs'));
      const linkBefore = placed(linkOf('docs'), row('docs'));
      await userEvent.click(
        page.getByRole('button', { name: 'Show output: docs' }),
      );
      await expect
        .element(page.getByRole('region', { name: 'Output: docs' }))
        .toBeVisible();
      expect(toggleOf('docs').textContent).toContain('Hide output');
      expect(placed(toggleOf('docs'), row('docs'))).toEqual(before);
      expect(placed(linkOf('docs'), row('docs'))).toEqual(linkBefore);

      // Row heights depend only on being open.
      const heights = new Set(
        names
          .filter((n) => n !== 'docs' && n !== 'unit tests (ubuntu, node 22)')
          .map((n) => Math.round(row(n).getBoundingClientRect().height)),
      );
      expect([...heights], 'closed rows differ in height').toHaveLength(1);

      // The compact touch targets stay.
      if (width < 761) {
        expect(before.height).toBeGreaterThanOrEqual(44);
        expect(linkBefore.width).toBeGreaterThanOrEqual(44);
        expect(linkBefore.height).toBeGreaterThanOrEqual(44);
      }
      expect(await axeFor.clean(dialog()), 'axe').toEqual([]);
      expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
    });
  }
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [360, 390, 1280]) {
    test(`the refresh notice shows whole, apart from the header at ${width}px (${scheme}) (#7434)`, async () => {
      let asked = 0;
      await open(
        () => (asked++ === 0 ? { checks: ROWS } : { error: 'no answer' }),
        { width, scheme },
      );
      void checkFeed.refresh(subject);
      const note = dialog().querySelector(
        '.pipeline-paused-note',
      ) as HTMLElement;
      await expect
        .poll(() => note.textContent?.trim())
        .toBe("Couldn't refresh these checks. They may be out of date.");

      const n = note.getBoundingClientRect();
      const header = dialog()
        .querySelector('.pipeline-dialog-header')
        ?.getBoundingClientRect() as DOMRect;
      const body = dialog()
        .querySelector('.pipeline-dialog-body')
        ?.getBoundingClientRect() as DOMRect;
      // Whole: its text is not cut by its own box, and it keeps its height.
      expect(note.scrollHeight, 'the notice is clipped').toBeLessThanOrEqual(
        note.clientHeight,
      );
      expect(n.height).toBeGreaterThanOrEqual(
        Number.parseFloat(getComputedStyle(note).lineHeight) || 16,
      );
      // Space between the header rule and the text, and the list below it.
      const pad = Number.parseFloat(getComputedStyle(note).paddingTop);
      expect(
        n.top + pad - header.bottom,
        'no space under the header',
      ).toBeGreaterThanOrEqual(12);
      expect(
        Number.parseFloat(getComputedStyle(note).paddingBottom),
        'no room under the text',
      ).toBeGreaterThanOrEqual(4);
      expect(body.top, 'overlaps the list').toBeGreaterThanOrEqual(n.bottom);
      expect(n.right).toBeLessThanOrEqual(
        dialog().getBoundingClientRect().right,
      );
      expect(await axeFor.clean(dialog()), 'axe').toEqual([]);
      expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
    });
  }
}
