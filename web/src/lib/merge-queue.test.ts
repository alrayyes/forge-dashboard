import { describe, expect, test } from 'bun:test';
import { droppedReason, queuedChip } from './merge-queue.js';

describe('a queued pull request', () => {
  test('says it is queued, its position, and what happens next', () => {
    expect(
      queuedChip({ state: 'queued', position: 3 }, 'Example Forge'),
    ).toEqual({
      state: 'waiting',
      icon: 'hourglass',
      label: 'In merge queue',
      detail: 'Position 3',
      tooltip:
        'Example Forge merges it when its turn comes and its checks pass there.',
      showAgo: false,
      countdown: false,
    });
  });

  test('has no position to say when the server sent none', () => {
    expect(queuedChip({ state: 'queued' }, 'Example Forge').detail).toBe('');
  });

  test('promises no merge for one GitHub says it cannot merge', () => {
    expect(
      queuedChip(
        { state: 'queued', position: 2, unmergeable: true },
        'Example Forge',
      ).tooltip,
    ).toBe(
      "Example Forge can't merge it as it stands. Open it on Example Forge.",
    );
  });
});

describe('why a pull request was dropped from the queue', () => {
  const without = 'Dropped from the merge queue without merging';
  test.each([
    ['checks_failed', `${without}: its checks failed there.`],
    ['timeout', `${without}: its checks didn't finish in time.`],
    ['conflict', `${without}: it conflicts with what's ahead of it.`],
    ['branch_rule', `${without}: a branch rule stopped it.`],
    ['cleared', `${without}: the queue was cleared.`],
    ['removed', 'Someone removed it from the merge queue.'],
    ['none', `${without}. Example Forge gave no reason.`],
    ['other', `${without}. Open it on Example Forge to see why.`],
    ['a_reason_from_later', `${without}. Open it on Example Forge to see why.`],
    [undefined, `${without}. Example Forge gave no reason.`],
  ])('%s', (reason, words) => {
    expect(droppedReason({ state: 'dropped', reason }, 'Example Forge')).toBe(
      words,
    );
  });
});
