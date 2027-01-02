/// <reference types="bun" />
import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import {
  effectiveForge,
  failingFilters,
  filtersAreDefault,
  releaseAllHeld,
} from './filters';

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

// filtersAreDefault also reads the module-wide held picks, so start and leave
// them empty.
beforeEach(() => releaseAllHeld());
afterEach(() => releaseAllHeld());

// A saved forge pick no pill offers reads as All, so it must not filter
// (#4167).
const item = {
  forge: 'github',
  repo: 'a/b',
  title: 't',
  author: 'x',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
} as unknown as Parameters<typeof failingFilters>[0];

test('a forge pick no pill offers does not hide a row', () => {
  expect(failingFilters(item, true, { forge: 'gitea' }, undefined)).toEqual([]);
});

test('a forge pick a pill offers still hides other forges', () => {
  expect(failingFilters(item, true, { forge: 'forgejo' }, undefined)).toEqual([
    'forge',
  ]);
});

// The same rule for the other readers of the pick (#4171).
test('effectiveForge reads an unoffered pick as All', () => {
  expect(effectiveForge('gitea')).toBe('');
  expect(effectiveForge('')).toBe('');
  expect(effectiveForge('forgejo')).toBe('forgejo');
});

test('an unoffered forge pick does not enable Clear filters', () => {
  const page = {
    pullsView: true,
    settingsHideDependencyDashboard: false,
    settingsIgnoreTitles: false,
  };
  const state = (forge: string) => ({
    shared: { forge },
    pr: {},
    issue: { hideDependencyDashboard: '1' },
    view: {},
  });
  expect(filtersAreDefault(state('gitea'), page)).toBe(true);
  expect(filtersAreDefault(state('forgejo'), page)).toBe(false);
});

// Before the first read no forge is listed, so nothing can vouch for a saved
// pick: a well-formed one is kept, or Clear filters would hide and a save would
// lose it.
test('before the first read a saved forge pick still counts', () => {
  resetForgeCapabilities();
  expect(effectiveForge('forgejo')).toBe('forgejo');
  expect(effectiveForge('Gitea')).toBe('Gitea');
  expect(effectiveForge('not a forge')).toBe('');
  const page = {
    pullsView: true,
    settingsHideDependencyDashboard: false,
    settingsIgnoreTitles: false,
  };
  const state = {
    shared: { forge: 'forgejo' },
    pr: {},
    issue: { hideDependencyDashboard: '1' },
    view: {},
  };
  expect(filtersAreDefault(state, page)).toBe(false);
});

// The server lists the forges that are set up. One that isn't set up is not
// listed, and its pick reads as All without being dropped from the saved state.
test('a read that lists only github reads a forgejo pick as All', () => {
  resetForgeCapabilities();
  registerForgeCapabilities([{ forge: 'github' }]);
  const state = { forge: 'forgejo' };
  expect(effectiveForge(state.forge)).toBe('');
  expect(state.forge).toBe('forgejo');
  registerForgeCapabilities([{ forge: 'forgejo' }]);
  expect(effectiveForge(state.forge)).toBe('forgejo');
});
