import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import AdvisoriesDialog, {
  type AdvisoriesTarget,
} from './AdvisoriesDialog.svelte';
import { dialogAxe } from './dialog-axe';

// The close X stays in the top-right corner of the advisories dialog, level
// with the title, at every width. On a phone the header used to wrap, which
// dropped the X onto a row of its own below the title and the repo line.
// This is the dialog drawing it, with the app's styles.
// Moved from tests/advisories-dialog-close-position.spec.ts (#5931).
// Ticket #3357.

const REPO = 'acme-platform/critical-infrastructure-scanner';
const LIST_URL = `https://example.com/${REPO}/security/dependabot`;
const LONG = `A very long summary ${'that keeps wrapping '.repeat(8)}`;

const advisory = (n: number, summary: string) => ({
  number: n,
  state: 'open',
  severity: 'high',
  summary,
  ghsaId: `GHSA-aaaa-bbbb-${n}`,
  package: `pkg-${n}`,
  ecosystem: 'pip',
  manifestPath: 'requirements.txt',
  openedAt: new Date(Date.now() - n * 86_400_000).toISOString(),
  patchedVersion: '2.0.0',
  url: `${LIST_URL}/${n}`,
});

const LIST = {
  state: 'known',
  url: LIST_URL,
  advisories: [advisory(1, LONG), advisory(2, 'Short flaw')],
};

const target: AdvisoriesTarget = {
  forge: 'alpha',
  fullName: REPO,
  branch: 'main',
  advisories: {
    state: 'known',
    count: 2,
    highest: 'high',
    url: LIST_URL,
  } as AdvisoriesTarget['advisories'],
};

const realFetch = window.fetch;

const serve = (answer: () => Promise<Response>) => {
  window.fetch = (() => answer()) as unknown as typeof fetch;
};
const list = async () =>
  new Response(JSON.stringify(LIST), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
const never = () => new Promise<Response>(() => {});

async function open(width: number) {
  await page.viewport(width, 900);
  document.body.style.minHeight = '0';
  const screen = await render(AdvisoriesDialog);
  await document.fonts.ready;
  screen.component.open(target);
  await expect.element(page.getByTestId('advisories-dialog')).toBeVisible();
  await document.fonts.ready;
}

beforeEach(() => {
  document.documentElement.setAttribute('data-theme', 'light');
});

afterEach(() => {
  axeFor.reset();
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.documentElement.removeAttribute('data-theme');
  document.body.style.minHeight = '';
});

const dialog = () => page.getByTestId('advisories-dialog').element();
const box = (el: Element) => el.getBoundingClientRect();
const inDialog = (sel: string) => {
  const el = dialog().querySelector(sel);
  if (!el) throw new Error(`${sel} is not in the dialog`);
  return el as HTMLElement;
};

// The X sits inside the dialog's top-right corner and no lower than the title
// row: its top is above the title's bottom, so nothing wrapped under it.
function expectTopRight(label: string, width: number) {
  const frame = box(dialog());
  const x = box(inDialog('.adv-close'));
  const title = box(inDialog('.adv-title'));
  const header = box(inDialog('.adv-header'));
  expect(frame.right - x.right, `${label} right`).toBeLessThan(24);
  expect(x.y - header.y, `${label} top`).toBeLessThan(20);
  expect(x.y, `${label} level with title`).toBeLessThan(title.bottom);
  expect(x.width, `${label} target`).toBeGreaterThanOrEqual(
    width <= 760 ? 44 : 32,
  );
}

// axe skips colour contrast inside an open modal dialog, so the shared helper
// also checks a copy drawn non-modal. `contrastClean` closes the dialog, so a
// test calls it last.
const axeFor = dialogAxe(
  () => page.getByTestId('advisories-dialog').element() as HTMLDialogElement,
);
const clean = () =>
  axeFor.clean(document.body, ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);

for (const width of [320, 390, 820, 1280]) {
  test(`advisories dialog at ${width}px: the X is top-right while the list loads`, async () => {
    serve(never);
    await open(width);
    await expect.element(page.getByTestId('advisories-loading')).toBeVisible();
    expectTopRight('loading', width);
  });

  test(`advisories dialog at ${width}px: the X is top-right on the list and the detail, and the rest holds`, async () => {
    serve(list);
    await open(width);
    await expect
      .poll(() => page.getByTestId('advisory-row').elements().length)
      .toBe(2);
    expectTopRight('list', width);
    expect(await clean(), 'list').toEqual([]);

    // Focus order is unchanged: the open-on-forge link, then the X.
    const link = page.getByTestId('advisory-open-on-forge').element();
    link.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(inDialog('.adv-close'));

    // The footer Close is still there.
    await expect
      .element(
        page.elementLocator(inDialog('.adv-footer')).getByRole('button', {
          name: 'Close',
        }),
      )
      .toBeVisible();

    await userEvent.click(page.getByTestId('advisory-row').first());
    await expect.element(page.getByTestId('advisory-detail')).toBeVisible();
    // The title scrolls with the body now (#3390), so the X sits level with
    // the Back button in the header instead.
    const x = box(inDialog('.adv-close'));
    const back = page.getByTestId('advisory-back').element();
    expect(box(dialog()).right - x.right).toBeLessThan(24);
    expect(Math.abs(x.y - box(back).y)).toBeLessThan(20);
    await expect.element(page.getByTestId('advisory-back')).toHaveFocus();
    await expect
      .element(page.elementLocator(inDialog('.adv-body .adv-title')))
      .toBeVisible();
    await expect
      .element(page.getByTestId('advisory-open-on-forge'))
      .toBeVisible();
    expect(await clean(), 'detail').toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  });
}
