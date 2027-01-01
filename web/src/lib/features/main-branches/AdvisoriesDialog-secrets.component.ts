import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { SecretAlert } from '#lib/data/secret-alerts.js';
import { dialogAxe } from '../../dialogs/dialog-axe';
import AdvisoriesDialog from './AdvisoriesDialog.svelte';

// The repository's alerts dialog lists its leaked secrets first, above the
// dependency advisories, and never shows a secret.

const REPO = 'acme/app';
const URL_OF = `https://example.com/${REPO}/security/dependabot`;

const secret = (
  number: number,
  over: Partial<SecretAlert> = {},
): SecretAlert => ({
  forge: 'github',
  fullName: REPO,
  number,
  secretType: 'Example API Token',
  validity: 'active',
  createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  url: `https://example.com/${REPO}/security/secret-scanning/${number}`,
  ...over,
});

const advisories = (n: number) => ({
  state: 'known',
  url: URL_OF,
  readAt: new Date().toISOString(),
  advisories: Array.from({ length: n }, (_, i) => ({
    number: i + 1,
    state: 'open',
    severity: 'high',
    summary: `Flaw ${i + 1}`,
    package: 'pkg',
    ecosystem: 'npm',
    openedAt: new Date().toISOString(),
    url: `${URL_OF}/${i + 1}`,
  })),
});

const realFetch = window.fetch;
const serve = (n: number) => {
  window.fetch = (() =>
    Promise.resolve(
      new Response(JSON.stringify(advisories(n)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )) as unknown as typeof fetch;
};

const axeFor = dialogAxe(
  () => page.getByTestId('advisories-dialog').element() as HTMLDialogElement,
);

// The row's own count is what the pill drew: with none, the dialog has no
// advisories to read and holds only the secrets.
const rowOf = (n: number) =>
  n > 0
    ? ({ state: 'known', count: n, highest: 'high', url: URL_OF } as never)
    : undefined;

async function openWith(secrets: SecretAlert[], n: number) {
  serve(n);
  const screen = await render(AdvisoriesDialog);
  screen.component.open({
    forge: 'github',
    fullName: REPO,
    branch: 'main',
    advisories: rowOf(n),
    secrets,
  });
  await expect.element(page.getByTestId('advisories-dialog')).toBeVisible();
  return screen;
}

beforeEach(() => {
  document.documentElement.setAttribute('data-theme', 'light');
});

afterEach(() => {
  axeFor.reset();
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.documentElement.removeAttribute('data-theme');
});

test('the dialog is titled Security alerts', async () => {
  await openWith([], 1);
  await expect
    .element(page.getByRole('heading', { name: 'Security alerts' }))
    .toBeVisible();
});

test('leaked secrets come first, with the words and a link, and no secret', async () => {
  await openWith([secret(7), secret(8, { validity: 'inactive' })], 2);

  const rows = page.getByTestId('secret-alert-row');
  await expect.poll(() => rows.elements().length).toBe(2);
  const first = rows.nth(0);
  await expect
    .poll(() => first.element().textContent)
    .toContain('Leaked secret');
  await expect
    .poll(() => first.element().textContent)
    .toContain('Example API Token');
  await expect
    .poll(() => first.element().textContent)
    .toContain('It still works');
  await expect
    .poll(() => rows.nth(1).element().textContent)
    .toContain('no longer works');
  const link = first.getByRole('link');
  await expect.element(link).toHaveAttribute('href', secret(7).url);
  await expect
    .poll(() => page.getByTestId('advisory-row').elements().length)
    .toBe(2);
  // The secrets sit above the advisories.
  const secrets = rows.nth(0).element().getBoundingClientRect().top;
  const adv = page
    .getByTestId('advisory-row')
    .nth(0)
    .element()
    .getBoundingClientRect().top;
  expect(secrets).toBeLessThan(adv);
});

test('a repository with a secret and no advisories still shows the secret', async () => {
  await openWith([secret(7)], 0);

  await expect.element(page.getByTestId('secret-alert-row')).toBeVisible();
});

test('no secrets, no secrets section', async () => {
  await openWith([], 1);

  await expect
    .poll(() => page.getByTestId('advisory-row').elements().length)
    .toBe(1);
  expect(page.getByTestId('secret-alert-row').elements().length).toBe(0);
});

test('the secrets section passes axe', async () => {
  await openWith([secret(7)], 1);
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

// A repository with a secret and no advisories makes no advisory read at all:
// the page already holds the secrets, and nothing may say "loading" or "couldn't
// load" beside them.
test('a secret-only dialog makes no advisory read', async () => {
  let reads = 0;
  window.fetch = (() => {
    reads++;
    return Promise.resolve(new Response('{}', { status: 500 }));
  }) as unknown as typeof fetch;
  const screen = await render(AdvisoriesDialog);
  screen.component.open({
    forge: 'github',
    fullName: REPO,
    branch: 'main',
    secrets: [secret(7)],
  });
  await expect.element(page.getByTestId('secret-alert-row')).toBeVisible();
  await new Promise((r) => setTimeout(r, 50));
  expect(reads).toBe(0);
  const text = page.getByTestId('advisories-dialog').element().textContent;
  expect(text).not.toContain("Couldn't load");
  expect(text).not.toContain('Loading advisories');
  expect(text).not.toContain('Try again');
  expect(page.getByTestId('advisories-refresh').elements().length).toBe(0);
});

test('a secret-only dialog shows no loading text while a read would hang', async () => {
  window.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;
  const screen = await render(AdvisoriesDialog);
  screen.component.open({
    forge: 'github',
    fullName: REPO,
    branch: 'main',
    secrets: [secret(7)],
  });
  await expect.element(page.getByTestId('secret-alert-row')).toBeVisible();
  expect(
    page.getByTestId('advisories-dialog').element().textContent,
  ).not.toContain('Loading');
});

test('the secrets follow the page: one closed and one added while it is open', async () => {
  const screen = await openWith([secret(7)], 0);
  screen.component.follow([], [secret(8, { secretType: 'Other Token' })]);
  await expect
    .poll(() => page.getByTestId('secret-alert-row').element().textContent)
    .toContain('Other Token');
  screen.component.follow([], []);
  await expect
    .poll(() => page.getByTestId('secret-alert-row').elements().length)
    .toBe(0);
});
