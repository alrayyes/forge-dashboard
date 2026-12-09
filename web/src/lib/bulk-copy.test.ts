/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  bulkConfirmTitle,
  bulkHeldLine,
  bulkItemText,
  bulkRefusalLine,
  bulkRequestSummary,
  bulkRerunSummary,
} from './bulk-copy.js';

describe('bulkConfirmTitle', () => {
  test('is singular for one pull request', () => {
    expect(bulkConfirmTitle('Rebase', 1)).toBe('Rebase 1 pull request?');
  });
  test('is plural for any other count', () => {
    expect(bulkConfirmTitle('Update', 3)).toBe('Update 3 pull requests?');
    expect(bulkConfirmTitle('Update', 0)).toBe('Update 0 pull requests?');
  });
});

describe('bulkItemText', () => {
  test('names the repository, number and title', () => {
    expect(bulkItemText({ repo: 'o/r', number: 7, title: 'Fix it' })).toBe(
      ' o/r #7 · Fix it',
    );
  });
});

describe('bulkRequestSummary', () => {
  test('says all were requested when none failed', () => {
    expect(bulkRequestSummary('Rebase', 4, 0)).toBe('Rebase requested for 4.');
  });
  test('counts the failures when some failed', () => {
    expect(bulkRequestSummary('Update', 4, 1)).toBe(
      'Update requested for 3 of 4. 1 failed.',
    );
  });
});

describe('bulkRerunSummary', () => {
  test('says all were queued when none were refused', () => {
    expect(bulkRerunSummary(2, 0)).toBe('Rerun queued for 2.');
  });
  test('counts the refusals when some were refused', () => {
    expect(bulkRerunSummary(5, 2)).toBe('Rerun queued for 3 of 5. 2 refused.');
  });
});

describe('bulkRefusalLine', () => {
  test('pairs the row with the forge answer', () => {
    expect(bulkRefusalLine({ repo: 'o/r', number: 9 }, 'no runs')).toBe(
      'o/r #9: no runs',
    );
  });
});

describe('bulkHeldLine', () => {
  test('says nothing when no row was held', () => {
    expect(bulkHeldLine(0, 0)).toBe('');
  });
  test('says all were queued for the reset', () => {
    expect(bulkHeldLine(3, 3)).toBe('3 left for the rate limit reset, queued.');
  });
  test('says how many were queued when only some could be', () => {
    expect(bulkHeldLine(3, 1)).toBe(
      "3 not sent: the forge can't be asked or its rate limit is spent. 1 queued for its reset.",
    );
  });
  test('says none were queued', () => {
    expect(bulkHeldLine(2, 0)).toBe(
      "2 not sent: the forge can't be asked or its rate limit is spent.",
    );
  });
});
