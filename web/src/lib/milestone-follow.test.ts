import { expect, test } from 'bun:test';
import {
  createMilestoneFollow,
  milestoneSignature,
} from './milestone-follow.js';

const targets = [{ forge: 'f', repo: 'o/api', number: 3 }];
const issue = (n: number, ms: number | null, at = 't1', repo = 'o/api') => ({
  forge: 'f',
  repo,
  number: n,
  updatedAt: at,
  milestone: ms ? { number: ms } : null,
});

test('the signature holds only the issues of the milestone, order aside', () => {
  const a = milestoneSignature(targets, [
    issue(2, 3),
    issue(1, 3),
    issue(9, 4),
    issue(5, 3, 't', 'o/other'),
  ]);
  expect(a).toBe(milestoneSignature(targets, [issue(1, 3), issue(2, 3)]));
});

test('an issue added to the milestone asks for a re-read', () => {
  let reads = 0;
  const follow = createMilestoneFollow(() => {
    reads++;
  });
  follow.opened(targets, [issue(1, 3)]);
  follow.follow([issue(1, 3)]);
  expect(reads).toBe(0);
  follow.follow([issue(1, 3), issue(2, 3)]);
  expect(reads).toBe(1);
  follow.follow([issue(1, 3), issue(2, 3)]);
  expect(reads).toBe(1);
});

test('an issue changed, or taken out of the milestone, asks for a re-read', () => {
  let reads = 0;
  const follow = createMilestoneFollow(() => {
    reads++;
  });
  follow.opened(targets, [issue(1, 3), issue(2, 3)]);
  follow.follow([issue(1, 3, 't2'), issue(2, 3)]);
  follow.follow([issue(2, 3)]);
  expect(reads).toBe(2);
});

test('issues of other milestones change nothing', () => {
  let reads = 0;
  const follow = createMilestoneFollow(() => {
    reads++;
  });
  follow.opened(targets, [issue(1, 3)]);
  follow.follow([issue(1, 3), issue(7, 4)]);
  expect(reads).toBe(0);
});

test('a pull request that opens or closes for an issue asks for a re-read', () => {
  let reads = 0;
  const follow = createMilestoneFollow(() => {
    reads++;
  });
  const pr = { forge: 'f', repo: 'o/api', number: 20 };
  follow.opened(targets, [issue(1, 3)]);
  follow.follow([{ ...issue(1, 3), linkedPullRequests: [pr] }]);
  follow.follow([{ ...issue(1, 3), referencedByPullRequests: [pr] }]);
  follow.follow([issue(1, 3)]);
  expect(reads).toBe(3);
});
