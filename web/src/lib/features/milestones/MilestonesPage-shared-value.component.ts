import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../data/forges';
import { ready, server } from '../../data/milestones-page-fixture';
import MilestonesPage from './MilestonesPage.svelte';

// A group with nothing picked shows the value all its results share (#8585).

const realFetch = window.fetch;

beforeEach(() => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub', brandMark: 'github' } },
    {
      forge: 'forgejo',
      capabilities: { label: 'Forgejo', brandMark: 'forgejo' },
    },
  ] as never);
});
afterEach(() => {
  resetForgeCapabilities();
  window.fetch = realFetch;
  document.body.replaceChildren();
});

const group = (name: string) => page.getByRole('radiogroup', { name });
const radio = (of: string, name: RegExp) =>
  group(of).getByRole('radio', { name });

async function open() {
  window.fetch = server();
  await page.viewport(1280, 900);
  await render(MilestonesPage);
  await expect.element(ready()).toBeVisible();
}

test('shows the one forge the results are on in place of All', async () => {
  await open();
  await expect.element(radio('Forge', /^All/)).toBeChecked();

  await userEvent.click(radio('Due', /^Overdue/));
  await expect.element(radio('Forge', /^GitHub/)).toBeChecked();
  await expect.element(radio('Forge', /^All/)).not.toBeInTheDocument();

  // Pressing what is only shown picks nothing.
  await userEvent.click(radio('Forge', /^GitHub/));
  await userEvent.click(radio('Due', /^Any/));
  await expect.element(radio('Forge', /^All/)).toBeChecked();
});

test('shows the one due value the results share in place of Any', async () => {
  await open();
  await expect.element(radio('Due', /^Any/)).toBeChecked();

  await userEvent.click(radio('Forge', /^Forgejo/));
  await expect.element(radio('Due', /^No due date/)).toBeChecked();
  await expect.element(radio('Due', /^Any/)).not.toBeInTheDocument();

  await userEvent.click(radio('Forge', /^All/));
  await expect.element(radio('Due', /^Any/)).toBeChecked();
});
