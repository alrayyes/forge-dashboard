/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  bulkConfirmText,
  bulkOutcome,
  bulkProgressText,
  plural,
  shortReason,
} from './repo-bulk-copy';

describe('plural', () => {
  test('counts repos by default and agrees with one', () => {
    expect(plural(1)).toBe('1 repo');
    expect(plural(0)).toBe('0 repos');
    expect(plural(3, 'filtered repo')).toBe('3 filtered repos');
  });
});

describe('shortReason', () => {
  test('leaves a short reason alone', () => {
    expect(shortReason('nope')).toBe('nope');
  });
  test('cuts a long one at 80 characters with an ellipsis', () => {
    const out = shortReason('x'.repeat(100));
    expect(Array.from(out)).toHaveLength(80);
    expect(out.endsWith('…')).toBe(true);
  });
  test('counts code points, not UTF-16 units, and trims the cut', () => {
    expect(shortReason('😀'.repeat(81))).toBe(`${'😀'.repeat(79)}…`);
    expect(shortReason(`${'a'.repeat(78)}  ${'b'.repeat(10)}`)).toBe(
      `${'a'.repeat(78)}…`,
    );
  });
});

describe('bulkConfirmText and bulkProgressText', () => {
  test('auto-update', () => {
    expect(bulkConfirmText('autoUpdate', true, '2 repos')).toBe(
      'Turn on auto-update for 2 repos?',
    );
    expect(bulkProgressText('autoUpdate', false, '2 repos')).toBe(
      'Turning auto-update off for 2 repos…',
    );
  });
  test('rebase bots', () => {
    expect(bulkConfirmText('rebaseBots', false, '1 filtered repo')).toBe(
      'Turn off rebase bots for 1 filtered repo?',
    );
    expect(bulkProgressText('rebaseBots', true, '1 repo')).toBe(
      'Turning on rebase bots for 1 repo…',
    );
  });
});

describe('bulkOutcome', () => {
  const noun = (n: number) => plural(n);
  const base = { control: 'autoUpdate', enabled: true, noun } as const;

  test('one repo that worked', () => {
    expect(
      bulkOutcome({ ...base, targets: ['a/b'], skipped: [], reasons: [] }),
    ).toEqual({ message: 'Auto-update turned on for a/b.', kind: '' });
  });
  test('one repo that failed, with the reason shortened', () => {
    expect(
      bulkOutcome({
        ...base,
        control: 'rebaseBots',
        enabled: false,
        targets: ['a/b'],
        skipped: ['a/b (boom)'],
        reasons: ['boom'],
      }),
    ).toEqual({
      message: "Couldn't turn off rebase bots for a/b: boom",
      kind: 'error',
    });
    expect(
      bulkOutcome({
        ...base,
        targets: ['a/b'],
        skipped: ['a/b (x)'],
        reasons: ['x'],
      }).message,
    ).toBe("Couldn't turn auto-update on for a/b: x");
  });
  test('all of several worked', () => {
    expect(
      bulkOutcome({
        ...base,
        control: 'rebaseBots',
        targets: ['a', 'b'],
        skipped: [],
        reasons: [],
      }),
    ).toEqual({ message: 'Rebase bots on for all 2 repos.', kind: '' });
  });
  test('some skipped lists three and counts the rest', () => {
    const skipped = ['a (1)', 'b (2)', 'c (3)', 'd (4)', 'e (5)'];
    expect(
      bulkOutcome({
        ...base,
        targets: ['a', 'b', 'c', 'd', 'e', 'f'],
        skipped,
        reasons: [],
      }),
    ).toEqual({
      message:
        'Auto-update turned on for 1 of 6 repos. 5 skipped: a (1), b (2), c (3) and 2 more.',
      kind: 'error',
    });
    expect(
      bulkOutcome({
        ...base,
        targets: ['a', 'b'],
        skipped: ['a (1)'],
        reasons: [],
      }).message,
    ).toBe('Auto-update turned on for 1 of 2 repos. 1 skipped: a (1).');
  });
});
