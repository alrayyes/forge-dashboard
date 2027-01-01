/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { NavCounts, ServerCounts } from '../nav-counts.svelte';
import { nextNavCounts } from '../nav-counts-next';
import { navLinkShown, releasesLinkShown } from './nav-link-shown';

// A page with nothing to show leaves the navigation (#1228), a page whose count
// is not known yet is not drawn either (#4276), and the page you are on keeps
// its own link (#1415). Releases is the exception: once its count is known the
// link stays, at zero too (#8066).

// One part of the server's counts, as the contract has it.
const count = (total: number, failed = 0) => ({
  total,
  failed,
  running: 0,
  queued: 0,
  passed: 0,
  cancelled: 0,
  noChecks: 0,
  awaitingApproval: 0,
  behindBase: 0,
  inConflict: 0,
});

describe('navLinkShown', () => {
  test('a count that is not known yet is not drawn', () => {
    expect(navLinkShown(null, false)).toBe(false);
  });

  test('a count of zero is not drawn', () => {
    expect(navLinkShown({ total: 0, failed: 0 }, false)).toBe(false);
  });

  test('a count above zero is drawn, whatever failed', () => {
    expect(navLinkShown({ total: 1, failed: 0 }, false)).toBe(true);
    expect(navLinkShown({ total: 4, failed: 4 }, false)).toBe(true);
  });

  test('the page you are on keeps its link at zero and while its count is unknown', () => {
    expect(navLinkShown({ total: 0, failed: 0 }, true)).toBe(true);
    expect(navLinkShown(null, true)).toBe(true);
  });
});

describe('releasesLinkShown', () => {
  test('a count that is not known yet is not drawn', () => {
    expect(releasesLinkShown(null, false)).toBe(false);
  });

  test('a known count is drawn at zero and above', () => {
    expect(releasesLinkShown({ total: 0, failed: 0 }, false)).toBe(true);
    expect(releasesLinkShown({ total: 2, failed: 1 }, false)).toBe(true);
  });

  test('the page you are on keeps its link while its count is unknown', () => {
    expect(releasesLinkShown(null, true)).toBe(true);
  });
});

// The two rules together: what is drawn after a snapshot that says nothing
// about the counts (#4276, #4318).
describe('a snapshot with no countsByKind', () => {
  const raw: ServerCounts = {
    regular: count(3),
    issues: { total: 0 },
    release: count(0),
    dependency: count(2),
    leakedSecrets: 0,
  };
  const drawn = (counts: NavCounts | null) => ({
    pulls: navLinkShown(counts?.pullRequests ?? null, false),
    issues: navLinkShown(counts?.issues ?? null, false),
    releases: releasesLinkShown(counts?.releases ?? null, false),
    bots: navLinkShown(counts?.bots ?? null, false),
  });

  test('draws no count link when none was ever known', () => {
    const after = nextNavCounts(null, undefined, true, [], null);
    expect(drawn(after)).toEqual({
      pulls: false,
      issues: false,
      releases: false,
      bots: false,
    });
  });

  test('keeps the links already drawn, and still leaves out the ones at zero', () => {
    const known = nextNavCounts(null, raw, true, [], null);
    const after = nextNavCounts(known, undefined, true, [], null);
    expect(drawn(after)).toEqual({
      pulls: true,
      issues: false,
      releases: true,
      bots: true,
    });
  });
});
