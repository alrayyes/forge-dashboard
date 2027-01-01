import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../../.storybook/mock-feed';
import PipelineDialog from './PipelineDialog.svelte';

// The cancel list is fetched on the press, so a deploy can take its file away
// under an open page.
const gate = vi.hoisted(() => {
  let fail: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    fail = resolve;
  });
  return { held, fail: () => fail() };
});

vi.mock('./CancelRunPicker.svelte', async () => {
  await gate.held;
  throw new Error('Failed to fetch dynamically imported module');
});

let restore: () => void = () => {};

afterEach(() => {
  restore();
  document.querySelector('dialog')?.close();
});

async function mount() {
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
  const open = () =>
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
  open();
  return open;
}

const press = () => page.getByRole('button', { name: 'Cancel run…' }).click();

// First in the file: the list is still loading only until the gate opens.
test('a list that fails to load for an earlier visit is not reported in the next', async () => {
  const open = await mount();
  await press();
  await page.getByRole('button', { name: 'Close pipeline checks' }).click();
  open();
  await expect
    .element(page.getByRole('button', { name: 'Cancel run…' }))
    .toBeVisible();

  gate.fail();
  await new Promise((resolve) => setTimeout(resolve, 300));

  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
});

test('says so when the cancel list cannot be loaded', async () => {
  await mount();

  await press();

  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent("Couldn't open the list. Reload the page.");
});
