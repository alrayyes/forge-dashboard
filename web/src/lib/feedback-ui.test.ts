/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { revealNotice } from './feedback-ui';

// What Show row says about what the page did to reach a row (#723).

describe('revealNotice', () => {
  test('says nothing when the row was already reachable', () => {
    expect(revealNotice({ cleared: [], page: null })).toBe('');
  });

  test('names a single cleared filter', () => {
    expect(revealNotice({ cleared: ['draft'], page: null })).toBe(
      'Cleared the draft filter to show it.',
    );
  });

  test('pluralises several cleared filters', () => {
    expect(revealNotice({ cleared: ['draft', 'repo'], page: null })).toBe(
      'Cleared the draft and repo filters to show it.',
    );
  });

  test('adds the page it moved to', () => {
    expect(revealNotice({ cleared: ['draft'], page: 3 })).toBe(
      'Cleared the draft filter to show it. Moved to page 3.',
    );
    expect(revealNotice({ cleared: [], page: 2 })).toBe('Moved to page 2.');
  });
});
