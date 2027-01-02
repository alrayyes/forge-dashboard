import { type TabStorage, tabStorage } from './data/tab-storage';
import type { NavCounts } from './nav-counts.svelte';

// Every page is a full page load, so the nav counts start empty on each one
// and the pills would blank until the first snapshot lands. The last known
// counts are kept in this tab and drawn on the first paint. They are a hint:
// the first real answer replaces them, a first refresh still running or a
// failed session clears them, and they are never read from another tab.
export const NAV_COUNTS_HINT_KEY = 'forge-dashboard.nav-counts';

export type HintStorage = TabStorage;

const KEYS = [
  'branches',
  'pullRequests',
  'issues',
  'releases',
  'bots',
] as const;

function isCount(v: unknown): boolean {
  if (typeof v !== 'object' || v === null) return false;
  const c = v as Record<string, unknown>;
  return typeof c.total === 'number' && typeof c.failed === 'number';
}

function isNavCounts(v: unknown): v is NavCounts {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return KEYS.every((k) => isCount(o[k]));
}

// Every storage call may throw: the page then works as before, with no hint.
export function readNavCountsHint(
  storage: HintStorage | undefined = tabStorage(),
): NavCounts | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(NAV_COUNTS_HINT_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    return isNavCounts(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeNavCountsHint(
  counts: NavCounts | null,
  storage: HintStorage | undefined = tabStorage(),
): void {
  if (!storage) return;
  try {
    if (counts) storage.setItem(NAV_COUNTS_HINT_KEY, JSON.stringify(counts));
    else storage.removeItem(NAV_COUNTS_HINT_KEY);
  } catch {
    // The hint just doesn't survive this page.
  }
}

export function clearNavCountsHint(
  storage: HintStorage | undefined = tabStorage(),
): void {
  writeNavCountsHint(null, storage);
}
