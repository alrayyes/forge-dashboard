import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Outline from './Outline.svelte';

test('draws nothing for a page with no headings', async () => {
  const screen = await render(Outline, { headings: [] });

  expect(screen.container.querySelector('nav, details, p')).toBeNull();
});

test('draws nothing when only deeper headings are left', async () => {
  const screen = await render(Outline, {
    headings: [{ id: 'x', level: 4, text: 'Deep' }],
  });

  expect(screen.container.querySelector('nav, details, p')).toBeNull();
});

test('lists the headings of a page that has some', async () => {
  const screen = await render(Outline, {
    headings: [{ id: 'a', level: 2, text: 'First' }],
  });

  expect(screen.container.querySelectorAll('a[href="#a"]')).toHaveLength(2);
});
