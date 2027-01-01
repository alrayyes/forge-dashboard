import { describe, expect, test } from 'bun:test';
import type { LinkedPullRequest } from '../../linked-pull-requests.js';
import { milestoneCiPill } from './milestone-ci.js';

const counts = { passed: 0, running: 0, waiting: 2, failed: 0, queued: 2 };
const linked = (queuedOnly: boolean) =>
  ({
    ci: 'pending',
    checks: counts,
    awaitingWorkflowApproval: false,
    queuedOnly,
  }) as unknown as LinkedPullRequest;

describe('the milestone dialog pill', () => {
  test('says Queued when the server says the pipeline is only queued', () => {
    expect(milestoneCiPill(linked(true))?.label).toBe('Queued');
  });

  test('says Running otherwise', () => {
    expect(milestoneCiPill(linked(false))?.label).toBe('Running');
  });
});
