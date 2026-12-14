import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import AppHeldAutoMergeSection from './AppHeldAutoMergeSection.svelte';
import { appHeldAutoMergeCopy } from './forge-copy.js';
import {
  forgesManagedBy,
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './forges.js';

afterEach(resetForgeCapabilities);

// One card per forge whose auto-merge this app holds, taken from the copy.
test('shows a card for each forge whose auto-merge the app holds', async () => {
  registerForgeCapabilities([
    { forge: 'forgejo', capabilities: { autoMergeManager: 'app' } },
    { forge: 'github', capabilities: { autoMergeManager: 'forge' } },
  ]);
  const forges = forgesManagedBy('app');
  expect(forges).toEqual(['forgejo']);
  await render(AppHeldAutoMergeSection);
  for (const forge of forges) {
    const copy = appHeldAutoMergeCopy(forge);
    await expect
      .element(page.getByRole('heading', { name: copy.heading }))
      .toBeVisible();
    await expect.element(page.getByText(copy.intro)).toBeVisible();
  }
});
