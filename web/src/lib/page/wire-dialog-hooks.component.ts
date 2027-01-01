import { expect, test, vi } from 'vitest';
import { createDialogHooks } from './wire-dialog-hooks';

// The dialog's hooks into the board: inert until the board exists, then the
// board's own functions. Moved out of Dashboard.svelte (#6994).

const ref = { forge: 'github', repo: 'a/b', number: 3 };

test('before the board exists every hook does nothing and says no', () => {
  const { hooks } = createDialogHooks();
  expect(hooks.escapeDetails()).toBe(false);
  expect(hooks.referenceFollowed({ ...ref, url: 'u' }, 'id')).toBe(false);
  expect(hooks.repoTracked('github', 'a/b')).toBe(false);
  expect(() => {
    hooks.detailsClosed();
    hooks.issueStateShown(true, false);
    hooks.pullRequestFound();
    hooks.issueReferencesRead([], []);
    hooks.foundReferencesRead(ref, []);
    hooks.referenceWarmed(ref);
  }).not.toThrow();
});

test('once connected each hook calls the board and returns its answer', () => {
  const { hooks, connect } = createDialogHooks();
  const following = {
    warm: vi.fn(),
    stateShown: vi.fn(),
    referencesRead: vi.fn(),
    foundRead: vi.fn(),
    pullRequestFound: vi.fn(),
    followReference: vi.fn(() => true),
    trackedRepo: vi.fn(() => true),
  };
  const handlers = {
    escapeDetails: vi.fn(() => true),
    detailsClosed: vi.fn(),
  };
  connect({ following, handlers });

  expect(hooks.escapeDetails()).toBe(true);
  hooks.detailsClosed();
  hooks.issueStateShown(true, false);
  hooks.pullRequestFound();
  hooks.issueReferencesRead([], []);
  hooks.foundReferencesRead(ref, []);
  hooks.referenceWarmed(ref);
  expect(hooks.referenceFollowed({ ...ref, url: 'u' }, 'id')).toBe(true);
  expect(hooks.repoTracked('github', 'a/b')).toBe(true);

  expect(handlers.detailsClosed).toHaveBeenCalledOnce();
  expect(following.stateShown).toHaveBeenCalledWith(true, false);
  expect(following.pullRequestFound).toHaveBeenCalledOnce();
  expect(following.referencesRead).toHaveBeenCalledWith([], []);
  expect(following.foundRead).toHaveBeenCalledWith(ref, []);
  expect(following.warm).toHaveBeenCalledWith(ref);
  expect(following.followReference).toHaveBeenCalledWith(
    { ...ref, url: 'u' },
    'id',
  );
  expect(following.trackedRepo).toHaveBeenCalledWith('github', 'a/b');
});

test('a handler the markup made before connecting reaches the board after', () => {
  const { hooks, connect } = createDialogHooks();
  // The markup binds `() => hooks.escapeDetails()`, read at call time.
  const held = () => hooks.escapeDetails();
  expect(held()).toBe(false);
  connect({
    following: {
      warm: vi.fn(),
      stateShown: vi.fn(),
      referencesRead: vi.fn(),
      foundRead: vi.fn(),
      pullRequestFound: vi.fn(),
      followReference: vi.fn(() => false),
      trackedRepo: vi.fn(() => false),
    },
    handlers: { escapeDetails: () => true, detailsClosed: vi.fn() },
  });
  expect(held()).toBe(true);
});
