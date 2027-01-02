import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dialogAxe } from '../../dialogs/dialog-axe';
import { renderMarkdown } from '../../ui/markdown.js';
import AdvisoriesDialog from './AdvisoriesDialog.svelte';

// A description whose renderer fails says so and can be tried again, rather
// than saying it is loading for good.
// https://github.com/alrayyes/forge-dashboard/issues/9179

vi.mock('../../ui/markdown.js', async (original) => {
  const real = await original<typeof import('../../ui/markdown.js')>();
  return { ...real, renderMarkdown: vi.fn(real.renderMarkdown) };
});

const chunkGone = () =>
  Promise.reject(
    new TypeError('Failed to fetch dynamically imported module: x'),
  );

const advisory = (description?: string) => ({
  number: 1,
  state: 'open',
  severity: 'high',
  summary: 'A flaw in a dependency',
  package: 'pkg',
  description,
});

const realFetch = window.fetch;

async function openAdvisory(description?: string) {
  window.fetch = (async () =>
    new Response(
      JSON.stringify({
        state: 'known',
        url: 'https://example.com/acme/api/security',
        readAt: new Date().toISOString(),
        advisories: [advisory(description)],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as unknown as typeof fetch;
  const screen = await render(AdvisoriesDialog);
  screen.component.open({
    forge: 'alpha',
    fullName: 'acme/api',
    advisories: { state: 'known', count: 1, highest: 'high' },
  });
  await userEvent.click(page.getByTestId('advisory-row'));
}

const axeFor = dialogAxe(
  () => page.getByTestId('advisories-dialog').element() as HTMLDialogElement,
);

const loading = () => page.getByText('Loading the description…');
const failed = () => page.getByText("Couldn't show the description.");
const retry = () => page.getByRole('button', { name: 'Try again' });

beforeEach(() => {
  document.documentElement.setAttribute('data-theme', 'light');
  vi.mocked(renderMarkdown).mockClear();
});

afterEach(() => {
  axeFor.reset();
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.documentElement.removeAttribute('data-theme');
});

test('a renderer that fails is reported, not left loading', async () => {
  vi.mocked(renderMarkdown).mockImplementationOnce(chunkGone);
  await openAdvisory('Some **bold** words.');

  await expect.element(page.getByRole('alert')).toBeVisible();
  await expect.element(failed()).toBeVisible();
  expect(loading().elements()).toHaveLength(0);
  expect(await axeFor.clean()).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

test('Try again renders the description once the renderer loads', async () => {
  vi.mocked(renderMarkdown).mockImplementationOnce(chunkGone);
  await openAdvisory('Some **bold** words.');

  await userEvent.click(retry());

  await expect.element(page.getByText('bold')).toBeVisible();
  expect(failed().elements()).toHaveLength(0);
  // The button is gone: focus goes to what replaced it.
  await expect
    .poll(() => document.activeElement?.classList.contains('adv-description'))
    .toBe(true);
});

test('a try that fails again keeps the keyboard on Try again', async () => {
  vi.mocked(renderMarkdown)
    .mockImplementationOnce(chunkGone)
    .mockImplementationOnce(chunkGone);
  await openAdvisory('Some words.');

  await userEvent.click(retry());

  await expect.poll(() => vi.mocked(renderMarkdown).mock.calls.length).toBe(2);
  await expect.element(retry()).toHaveFocus();
});

test('a second failed try keeps the keyboard on Try again too', async () => {
  vi.mocked(renderMarkdown)
    .mockImplementationOnce(chunkGone)
    .mockImplementationOnce(chunkGone)
    .mockImplementationOnce(chunkGone);
  await openAdvisory('Some words.');

  for (const calls of [2, 3]) {
    await userEvent.click(retry());
    await expect
      .poll(() => vi.mocked(renderMarkdown).mock.calls.length)
      .toBe(calls);
    await expect.element(retry()).toHaveFocus();
  }
});

test('opening the advisory again tries again', async () => {
  vi.mocked(renderMarkdown).mockImplementationOnce(chunkGone);
  await openAdvisory('Some **bold** words.');
  await expect.element(failed()).toBeVisible();

  await userEvent.click(page.getByTestId('advisory-back'));
  await userEvent.click(page.getByTestId('advisory-row'));

  await expect.element(page.getByText('bold')).toBeVisible();
});

test.each([
  ['no description', undefined],
  ['a description that draws nothing', '<!-- only a comment -->'],
])('%s shows neither loading nor an error', async (_, description) => {
  await openAdvisory(description);

  await expect.element(page.getByTestId('advisory-detail')).toBeVisible();
  await expect.poll(() => loading().elements().length).toBe(0);
  expect(failed().elements()).toHaveLength(0);
});
