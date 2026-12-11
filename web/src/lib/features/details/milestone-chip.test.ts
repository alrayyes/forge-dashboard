import { describe, expect, test } from 'bun:test';
import type { IssueDialogItem } from '../../data/wire.js';
import { popUpMilestone } from './milestone-chip.js';

const opens = { onOpenIssue: () => {}, onOpenLinked: () => {} };
const issue = {
  forge: 'github',
  repo: 'o/r',
  number: 7,
  title: 'x',
  url: 'u',
} as IssueDialogItem;

describe('the pop-up milestone chip', () => {
  test('an issue in a milestone gets that milestone in its own repository', () => {
    const chip = popUpMilestone(
      { ...issue, milestone: { number: 4, title: 'Main branches page' } },
      opens,
    );
    expect(chip?.title).toBe('Main branches page');
    expect(chip?.targets).toEqual([
      { forge: 'github', repo: 'o/r', number: 4 },
    ]);
    expect(chip?.onOpenIssue).toBe(opens.onOpenIssue);
  });

  test('an issue with no milestone gets no chip', () => {
    expect(popUpMilestone(issue, opens)).toBeNull();
    expect(popUpMilestone({ ...issue, milestone: null }, opens)).toBeNull();
  });
});
