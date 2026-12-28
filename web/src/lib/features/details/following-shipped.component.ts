import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import type { IssueItem } from '#lib/data/wire.js';
import { createHeaderParts } from '#lib/ui/drawn-parts.js';
import { createFollowing } from './following.js';

// An issue the board does not list has no row to read `shippedIn` from, so
// the pop-up takes it from the details answer (#8393).

const parts = createHeaderParts();
afterEach(() => {
  parts.destroy();
  for (const node of document.body.querySelectorAll('.attr-cluster'))
    node.remove();
});

const release = (tag: string) => ({
  tag,
  name: '',
  url: `https://example.com/demo-owner/demo-repo/releases/tag/${tag}`,
  publishedAt: '2026-01-03T00:00:00Z',
  prerelease: false,
});

const at = { forge: 'github', repo: 'demo-owner/demo-repo', number: 7 };

function setup(issues: Partial<IssueItem>[] = []) {
  const shown: HTMLElement[] = [];
  const dialog = {
    open: vi.fn(),
    setChrome: vi.fn(),
    setHeaderState: vi.fn(),
    setAttributes: vi.fn((attributes?: HTMLElement) => {
      // The real dialog adopts the node; one left off the page is let go.
      if (attributes) {
        document.body.append(attributes);
        shown.push(attributes);
      }
    }),
    close: vi.fn(),
  };
  const following = createFollowing({
    dialog: () => dialog as never,
    dashboard: { repos: new Map(), pulls: [], issues: issues as IssueItem[] },
    pullsView: false,
    search: '',
    openBoard: vi.fn(),
    openChecks: vi.fn(),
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
  following.openIssueDialog(
    { ...at, title: 'Issue 7', url: 'https://example.com/i/7' },
    'details-trigger-7',
  );
  return { following, shown };
}

const pills = (nodes: HTMLElement[]) =>
  nodes.at(-1)?.querySelectorAll('a.shipped-pill') ?? [];

test('an unlisted issue draws the pill once its details name a release', async () => {
  const { following, shown } = setup();
  following.referencesRead([], [release('v1.4.0')]);
  await tick();

  expect(shown).toHaveLength(1);
  await vi.waitFor(() => expect(pills(shown)).toHaveLength(1));
  const [pill] = pills(shown);
  expect(pill?.textContent).toContain('Shipped in v1.4.0');
  expect(pill?.getAttribute('href')).toBe(release('v1.4.0').url);
});

test('an unlisted issue no release names draws no pill and no placeholder', async () => {
  const { following, shown } = setup();
  following.referencesRead([], []);
  following.referencesRead([], undefined);
  await tick();

  expect(shown).toHaveLength(0);
});

test('a listed issue keeps the releases the snapshot says', async () => {
  const { following, shown } = setup([
    { ...at, shippedIn: [release('v1.2.0')] },
  ]);
  following.referencesRead([], [release('v1.4.0')]);
  following.referencesRead([], []);
  await tick();

  // The snapshot's releases stand: nothing was redrawn from the details.
  expect(shown).toHaveLength(0);
});
