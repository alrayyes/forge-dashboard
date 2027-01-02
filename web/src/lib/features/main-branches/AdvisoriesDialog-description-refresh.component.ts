import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { renderMarkdown } from '../../ui/markdown.js';
import AdvisoriesDialog from './AdvisoriesDialog.svelte';

// An open advisory follows a description that a list refresh adds or changes.
// https://github.com/alrayyes/forge-dashboard/issues/9189

vi.mock('../../ui/markdown.js', async (original) => {
  const real = await original<typeof import('../../ui/markdown.js')>();
  return { ...real, renderMarkdown: vi.fn(real.renderMarkdown) };
});

const realFetch = window.fetch;
let description: string | undefined;
let count = 1;
let reads = 0;
let screen: Awaited<ReturnType<typeof render<typeof AdvisoriesDialog>>>;

async function openAdvisory(first?: string) {
  description = first;
  reads = 0;
  window.fetch = (async () => {
    reads++;
    return new Response(
      JSON.stringify({
        state: 'known',
        url: 'https://example.com/acme/api/security',
        readAt: new Date().toISOString(),
        advisories: [
          {
            number: 1,
            state: 'open',
            severity: 'high',
            summary: 'A flaw in a dependency',
            package: 'pkg',
            description,
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
  screen = await render(AdvisoriesDialog);
  screen.component.open({
    forge: 'alpha',
    fullName: 'acme/api',
    advisories: { state: 'known', count, highest: 'high' },
  });
  await userEvent.click(page.getByTestId('advisory-row'));
}

// The board says the row moved, so the dialog reads the list again.
function refresh(next?: string) {
  description = next;
  screen.component.follow([
    {
      forge: 'alpha',
      fullName: 'acme/api',
      advisories: { state: 'known', count: ++count, highest: 'high' },
    },
  ]);
}

const box = () => document.querySelector<HTMLElement>('.adv-description');

beforeEach(() => {
  vi.mocked(renderMarkdown).mockClear();
});

afterEach(() => {
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
});

test('a description a refresh adds is shown', async () => {
  await openAdvisory();
  await expect.element(page.getByTestId('advisory-detail')).toBeVisible();

  refresh('Now **described**.');

  await expect.element(page.getByText('described')).toBeVisible();
});

test('a description a refresh changes is shown', async () => {
  await openAdvisory('The old words.');
  await expect.element(page.getByText('The old words.')).toBeVisible();

  refresh('The new words.');

  await expect.element(page.getByText('The new words.')).toBeVisible();
  expect(page.getByText('The old words.').elements()).toHaveLength(0);
});

test('an unchanged description is not rendered again and keeps focus', async () => {
  await openAdvisory('A [link](https://example.com/x) here.');
  const link = page.getByRole('link', { name: 'link' });
  await expect.element(link).toBeVisible();
  (link.element() as HTMLElement).focus();

  // The advisory's row moved, the description did not.
  refresh(description);
  await expect.poll(() => reads).toBe(2);
  await new Promise((done) => setTimeout(done, 100));

  expect(vi.mocked(renderMarkdown).mock.calls.length).toBe(1);
  await expect.element(link).toHaveFocus();
});

test('a refresh leaves focus alone when it was not in the description', async () => {
  await openAdvisory('The old words.');
  await expect.element(page.getByText('The old words.')).toBeVisible();
  (document.activeElement as HTMLElement).blur();
  const before = document.activeElement;

  refresh('The new words.');

  await expect.element(page.getByText('The new words.')).toBeVisible();
  expect(document.activeElement).toBe(before);
});

test('a refresh that leaves a failed description alone does not try it again', async () => {
  vi.mocked(renderMarkdown).mockImplementationOnce(() =>
    Promise.reject(new TypeError('Failed to fetch')),
  );
  await openAdvisory('The old words.');
  const retry = page.getByRole('button', { name: 'Try again' });
  await expect.element(retry).toBeVisible();

  refresh(description);
  await new Promise((done) => setTimeout(done, 100));

  expect(vi.mocked(renderMarkdown).mock.calls.length).toBe(1);
  await expect.element(retry).toBeVisible();
});

test('focus inside a description that changes stays on the description', async () => {
  await openAdvisory('A [link](https://example.com/x) here.');
  const link = page.getByRole('link', { name: 'link' });
  await expect.element(link).toBeVisible();
  (link.element() as HTMLElement).focus();

  refresh('The new words.');

  await expect.element(page.getByText('The new words.')).toBeVisible();
  await expect.poll(() => document.activeElement).toBe(box());
});

test('a description changed while the list is showing is new on reopening', async () => {
  await openAdvisory('The old words.');
  await expect.element(page.getByText('The old words.')).toBeVisible();
  await userEvent.click(page.getByTestId('advisory-back'));

  refresh('The new words.');
  await new Promise((done) => setTimeout(done, 100));
  await userEvent.click(page.getByTestId('advisory-row'));

  await expect.element(page.getByText('The new words.')).toBeVisible();
});

test('a changed description that fails to render does not leave the old text', async () => {
  await openAdvisory('The old words.');
  await expect.element(page.getByText('The old words.')).toBeVisible();
  vi.mocked(renderMarkdown).mockImplementationOnce(() =>
    Promise.reject(new TypeError('Failed to fetch')),
  );

  refresh('The new words.');

  await expect
    .element(page.getByText("Couldn't show the description."))
    .toBeVisible();
  expect(page.getByText('The old words.').elements()).toHaveLength(0);
});

const failRender = () => Promise.reject(new TypeError('Failed to fetch'));
const retryButton = () => page.getByRole('button', { name: 'Try again' });

test('focus on Try again follows the text a refresh brings', async () => {
  vi.mocked(renderMarkdown).mockImplementationOnce(failRender);
  await openAdvisory('The old words.');
  await expect.element(retryButton()).toBeVisible();
  (retryButton().element() as HTMLElement).focus();

  refresh('The new words.');

  await expect.element(page.getByText('The new words.')).toBeVisible();
  await expect.poll(() => document.activeElement).toBe(box());
});

test('focus on a link moves to Try again when the new text fails to render', async () => {
  await openAdvisory('A [link](https://example.com/x) here.');
  const link = page.getByRole('link', { name: 'link' });
  await expect.element(link).toBeVisible();
  (link.element() as HTMLElement).focus();
  vi.mocked(renderMarkdown).mockImplementationOnce(failRender);

  refresh('The new words.');

  await expect.element(retryButton()).toHaveFocus();
});
