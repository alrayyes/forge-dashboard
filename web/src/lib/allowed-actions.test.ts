/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  type AllowedAction,
  findAction,
  primaryAction,
  statusAction,
} from './allowed-actions';

// The server marks at most one available action primary and the page only
// renders that. These pin the reading, not the rule.

describe('primaryAction', () => {
  test('returns the entry the server marked primary', () => {
    const allowedActions: AllowedAction[] = [
      { action: 'close' },
      { action: 'merge', primary: true },
      { action: 'auto_merge' },
    ];
    expect(primaryAction({ allowedActions })?.action).toBe('merge');
  });

  test('returns undefined when no entry is primary', () => {
    expect(
      primaryAction({
        allowedActions: [{ action: 'merge' }, { action: 'close' }],
      }),
    ).toBeUndefined();
  });

  test('a missing allowedActions or an empty list means none', () => {
    expect(primaryAction({})).toBeUndefined();
    expect(primaryAction({ allowedActions: [] })).toBeUndefined();
  });

  test('primary false counts as not primary', () => {
    expect(
      primaryAction({ allowedActions: [{ action: 'merge', primary: false }] }),
    ).toBeUndefined();
  });

  test('a server that sent two takes the first, and the page does not choose', () => {
    expect(
      primaryAction({
        allowedActions: [
          { action: 'update_branch', primary: true },
          { action: 'merge', primary: true },
        ],
      })?.action,
    ).toBe('update_branch');
  });
});

// The row and the dialog draw an action only when this finds it, whatever the
// raw fields say (#3506).
describe('findAction', () => {
  const allowedActions: AllowedAction[] = [
    { action: 'merge' },
    { action: 'update_branch' },
    { action: 'auto_merge' },
    { action: 'bot_rebase' },
  ];

  test.each(['update_branch', 'auto_merge'] as const)(
    'a listed %s is found',
    (action) => {
      expect(findAction({ allowedActions }, action)?.action).toBe(action);
    },
  );

  test('an action the server did not list is not found', () => {
    expect(findAction({ allowedActions }, 'close')).toBeUndefined();
    expect(findAction({}, 'merge')).toBeUndefined();
  });

  test('a listed action keeps the reason it is blocked', () => {
    const blocked = { code: 'x', message: 'Held', next: 'Wait' };
    expect(
      findAction({ allowedActions: [{ action: 'merge', blocked }] }, 'merge')
        ?.blocked,
    ).toEqual(blocked);
  });
});

describe('the bot values, which do not name the bot', () => {
  const dependabot = {
    allowedActions: [
      { action: 'bot_rebase' as const, primary: true },
      { action: 'bot_recreate' as const },
    ],
    status: { action: 'bot_rebase' },
  };
  const renovate = {
    allowedActions: [
      { action: 'bot_rebase' as const, primary: true },
      { action: 'cancel_bot_rebase' as const },
    ],
    status: { action: 'bot_rebase' },
  };

  test('a pull request offering recreate is a Dependabot one', () => {
    expect(findAction(dependabot, 'dependabot_rebase')).toBeDefined();
    expect(findAction(dependabot, 'dependabot_recreate')).toBeDefined();
    expect(findAction(dependabot, 'renovate_rebase')).toBeUndefined();
    expect(primaryAction(dependabot)?.action).toBe('dependabot_rebase');
    expect(statusAction(dependabot)).toBe('dependabot_rebase');
  });

  test('one offering no recreate is a Renovate one', () => {
    expect(findAction(renovate, 'renovate_rebase')).toBeDefined();
    expect(findAction(renovate, 'cancel_renovate_rebase')).toBeDefined();
    expect(findAction(renovate, 'dependabot_rebase')).toBeUndefined();
    expect(primaryAction(renovate)?.action).toBe('renovate_rebase');
    expect(statusAction(renovate)).toBe('renovate_rebase');
  });

  test('a status with no action has none', () => {
    expect(statusAction({})).toBeUndefined();
    expect(statusAction({ status: {} })).toBeUndefined();
  });
});
