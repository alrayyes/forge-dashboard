/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  type AutoUpdate,
  autoUpdateBadge,
  autoUpdateControl,
} from './auto-update';

// What the dialog's checkbox says about a pull request's automatic branch
// update. The server decides the state; this only words it.

const state = (over: Partial<AutoUpdate> = {}): AutoUpdate => ({
  enabled: true,
  source: 'repo',
  unavailable: null,
  ...over,
});

describe('autoUpdateControl', () => {
  test('a pull request that follows the repo is checked as the repo is, and says so', () => {
    expect(autoUpdateControl(state({ enabled: true }))).toEqual({
      checked: true,
      disabled: false,
      note: "Follows the repo's setting. Changing it here applies to this pull request only.",
      canReset: false,
    });
    expect(autoUpdateControl(state({ enabled: false }))?.checked).toBe(false);
  });

  test('a choice made for this pull request says so and offers the way back', () => {
    const control = autoUpdateControl(
      state({ enabled: false, source: 'pullRequest' }),
    );

    expect(control?.note).toBe(
      'Set for this pull request. Changing it here applies to this pull request only.',
    );
    expect(control?.canReset).toBe(true);
  });

  test('an unavailable pull request is unchecked, disabled, and gives the server’s reason', () => {
    const control = autoUpdateControl(
      state({
        enabled: false,
        source: 'pullRequest',
        unavailable: { code: 'draft', reason: 'A draft is never updated.' },
      }),
    );

    expect(control).toEqual({
      checked: false,
      disabled: true,
      note: 'A draft is never updated.',
      canReset: false,
    });
  });

  test('a server that sends nothing draws no control', () => {
    expect(autoUpdateControl(undefined)).toBeNull();
  });

  test('a page that keeps it up to date locks the switch on, and says which switch', () => {
    expect(autoUpdateControl(state({ source: 'page' }))).toEqual({
      checked: true,
      disabled: true,
      note: 'Auto-update all set it. Turn that off to change this.',
      canReset: false,
      keptBy: 'Auto-update all',
    });
    expect(
      autoUpdateControl(state({ source: 'page' }), 'dependency')?.note,
    ).toBe('Auto-rebase all set it. Turn that off to change this.');
  });

  test('a failed update is still told while the page keeps it up to date', () => {
    const control = autoUpdateControl(
      state({
        source: 'page',
        failure: { reason: 'It conflicts.' } as AutoUpdate['failure'],
      }),
    );

    expect(control?.note).toBe(
      'Auto-update all set it. Turn that off to change this. The last update failed: It conflicts.',
    );
  });
});

describe('autoUpdateBadge', () => {
  test('only a choice that differs from the repo gets a marker, in words', () => {
    expect(
      autoUpdateBadge(state({ enabled: false, source: 'pullRequest' })),
    ).toBe('Auto-update off');
    expect(
      autoUpdateBadge(state({ enabled: true, source: 'pullRequest' })),
    ).toBe('Auto-update on');
  });

  test('following the repo, or unavailable, draws no marker', () => {
    expect(autoUpdateBadge(state())).toBeNull();
    expect(
      autoUpdateBadge(
        state({
          source: 'pullRequest',
          unavailable: { code: 'draft', reason: 'x' },
        }),
      ),
    ).toBeNull();
    expect(autoUpdateBadge(undefined)).toBeNull();
  });
});

test('auto-merge turning it on is named as the reason (#7082)', () => {
  const control = autoUpdateControl(
    state({ enabled: true, source: 'autoMerge' }),
  );
  expect(control?.checked).toBe(true);
  expect(control?.canReset).toBe(false);
  expect(control?.note).toBe(
    'On because auto-merge is set. Changing it here applies to this pull request only.',
  );
});

test('only auto-merge turning it on has words for the row', () => {
  const on = { enabled: true, source: 'autoMerge' as const };
  expect(autoUpdateControl(state(on))?.rowReason).toBe(
    'On because auto-merge is set',
  );
  for (const source of ['repo', 'pullRequest', 'page'] as const) {
    expect(
      autoUpdateControl(state({ enabled: true, source }))?.rowReason,
    ).toBeUndefined();
  }
});

test('a failed update gives its reason under the switch (#7082)', () => {
  const control = autoUpdateControl(
    state({
      enabled: true,
      source: 'autoMerge',
      failure: {
        code: 'conflict',
        reason: 'The base branch conflicts with this one.',
        failedAt: '2026-12-12T10:00:00Z',
        retryAt: '2026-12-12T11:00:00Z',
      },
    }),
  );
  expect(control?.note).toBe(
    'The last update failed: The base branch conflicts with this one.',
  );
});
