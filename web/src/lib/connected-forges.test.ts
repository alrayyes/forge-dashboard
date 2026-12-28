/// <reference types="bun" />
// A forge's rows can reach the page before the server has a health entry for
// it, so its mark comes from the connected forges too.
// https://github.com/alrayyes/forge-dashboard/issues/8921
import { beforeEach, describe, expect, test } from 'bun:test';
import {
  createSnapshotPage,
  type SnapshotPageDeps,
} from './data/snapshot-page';
import {
  forgeBrandMarkOf,
  forgeLabelOf,
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './forges';

const { resetDashboardRead, settleDashboardRead } = await import(
  './dashboard-read.svelte'
);

const forgejo = {
  forge: 'forgejo',
  capabilities: { label: 'Forgejo', brandMark: 'forgejo' },
};
const github = {
  forge: 'github',
  capabilities: { label: 'GitHub', brandMark: 'github' },
};
// Just after a restart: both connected, one read so far.
const early = { forges: [forgejo], connectedForges: [forgejo, github] };

describe('a connected forge with no health entry yet (#8921)', () => {
  beforeEach(() => {
    resetForgeCapabilities();
    resetDashboardRead();
  });

  test("the layout's read teaches its mark and name", () => {
    settleDashboardRead({ ...early, firstRefreshDone: false });
    expect(forgeBrandMarkOf('github')).toBe('github');
    expect(forgeLabelOf('github')).toBe('GitHub');
  });

  test("the snapshot page's read teaches them before drawing", () => {
    const nothing = () => {};
    const page = createSnapshotPage({
      registerForgeCapabilities,
      followReadInterval: nothing,
      refreshForgePills: nothing,
      showHealth: nothing,
    } as unknown as SnapshotPageDeps);
    page.forgesSent(early as never);
    expect(forgeBrandMarkOf('github')).toBe('github');
  });
});
