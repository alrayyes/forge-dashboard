import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../.storybook/mock-feed';
import PipelineDialog from './PipelineDialog.svelte';

// The cancel list is fetched on the press, so a deploy can take its file away
// under an open page.
vi.mock('./CancelRunPicker.svelte', () => {
  throw new Error('Failed to fetch dynamically imported module');
});

let restore: () => void = () => {};

afterEach(() => {
  restore();
  document.querySelector('dialog')?.close();
});

test('says so when the cancel list cannot be loaded', async () => {
  restore = mockFeed(
    () => ({
      checks: [
        {
          name: 'lint',
          status: 'in_progress',
          url: 'https://example.com/r/1',
          jobId: 1,
          runId: 7,
          runName: 'ci',
        },
      ],
    }),
    [],
  );
  const screen = await render(PipelineDialog);
  screen.component.open({
    subtitle: 'example/app#1',
    subject: {
      kind: 'pull_request',
      forge: 'github',
      fullName: 'example/app',
      number: 1,
    },
    repo: { forge: 'github', fullName: 'example/app' },
    emptyText: 'none',
    errorText: "Couldn't load the checks",
    cancel: { forge: 'github', fullName: 'example/app', allowed: () => true },
  });

  await page.getByRole('button', { name: 'Cancel run…' }).click();

  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent("Couldn't open the list. Reload the page.");
});
