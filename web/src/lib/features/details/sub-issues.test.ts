import { describe, expect, test } from 'bun:test';
import {
  foldLabel,
  issueRef,
  progressText,
  splitSubIssues,
} from './sub-issues.js';

const link = (number: number, state: 'open' | 'closed', repo = 'o/r') => ({
  repo,
  number,
  title: `Issue ${number}`,
  state,
});

describe('the sub-issues section', () => {
  test('says how far along the issue is', () => {
    expect(progressText({ done: 3, total: 7 })).toBe('3 of 7 done');
  });

  test("names an issue in the dialog's own repository by number alone", () => {
    expect(issueRef(link(61, 'open'), 'o/r')).toBe('#61');
    expect(issueRef(link(12, 'open', 'o/other'), 'o/r')).toBe('o/other#12');
  });

  test('lists open sub-issues first and folds the finished ones away', () => {
    const { open, done } = splitSubIssues([
      link(1, 'closed'),
      link(2, 'open'),
      link(3, 'closed'),
      link(4, 'open'),
    ]);
    expect(open.map((l) => l.number)).toEqual([2, 4]);
    expect(done.map((l) => l.number)).toEqual([1, 3]);
  });

  test('the fold button says what pressing it does', () => {
    expect(foldLabel(3, false)).toBe('Show 3 done');
    expect(foldLabel(3, true)).toBe('Hide 3 done');
  });
});
