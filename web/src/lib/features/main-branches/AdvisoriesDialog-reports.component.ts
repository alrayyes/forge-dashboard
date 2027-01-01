import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { SecretAlert } from '#lib/data/secret-alerts.js';
import type { VulnerabilityReport } from '#lib/data/vulnerability-reports.js';
import { dialogAxe } from '../../dialogs/dialog-axe';
import AdvisoriesDialog from './AdvisoriesDialog.svelte';

// The repository's alerts dialog lists the vulnerabilities reported to it
// privately after its leaked secrets and before its dependency advisories. The
// reporter's description is never held, so it is never shown.

const REPO = 'acme/app';

const report = (
  id: string,
  over: Partial<VulnerabilityReport> = {},
): VulnerabilityReport => ({
  forge: 'github',
  fullName: REPO,
  id,
  title: 'Crafted file name escapes the export folder',
  severity: 'high',
  createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  url: `https://example.com/${REPO}/security/advisories/${id}`,
  ...over,
});

const secret = (number: number): SecretAlert => ({
  forge: 'github',
  fullName: REPO,
  number,
  secretType: 'Example API Token',
  validity: 'active',
  createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  url: `https://example.com/${REPO}/security/secret-scanning/${number}`,
});

const realFetch = window.fetch;
let reads = 0;
const serveAdvisories = (n: number) => {
  window.fetch = (() => {
    reads++;
    return Promise.resolve(
      new Response(
        JSON.stringify({
          state: 'known',
          url: 'https://example.com/a',
          readAt: new Date().toISOString(),
          advisories: Array.from({ length: n }, (_, i) => ({
            number: i + 1,
            state: 'open',
            severity: 'high',
            summary: `Flaw ${i + 1}`,
            package: 'pkg',
            ecosystem: 'npm',
            openedAt: new Date().toISOString(),
            url: `https://example.com/a/${i + 1}`,
          })),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
  }) as unknown as typeof fetch;
};

const axeFor = dialogAxe(
  () => page.getByTestId('advisories-dialog').element() as HTMLDialogElement,
);

async function openWith(
  reports: VulnerabilityReport[],
  opts: { secrets?: SecretAlert[]; advisories?: number } = {},
) {
  const n = opts.advisories ?? 0;
  serveAdvisories(n);
  const screen = await render(AdvisoriesDialog);
  screen.component.open({
    forge: 'github',
    fullName: REPO,
    branch: 'main',
    advisories:
      n > 0
        ? ({ state: 'known', count: n, highest: 'high', url: 'u' } as never)
        : undefined,
    secrets: opts.secrets,
    reports,
  });
  await expect.element(page.getByTestId('advisories-dialog')).toBeVisible();
  return screen;
}

beforeEach(() => {
  reads = 0;
  document.documentElement.setAttribute('data-theme', 'light');
});

afterEach(() => {
  axeFor.reset();
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.documentElement.removeAttribute('data-theme');
});

test('a report shows its badge, title, severity, age and a link', async () => {
  await openWith([report('GHSA-1')]);

  const row = page.getByTestId('report-row');
  await expect.element(row).toBeVisible();
  // Markup line breaks render as one space, so compare collapsed text.
  const text = () => (row.element().textContent ?? '').replace(/\s+/g, ' ');
  await expect.poll(text).toContain('Reported to you');
  await expect.poll(text).toContain('Crafted file name escapes');
  await expect.poll(text).toContain('High');
  await expect.poll(text).toContain('Waiting for you');
  await expect
    .element(row.getByRole('link'))
    .toHaveAttribute('href', report('GHSA-1').url);
});

test('a report with no severity says nothing about one', async () => {
  await openWith([report('GHSA-1', { severity: undefined })]);

  await expect.element(page.getByTestId('report-row')).toBeVisible();
  expect(
    page.getByTestId('report-row').element().querySelector('.adv-sev'),
  ).toBeNull();
});

test('secrets first, then reports, then advisories', async () => {
  await openWith([report('GHSA-1')], { secrets: [secret(7)], advisories: 1 });

  await expect
    .poll(() => page.getByTestId('advisory-row').elements().length)
    .toBe(1);
  const top = (id: string) =>
    page.getByTestId(id).element().getBoundingClientRect().top;
  expect(top('secret-alert-row')).toBeLessThan(top('report-row'));
  expect(top('report-row')).toBeLessThan(top('advisory-row'));
});

test('no reports, no reports section', async () => {
  await openWith([], { advisories: 1 });

  await expect
    .poll(() => page.getByTestId('advisory-row').elements().length)
    .toBe(1);
  expect(page.getByTestId('report-row').elements().length).toBe(0);
});

// Like a secret, a report is held by the page already: a repository with only
// reports reads no advisories and says nothing about loading them.
test('a reports-only dialog makes no advisory read', async () => {
  await openWith([report('GHSA-1'), report('GHSA-2')]);

  await expect
    .poll(() => page.getByTestId('report-row').elements().length)
    .toBe(2);
  await new Promise((r) => setTimeout(r, 50));
  expect(reads).toBe(0);
  const text = page.getByTestId('advisories-dialog').element().textContent;
  expect(text).not.toContain('Loading');
  expect(text).not.toContain("Couldn't load");
  expect(page.getByTestId('advisories-refresh').elements().length).toBe(0);
});

test('the reports follow the page: one answered and one added while it is open', async () => {
  const screen = await openWith([report('GHSA-1')]);
  screen.component.follow([], [], [report('GHSA-2', { title: 'Other flaw' })]);
  await expect
    .poll(() => page.getByTestId('report-row').element().textContent)
    .toContain('Other flaw');
  screen.component.follow([], [], []);
  await expect
    .poll(() => page.getByTestId('report-row').elements().length)
    .toBe(0);
});

test('a report opens its own page and Back returns to the list', async () => {
  await openWith([report('GHSA-1', { reporter: 'demo-reporter' })], {
    secrets: [secret(7)],
  });

  await page.getByTestId('report-open').click();

  const detail = page.getByTestId('report-detail');
  await expect.element(detail).toBeVisible();
  const text = () => (detail.element().textContent ?? '').replace(/\s+/g, ' ');
  await expect.poll(text).toContain('Crafted file name escapes');
  await expect.poll(text).toContain('acme/app · main');
  await expect.poll(text).toContain('Open');
  await expect.poll(text).toContain('High');
  await expect.poll(text).toContain('Waiting for you');
  await expect.poll(text).toContain('demo-reporter');
  await expect.poll(text).toContain('3 d ago');
  await expect
    .element(page.getByTestId('advisory-open-on-forge'))
    .toHaveAttribute('href', report('GHSA-1').url);
  expect(page.getByTestId('report-row').elements().length).toBe(0);
  expect(page.getByTestId('secret-alert-row').elements().length).toBe(0);

  await page.getByTestId('advisory-back').click();
  await expect.element(page.getByTestId('report-row')).toBeVisible();
  await expect.element(page.getByTestId('secret-alert-row')).toBeVisible();
  expect(document.activeElement?.getAttribute('data-testid')).toBe(
    'report-open',
  );
});

test('a report with no reporter or severity leaves those out of its page', async () => {
  await openWith([report('GHSA-1', { severity: undefined })]);
  await page.getByTestId('report-open').click();

  const detail = page.getByTestId('report-detail');
  await expect.element(detail).toBeVisible();
  expect(detail.element().textContent).not.toContain('Reported by');
  expect(detail.element().querySelector('.adv-sev')).toBeNull();
  await expect
    .poll(() => detail.element().textContent)
    .toContain('Waiting for you');
});

test('a report answered while its page is open sends the dialog back to the list', async () => {
  const screen = await openWith([report('GHSA-1')], { advisories: 1 });
  await page.getByTestId('report-open').click();
  await expect.element(page.getByTestId('report-detail')).toBeVisible();

  screen.component.follow([], [], []);

  await expect
    .poll(() => page.getByTestId('report-detail').elements().length)
    .toBe(0);
  await expect
    .poll(() => page.getByTestId('advisory-row').elements().length)
    .toBe(1);
});

test('a report page passes axe', async () => {
  await openWith([report('GHSA-1', { reporter: 'demo-reporter' })]);
  await page.getByTestId('report-open').click();
  await expect.element(page.getByTestId('report-detail')).toBeVisible();
  expect(
    await axeFor.clean(document.body, [
      'wcag2a',
      'wcag2aa',
      'wcag21a',
      'wcag21aa',
    ]),
  ).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

test('the reports section passes axe', async () => {
  await openWith([report('GHSA-1')], { secrets: [secret(7)], advisories: 1 });
  await expect
    .poll(() => page.getByTestId('advisory-row').elements().length)
    .toBe(1);
  expect(
    await axeFor.clean(document.body, [
      'wcag2a',
      'wcag2aa',
      'wcag21a',
      'wcag21aa',
    ]),
  ).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

for (const width of [320, 390, 768, 1280]) {
  test(`a report page does not scroll sideways at ${width}px`, async () => {
    await page.viewport(width, 900);
    await openWith([report('GHSA-1', { reporter: 'demo-reporter' })]);
    await page.getByTestId('report-open').click();
    const detail = page.getByTestId('report-detail');
    await expect.element(detail).toBeVisible();
    const dialog = page.getByTestId('advisories-dialog').element();
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  });
}

test('a report page passes axe in the dark theme', async () => {
  document.documentElement.setAttribute('data-theme', 'dark');
  await openWith([report('GHSA-1', { reporter: 'demo-reporter' })]);
  await page.getByTestId('report-open').click();
  await expect.element(page.getByTestId('report-detail')).toBeVisible();
  expect(
    await axeFor.clean(document.body, [
      'wcag2a',
      'wcag2aa',
      'wcag21a',
      'wcag21aa',
    ]),
  ).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});
