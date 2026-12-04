/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  applyServerState,
  currentPage,
  hasTouched,
  heldPicks,
  holdStale,
  leavePage,
  loadState,
  releaseAllHeld,
  resetTouched,
  type SharedFilterState,
  touchAll,
  touchKey,
} from './filters';

// The touched keys live in the filters module, so they outlive a test and
// reach whichever test runs next, in this file or another. A test that touches
// a key clears it in its own afterEach. This guard fails the test that forgot,
// instead of an unrelated one under a random order (#4206).
const clearTouched = () => resetTouched();
afterEach(() => {
  const left = hasTouched();
  resetTouched();
  // Held picks are shared the same way (#4214).
  releaseAllHeld();
  expect(left, 'a test left a touched filter key behind').toBe(false);
});

// The server copy of "Hide Dependency Dashboard" is '' when the box is off.
// That has to replace the page's default of '1', or a second browser would
// show the box ticked.
describe('applyServerState with the hide Dependency Dashboard choice', () => {
  const fresh = (): SharedFilterState => ({
    shared: {},
    pr: {},
    issue: { hideDependencyDashboard: '1' },
    view: {},
  });

  test('an off value from the server replaces the default', () => {
    const state = fresh();
    applyServerState(state, { issue: { hideDependencyDashboard: '' } });
    expect(state.issue.hideDependencyDashboard).toBe('');
  });

  test('a server copy without the key leaves the default on', () => {
    const state = fresh();
    applyServerState(state, { shared: { repo: 'github:acme/app' } });
    expect(state.issue.hideDependencyDashboard).toBe('1');
  });
});

// A filter changed while the saved copy loads is newer than the copy, so the
// late copy must not overwrite it (#1713).
describe('applyServerState with keys the user touched', () => {
  afterEach(clearTouched);
  const fresh = (): SharedFilterState => ({
    shared: {},
    pr: {},
    issue: { hideDependencyDashboard: '1' },
    view: {},
  });

  beforeEach(() => {
    Object.assign(globalThis, { document: { cookie: '' } });
    loadState();
    releaseAllHeld();
  });

  test('a touched key keeps the user value, an untouched one takes the copy', () => {
    const state = fresh();
    state.issue.hideDependencyDashboard = '';
    touchKey('issue', 'hideDependencyDashboard');
    applyServerState(state, {
      issue: { hideDependencyDashboard: '1' },
      shared: { repo: 'github:acme/app' },
      pr: { autoMerge: 'on' },
    });
    expect(state.issue.hideDependencyDashboard).toBe('');
    expect(state.shared.repo).toBe('github:acme/app');
    expect(state.pr.autoMerge).toBe('on');
    expect(hasTouched()).toBe(true);
  });

  test('a key touched in one group does not protect the same key in another', () => {
    const state = fresh();
    state.shared.title = 'mine';
    touchKey('shared', 'title');
    applyServerState(state, {
      shared: { title: 'theirs' },
      issue: { title: 'theirs' },
    });
    expect(state.shared.title).toBe('mine');
    expect(state.issue.title).toBe('theirs');
  });

  test('nothing touched applies the whole copy as before', () => {
    const state = fresh();
    expect(hasTouched()).toBe(false);
    applyServerState(state, {
      shared: { repo: 'github:acme/app' },
      issue: { hideDependencyDashboard: '' },
      view: { sort: 'repo' },
    });
    expect(state.shared.repo).toBe('github:acme/app');
    expect(state.issue.hideDependencyDashboard).toBe('');
    expect(state.view.sort).toBe('repo');
  });

  test('Clear filters touches every filter key, including ones it left empty', () => {
    const state = fresh();
    touchAll();
    applyServerState(state, {
      shared: { repo: 'github:acme/app' },
      pr: { quick: 'ready' },
      issue: { hideDependencyDashboard: '', hideTitleRegex: 'x' },
      view: { sort: 'repo' },
    });
    expect(state.shared.repo).toBeUndefined();
    expect(state.pr.quick).toBeUndefined();
    expect(state.pr.review).toBeUndefined();
    expect(state.issue.hideDependencyDashboard).toBe('1');
    expect(state.issue.hideTitleRegex).toBeUndefined();
    // How the list is shown is not a filter, Clear filters leaves it alone.
    expect(state.view.sort).toBe('repo');
  });

  test('loading the state again starts a page with nothing touched', () => {
    touchKey('shared', 'repo');
    touchAll();
    loadState();
    expect(hasTouched()).toBe(false);
    const state = fresh();
    applyServerState(state, { shared: { repo: 'github:acme/app' } });
    expect(state.shared.repo).toBe('github:acme/app');
  });

  test('a held pick the copy agrees with stays held, touched or not', () => {
    const state = fresh();
    state.shared.author = 'bob';
    holdStale(state, 'shared', 'author');
    touchKey('shared', 'repo');
    applyServerState(state, { shared: { author: 'bob', repo: 'x' } });
    expect(state.shared.author).toBe('');
    expect(heldPicks().length).toBe(1);
  });

  test('a saved-copy callback can tell its page is no longer the current one', () => {
    const page = currentPage();
    loadState();
    expect(currentPage()).not.toBe(page);
  });

  test('leaving a page ends it and its touched keys', () => {
    const page = currentPage();
    touchKey('shared', 'repo');
    leavePage(page);
    expect(currentPage()).not.toBe(page);
    expect(hasTouched()).toBe(false);
  });

  test('a page leaving after the next one loaded leaves the next one alone', () => {
    const old = currentPage();
    loadState();
    const next = currentPage();
    touchKey('shared', 'repo');
    leavePage(old);
    expect(currentPage()).toBe(next);
    expect(hasTouched()).toBe(true);
  });
});

// The CI status pulldown (#2084) and the single quick pill (#3734) are long
// gone, and a copy saved from then is no longer converted into the pill it
// matched (#5182). The old keys read as nothing, leave the state, and so are
// not saved back; every current choice beside them stays.
describe('a saved filter in an old format', () => {
  afterEach(clearTouched);
  beforeEach(() => {
    Object.assign(globalThis, { document: { cookie: '' } });
    loadState();
  });

  const fresh = (): SharedFilterState => ({
    shared: {},
    pr: {},
    issue: {},
    view: {},
  });

  test.each([
    ['status', 'failure'],
    ['status', 'none'],
    ['quick', 'failing'],
    ['quick', 'ready'],
    ['quick', 'bots'],
  ])('a saved pr.%s of %s is ignored, not turned into a pill', (key, value) => {
    const state = fresh();
    applyServerState(state, { pr: { [key]: value } });
    expect(state.pr).toEqual({});
  });

  test('the current picks beside an old key stay', () => {
    const state = fresh();
    state.shared.forge = 'github';
    applyServerState(state, {
      shared: { repo: 'github:acme/app' },
      pr: { status: 'failure', quick: 'failing', ci: 'running' },
    });
    expect(state.pr).toEqual({ ci: 'running' });
    expect(state.shared).toEqual({
      forge: 'github',
      repo: 'github:acme/app',
    });
  });

  test('the cookie is read the same way', () => {
    const saved = { shared: {}, pr: { quick: 'failing', status: 'failure' } };
    Object.assign(globalThis, {
      document: {
        cookie: `forge-board-filters=${encodeURIComponent(JSON.stringify(saved))}`,
      },
    });
    expect(loadState().pr).toEqual({});
  });
});
