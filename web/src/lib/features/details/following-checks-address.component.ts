import { afterEach, expect, test, vi } from 'vitest';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createHeaderParts } from '#lib/ui/drawn-parts.js';
import { createFollowing } from './following.js';

// A tapped approval notice stays in the address until the checks dialog is
// open, so a reload after a failed load opens it (#8706).

const parts = createHeaderParts();
const realAddress = window.location.href;
afterEach(() => {
  parts.destroy();
  history.replaceState(history.state, '', realAddress);
});

const item = {
  forge: 'github',
  repo: 'demo-owner/demo-repo',
  number: 7,
} as PullRequestItem;
const search = '?open=pipeline&pr=github/demo-owner/demo-repo/7';

async function tapped(opened: boolean) {
  history.replaceState(history.state, '', search);
  // A load that fails never settles the opening as done.
  const openChecks = vi.fn(
    () => new Promise<void>((done) => (opened ? done() : undefined)),
  );
  const following = createFollowing({
    dialog: () => undefined,
    dashboard: { repos: new Map(), pulls: [item], issues: [] },
    pullsView: true,
    search,
    openBoard: vi.fn(),
    openChecks,
    leaveBoardDialog: vi.fn(),
    escapeBoard: () => false,
    detailsStatus: vi.fn() as never,
    headerParts: parts,
    linkedCi: vi.fn() as never,
    hidden: { footer: vi.fn(), say: vi.fn() },
    announce: vi.fn(),
    refresh: () => Promise.resolve(),
    locks: {
      proactiveActionLockReason: () => null,
      rateLimitedReason: () => '',
    },
  });
  following.openAddressed([item]);
  await vi.waitFor(() => expect(openChecks).toHaveBeenCalled());
  await Promise.resolve();
  return new URLSearchParams(window.location.search);
}

test('the address is cleared once the checks are open', async () => {
  const params = await tapped(true);

  expect(params.has('pr')).toBe(false);
  expect(params.has('open')).toBe(false);
});

test('the address is kept when the checks did not open', async () => {
  const params = await tapped(false);

  expect(params.get('open')).toBe('pipeline');
  expect(params.has('pr')).toBe(true);
});
