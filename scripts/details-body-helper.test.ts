import { expect, test } from 'bun:test';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from '../tests/details-body-helper';

test('a pull request has no review comments unless a spec says so', () => {
  const body = pullRequestDetailsBody({ commentCount: 1 });
  expect(body.reviewCommentCount).toBe(0);
  expect(body.reviewCommentsTruncated).toBe(false);
  expect(
    pullRequestDetailsBody({ reviewCommentCount: 3 }).reviewCommentCount,
  ).toBe(3);
});

test('an issue body is an open issue with nothing related', () => {
  const body = issueDetailsBody({});
  expect(body).toEqual({
    kind: 'issue',
    state: 'open',
    references: [],
    closeReasonSupported: false,
    shippedIn: [],
  });
});

test('a body that carries a pull request is of kind pullRequest', () => {
  expect(issueDetailsBody({ pullRequest: { number: 1 } }).kind).toBe(
    'pullRequest',
  );
});

test('what a spec states wins', () => {
  expect(issueDetailsBody({ state: 'closed' }).state).toBe('closed');
});
