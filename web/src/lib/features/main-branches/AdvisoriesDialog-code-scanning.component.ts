import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { CodeScanningAlert } from '#lib/data/code-scanning-alerts.js';
import type { VulnerabilityReport } from '#lib/data/vulnerability-reports.js';
import { dialogAxe } from '../../dialogs/dialog-axe';
import AdvisoriesDialog from './AdvisoriesDialog.svelte';

// The repository's alerts dialog lists its open code scanning alerts after the
// leaked secrets and reports and before the dependency advisories. The code,
// the path and the message of a finding never reach the page.

const REPO = 'acme/app';

const finding = (
  number: number,
  over: Partial<CodeScanningAlert> = {},
): CodeScanningAlert => ({
  forge: 'github',
  fullName: REPO,
  number,
  rule: 'Database query built from user-controlled sources',
  severity: 'high',
  createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  url: `https://example.com/${REPO}/security/code-scanning/${number}`,
  ...over,
});

const report = (id: string): VulnerabilityReport => ({
  forge: 'github',
  fullName: REPO,
  id,
  title: 'Crafted file name escapes the export folder',
  severity: 'high',
  createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  url: `https://example.com/${REPO}/security/advisories/${id}`,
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
  codeAlerts: CodeScanningAlert[],
  opts: { reports?: VulnerabilityReport[]; advisories?: number } = {},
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
    reports: opts.reports,
    codeAlerts,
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

test('a finding shows its rule, severity, age and a link', async () => {
  await openWith([finding(1)]);

  const row = page.getByTestId('code-alert-row');
  await expect.element(row).toBeVisible();
  const text = () => (row.element().textContent ?? '').replace(/\s+/g, ' ');
  await expect.poll(text).toContain('Database query built from');
  await expect.poll(text).toContain('High');
  await expect.poll(text).toContain('Code scanning');
  await expect
    .element(row.getByRole('link'))
    .toHaveAttribute('href', finding(1).url);
});

test('a finding with no severity says nothing about one', async () => {
  await openWith([finding(1, { severity: undefined })]);

  await expect.element(page.getByTestId('code-alert-row')).toBeVisible();
  expect(
    page.getByTestId('code-alert-row').element().querySelector('.adv-sev'),
  ).toBeNull();
});

test('reports first, then findings, then advisories', async () => {
  await openWith([finding(1)], { reports: [report('GHSA-1')], advisories: 1 });

  await expect
    .poll(() => page.getByTestId('advisory-row').elements().length)
    .toBe(1);
  const top = (id: string) =>
    page.getByTestId(id).element().getBoundingClientRect().top;
  expect(top('report-row')).toBeLessThan(top('code-alert-row'));
  expect(top('code-alert-row')).toBeLessThan(top('advisory-row'));
});

test('no findings, no code scanning section', async () => {
  await openWith([], { advisories: 1 });

  await expect
    .poll(() => page.getByTestId('advisory-row').elements().length)
    .toBe(1);
  expect(page.getByTestId('code-alert-row').elements().length).toBe(0);
});

test('a findings-only dialog makes no advisory read', async () => {
  await openWith([finding(1), finding(2)]);

  await expect
    .poll(() => page.getByTestId('code-alert-row').elements().length)
    .toBe(2);
  await new Promise((r) => setTimeout(r, 50));
  expect(reads).toBe(0);
  const text = page.getByTestId('advisories-dialog').element().textContent;
  expect(text).not.toContain('Loading');
  expect(text).not.toContain("Couldn't load");
  expect(page.getByTestId('advisories-refresh').elements().length).toBe(0);
});

test('the findings follow the page: one fixed and one found while it is open', async () => {
  const screen = await openWith([finding(1)]);
  screen.component.follow([], [], [], [finding(2, { rule: 'Other rule' })]);
  await expect
    .poll(() => page.getByTestId('code-alert-row').element().textContent)
    .toContain('Other rule');
  screen.component.follow([], [], [], []);
  await expect
    .poll(() => page.getByTestId('code-alert-row').elements().length)
    .toBe(0);
});

test('the findings section passes axe', async () => {
  await openWith([finding(1)], { advisories: 1 });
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
