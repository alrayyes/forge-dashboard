import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import BulkDialogs from './BulkDialogs.svelte';

// The confirms are a chunk of their own (#8830), which a dropped connection or
// a deploy can leave unreachable. The page keeps working, and a press says why
// nothing opened.

vi.mock('./bulk-confirms.js', () => {
  throw new TypeError('Failed to fetch dynamically imported module');
});

const mounted: ReturnType<typeof mount>[] = [];
afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

function draw(view: 'pulls' | 'bots') {
  const el = document.body.appendChild(document.createElement('div'));
  const part = mount(BulkDialogs, { target: el, props: { view } });
  mounted.push(part);
  flushSync();
  return { el, part };
}

const none = () => {};

test('a press on Update all says it could not open', async () => {
  const { el, part } = draw('pulls');
  part.openUpdateAll([], none);
  await expect
    .poll(() => el.querySelector('#update-all-status')?.textContent)
    .toBe("Couldn't open. Reload the page.");
});

test('a press on Rebase all says it could not open', async () => {
  const { el, part } = draw('bots');
  part.openRebaseAll({ eligible: [], lines: [] } as never, none);
  await expect
    .poll(() => el.querySelector('#rebase-all-status')?.textContent)
    .toBe("Couldn't open. Reload the page.");
});
