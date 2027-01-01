import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { CodeScanningAlert } from '#lib/data/code-scanning-alerts.js';
import type { SecretAlert } from '#lib/data/secret-alerts.js';
import type { VulnerabilityReport } from '#lib/data/vulnerability-reports.js';
import { dialogAxe } from '../../dialogs/dialog-axe';
import AdvisoriesDialog from './AdvisoriesDialog.svelte';

// The alerts dialog lists every kind of alert in one list, the most urgent
// first, and one "Show" group narrows it (#8044).

const REPO = 'acme/app';
const createdAt = new Date(Date.now() - 3 * 86_400_000).toISOString();
const base = { forge: 'github' as const, fullName: REPO, createdAt };

const secret: SecretAlert = {
  ...base,
  number: 7,
  secretType: 'Example API Token',
  validity: 'active',
  url: 'https://example.com/s/7',
};
const report: VulnerabilityReport = {
  ...base,
  id: 'GHSA-1',
  title: 'Crafted file name escapes the export folder',
  severity: 'high',
  url: 'https://example.com/r/1',
};
const finding: CodeScanningAlert = {
  ...base,
  number: 3,
  rule: 'Database query built from user input',
  severity: 'high',
  url: 'https://example.com/c/3',
};

const realFetch = window.fetch;
let answer: () => Promise<Response>;
const advisories = (...severities: string[]) =>
  Promise.resolve(
    new Response(
      JSON.stringify({
        state: 'known',
        url: 'https://example.com/a',
        readAt: new Date().toISOString(),
        advisories: severities.map((severity, i) => ({
          number: i + 1,
          state: 'open',
          severity,
          summary: `Flaw ${i + 1}`,
          package: 'pkg',
          ecosystem: 'npm',
          openedAt: createdAt,
        })),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
  );

const axeFor = dialogAxe(
  () => page.getByTestId('advisories-dialog').element() as HTMLDialogElement,
);

async function open(
  others: {
    secrets?: SecretAlert[];
    reports?: VulnerabilityReport[];
    codeAlerts?: CodeScanningAlert[];
  } = {
    secrets: [secret],
    reports: [report],
    codeAlerts: [finding],
  },
) {
  const screen = await render(AdvisoriesDialog);
  screen.component.open({
    forge: 'github',
    fullName: REPO,
    branch: 'main',
    advisories: {
      state: 'known',
      count: 2,
      highest: 'critical',
      url: 'u',
    } as never,
    ...others,
  });
  await expect.element(page.getByTestId('advisories-dialog')).toBeVisible();
  return screen;
}

const KINDS = [
  'secret-alert-row',
  'report-row',
  'code-alert-row',
  'advisory-row',
];
const order = () =>
  [...document.querySelectorAll<HTMLElement>('.adv-list [data-testid]')]
    .map((e) => e.dataset.testid as string)
    .filter((id) => KINDS.includes(id));
const pill = (key: string) => page.getByTestId(`advisory-filter-${key}`);
const count = (key: string) =>
  pill(key).element().querySelector('.filter-pill-count')?.textContent;

beforeEach(() => {
  answer = () => advisories('critical', 'high');
  window.fetch = (() => answer()) as unknown as typeof fetch;
  document.documentElement.setAttribute('data-theme', 'light');
});

afterEach(() => {
  axeFor.reset();
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.documentElement.removeAttribute('data-theme');
});

test('one list holds every kind of alert, the most urgent first', async () => {
  await open();

  await expect
    .poll(order)
    .toEqual([
      'secret-alert-row',
      'advisory-row',
      'report-row',
      'code-alert-row',
      'advisory-row',
    ]);
  expect(document.querySelectorAll('.adv-body ul')).toHaveLength(1);
  expect(page.getByTestId('advisories-dialog').element().textContent).toContain(
    'Most urgent first',
  );
});

test('the Show group offers each kind and severity that has an alert', async () => {
  await open();

  await expect
    .element(page.getByRole('radiogroup', { name: 'Show', exact: true }))
    .toBeVisible();
  await expect.poll(() => count('high')).toBe('3');
  expect(count('leaked')).toBe('1');
  expect(count('reported')).toBe('1');
  expect(count('critical')).toBe('1');
  expect(pill('medium').elements()).toHaveLength(0);

  await pill('leaked').click();
  await expect.poll(order).toEqual(['secret-alert-row']);
  await pill('reported').click();
  await expect.poll(order).toEqual(['report-row']);
  await pill('high').click();
  await expect
    .poll(order)
    .toEqual(['report-row', 'code-alert-row', 'advisory-row']);
});

test('a choice whose last alert goes falls back to all of them', async () => {
  const screen = await open();
  await expect.poll(order).toHaveLength(5);
  await pill('leaked').click();

  screen.component.follow([], []);

  await expect.poll(order).toHaveLength(4);
  await expect.element(pill('all')).toHaveAttribute('aria-checked', 'true');
});

test('the alerts the page holds stay listed when the advisories cannot be read', async () => {
  answer = () => Promise.resolve(new Response('no', { status: 500 }));
  await open();

  await expect.element(page.getByRole('alert')).toBeVisible();
  expect(order()).toEqual(['secret-alert-row', 'report-row', 'code-alert-row']);
});

test('a dialog with no advisories to read still offers the filter', async () => {
  await open({ secrets: [secret], codeAlerts: [finding] });
  await expect.poll(order).toHaveLength(4);
});

test('the merged list passes axe', async () => {
  await open();
  await expect.poll(order).toHaveLength(5);
  expect(
    await axeFor.clean(document.body, ['wcag2a', 'wcag2aa', 'wcag21aa']),
  ).toEqual([]);
});
