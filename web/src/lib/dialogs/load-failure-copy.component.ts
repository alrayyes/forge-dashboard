import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../../.storybook/mock-feed';
import { mockFetch } from '../../../.storybook/mock-fetch';
import { setAppVersion } from '../data/app-version';
import { detailsCache } from '../data/details-cache';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../data/forges';
import type { Check } from '../data/pipeline-checks';
import { branchPill, branchPillModel } from '../main-branches';
import { pipelineTarget } from '../pipeline-target';
import { dialogAxe } from './dialog-axe';
import PipelineDialog from './PipelineDialog.svelte';
import PullRequestDetailsDialog from './PullRequestDetailsDialog.svelte';

// When a dialog can't load, a Copy button sits beside Retry and puts the error
// line and what was asked for on the clipboard as plain text. The text itself
// is LoadFailureActions.component.ts's to pin; this proves the pipeline and
// details dialogs have the button, copy, say so, fall back where the clipboard
// is refused, and leave Retry and its focus alone. Moved from
// tests/load-failure-copy.spec.ts (#5931).

const REPO = 'alrayyes/forge-dashboard';

const dialogEl = () => document.querySelector('dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialogEl);
let restore: () => void = () => {};

beforeEach(async () => {
  detailsCache.clear();
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
  ]);
  await page.viewport(1280, 900);
});

afterEach(async () => {
  dialogEl()?.close();
  restore();
  restore = () => {};
  axeFor.reset();
  resetForgeCapabilities();
  setAppVersion(undefined);
  vi.unstubAllGlobals();
  sessionStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  await page.viewport(1280, 720);
});

const copyButton = () =>
  page.getByRole('button', { name: 'Copy error details' });

// The pipeline dialog of pull request #42, its checks failing to load.
async function failToLoad() {
  setAppVersion('16.17.0');
  let attempts = 0;
  restore = mockFeed(() => {
    attempts++;
    return { error: `github: GET /repos/${REPO}: Not Found` };
  }, [
    {
      match: /\/api\/v1\/pull-requests\/checks\?/,
      status: 404,
      body: { error: 'no read of these checks is good' },
    },
  ]);
  const screen = await render(PipelineDialog);
  screen.component.open({
    ...pipelineTarget({ forge: 'github', fullName: REPO, number: 42 }),
    pill: (checks: Check[]) =>
      branchPillModel(
        branchPill(
          {
            status: 'none',
            checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
            failingJobs: [],
            runs: [],
          } as never,
          checks,
        ),
        false,
      ),
  });
  await expect.element(copyButton()).toBeVisible();
  return () => attempts;
}

for (const width of [390, 1280]) {
  for (const scheme of ['light', 'dark']) {
    test(`Copy sits beside Retry and is accessible at ${width}px, ${scheme}`, async () => {
      document.documentElement.setAttribute('data-theme', scheme);
      await page.viewport(width, 900);
      await failToLoad();

      await expect
        .element(page.getByRole('button', { name: 'Retry' }))
        .toBeVisible();
      expect(
        copyButton().element().getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(44);
      expect(copyButton().element().textContent?.trim()).toBe(
        'Copy error details',
      );
      expect(await axeFor.clean()).toEqual([]);
      expect(await axeFor.contrastClean()).toEqual([]);
    });
  }
}

test('Copy puts the error and what was asked for on the clipboard', async () => {
  await commands.allowClipboard();
  await failToLoad();

  await copyButton().click();

  await expect
    .poll(() =>
      page
        .getByRole('button', { name: 'Copied error details' })
        .query()
        ?.textContent?.trim(),
    )
    .toBe('Copied');
  const lines = (await navigator.clipboard.readText()).split('\n');
  expect(lines[0]).toContain("Couldn't load pipeline checks");
  expect(lines.slice(1, -1)).toEqual([
    'Forge: GitHub',
    `Repository: ${REPO}`,
    'Pull request: #42',
    'App version: 16.17.0',
  ]);
  // The instant itself is pinned in the unit and component tests (#7470).
  expect(lines.at(-1)).toMatch(/^Time: \d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
  await expect
    .poll(
      () =>
        [...dialogEl().querySelectorAll('[role="status"]')].at(-1)?.textContent,
    )
    .toBe('Copied the error details to the clipboard.');
  await expect
    .poll(() => copyButton().query()?.textContent?.trim(), { timeout: 5000 })
    .toBe('Copy error details');
  // The pressed button keeps focus through the change.
  await expect.element(copyButton()).toHaveFocus();
});

test('a refused clipboard selects the text instead', async () => {
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: { writeText: () => Promise.reject(new Error('denied')) },
  });
  await failToLoad();

  await copyButton().click();

  const box = page.getByRole('textbox', { name: 'Error details' });
  await expect.element(box).toHaveFocus();
  const el = box.element() as HTMLTextAreaElement;
  expect(el.value).toMatch(/Repository: alrayyes\/forge-dashboard/);
  expect(el.selectionEnd - el.selectionStart).toBeGreaterThan(0);
  expect(await axeFor.clean()).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

test('Retry reads again and focus is on it once the read fails again', async () => {
  const attempts = await failToLoad();
  const before = attempts();
  const retry = page.getByRole('button', { name: 'Retry' });
  (retry.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');

  await expect.poll(attempts).toBeGreaterThan(before);
  await expect.element(retry).toHaveFocus();
});

test('the details dialog gets the same Copy, and Try again keeps focus', async () => {
  await commands.allowClipboard();
  let reads = 0;
  restore = mockFetch([
    {
      match: /\/api\/v1\/pull-requests\/details/,
      status: 404,
      body: { error: 'lookup git.example.com: no such host' },
      onCall: () => {
        reads++;
      },
    },
  ]);
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(
    {
      forge: 'github',
      repo: REPO,
      title: 'Add structured logging',
      url: 'https://example.com/42',
      subject: 'pull-request',
      number: 42,
      kind: 'regular',
    },
    'none',
  );
  await expect
    .element(page.getByRole('dialog', { name: /^Pull request details/ }))
    .toBeVisible();
  await expect.element(copyButton()).toBeVisible();
  expect(
    copyButton().element().getBoundingClientRect().height,
  ).toBeGreaterThanOrEqual(44);

  await copyButton().click();

  await expect
    .element(page.getByRole('button', { name: 'Copied error details' }))
    .toBeVisible();
  const text = await navigator.clipboard.readText();
  expect(text).toContain(`Repository: ${REPO}`);
  expect(text).toContain('Pull request: #42');
  expect(text).not.toContain('git.example.com');
  expect(await axeFor.clean()).toEqual([]);

  const again = page.getByRole('button', { name: 'Try again' });
  const before = reads;
  (again.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect.element(again).toHaveFocus();
  expect(await axeFor.contrastClean()).toEqual([]);
});
