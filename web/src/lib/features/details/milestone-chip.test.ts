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

  test("the milestone's counts go to the chip", () => {
    const chip = popUpMilestone(
      {
        ...issue,
        milestone: { number: 4, title: 'v2', openCount: 5, closedCount: 3 },
      },
      opens,
    );
    expect(chip?.openCount).toBe(5);
    expect(chip?.closedCount).toBe(3);
  });

  test("the id is the issue's own, so two pop-ups never share one", () => {
    const milestone = { number: 4, title: 'Main branches page' };
    const id = (over: object) =>
      popUpMilestone({ ...issue, milestone, ...over }, opens)?.id;
    expect(id({})).not.toBe(id({ number: 8 }));
    expect(id({})).not.toBe(id({ repo: 'o/other' }));
    expect(id({})).toMatch(/^[a-zA-Z0-9_-]+$/);
  });

  test('an issue with no milestone gets no chip', () => {
    expect(popUpMilestone(issue, opens)).toBeNull();
    expect(popUpMilestone({ ...issue, milestone: null }, opens)).toBeNull();
  });
});
