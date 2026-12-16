import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Page from './+page.svelte';

test('an old address draws its replacements as links', async () => {
  const screen = await render(Page, {
    params: { slug: 'old-page' },
    data: {
      kind: 'moved',
      title: 'Old page',
      replacements: [
        { slug: 'a', title: 'First task', description: 'x', group: 'merge' },
      ],
    },
  });

  await expect
    .element(screen.getByRole('heading', { name: 'Old page' }))
    .toBeVisible();
  expect(screen.container.textContent).toContain(
    'This page is now split into shorter ones.',
  );
  await expect
    .element(screen.getByRole('link', { name: 'First task' }))
    .toHaveAttribute('href', '/help/a');
});
