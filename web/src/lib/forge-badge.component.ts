import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { resetForgeCapabilities } from './data/forges.js';
import { teachShippedForges } from './data/forges-fixture.js';
import ForgeBadge from './ForgeBadge.svelte';

afterEach(resetForgeCapabilities);

const badge = () => document.querySelector('.forge-badge') as HTMLElement;

test("a badge draws its forge's mark where the dot was (#8510)", async () => {
  teachShippedForges();
  await render(ForgeBadge, { forge: 'github' });
  const mark = badge().querySelector('svg.forge-mark');
  expect(mark?.getAttribute('aria-hidden')).toBe('true');
  expect(badge().querySelector('.dot')).toBeNull();
  expect(badge().textContent?.trim()).toBe('GitHub');
});

test('a forge with no drawing keeps the dot (#8510)', async () => {
  await render(ForgeBadge, { forge: 'nowhere' });
  expect(badge().querySelector('.dot')).not.toBeNull();
  expect(badge().querySelector('svg')).toBeNull();
});
