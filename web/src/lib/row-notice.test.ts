import { beforeEach, describe, expect, test } from 'bun:test';
import { teachShippedForges } from './data/forges-fixture';
import type { PullRequestItem } from './data/wire.js';
import { rowNotice, stopNotice } from './row-notice.js';

beforeEach(teachShippedForges);

const item = (over: Record<string, unknown>) =>
  ({
    forge: 'forgejo',
    mergeStatus: 'mergeable',
    ci: 'success',
    status: null,
    ...over,
  }) as unknown as PullRequestItem;

const stopped = (level: string, title: string, line: string, code = 'x') => ({
  state: 'stopped',
  code,
  message: 'Auto-merge stopped: long words.',
  notice: { level, title, line },
});

const forgeBlock = {
  code: 'not_mergeable',
  message: 'Blocked by the forge',
  notice: {
    level: 'warning',
    title: 'Blocked by the forge',
    line: 'A required check or review is missing',
  },
};

const conflict = {
  level: 'warning',
  title: 'Conflict not confirmed',
  line: 'Update the branch to find out',
  unansweredLine: 'Check again once the forge answers',
};

describe('rowNotice', () => {
  test("words the forge with the forge's label", () => {
    const autoMerge = stopped(
      'error',
      'The forge refused the merge',
      'Permission missing. Check it in Settings',
    );
    const got = rowNotice(item({ autoMerge }), null, false);

    expect(got).toEqual({
      level: 'error',
      title: 'Forgejo refused the merge',
      line: 'Permission missing. Check it in Settings',
      second: null,
      stop: true,
    });
  });

  test('keeps "Blocked by the forge" as the server words it', () => {
    const autoMerge = stopped(
      'warning',
      "The forge hasn't merged it",
      'Blocked by the forge. A required check or review is missing',
      'forge_has_not_merged',
    );
    const got = rowNotice(item({ autoMerge }), forgeBlock, false);

    expect(got?.title).toBe("Forgejo hasn't merged it");
    expect(got?.line).toBe(
      'Blocked by the forge. A required check or review is missing',
    );
    // The line already names the block.
    expect(got?.second).toBeNull();
  });

  test('a stopped row with a status of its own says both in one box', () => {
    const autoMerge = stopped('error', 'Refused', 'Sentence', 'permission');
    const got = rowNotice(item({ autoMerge }), forgeBlock, false);

    expect(got?.level).toBe('error');
    expect(got?.second).toBe(
      'Blocked by the forge. A required check or review is missing',
    );
  });

  test('says one fact when both are the same one', () => {
    const autoMerge = stopped('warning', 'A', 'B', 'already_up_to_date');
    const status = {
      code: 'already_up_to_date',
      message: 'C.',
      notice: { level: 'warning', title: 'C', line: 'D' },
    };

    expect(rowNotice(item({ autoMerge }), status, false)?.second).toBeNull();
  });

  test('a queue drop is said over the auto-merge', () => {
    const got = rowNotice(
      item({
        autoMerge: stopped('error', 'Refused', 'Sentence'),
        mergeQueuePlace: {
          state: 'dropped',
          reason: 'none',
          notice: {
            level: 'warning',
            title: 'Dropped from the merge queue',
            line: 'The forge gave no reason',
          },
        },
      }),
      null,
      false,
    );

    expect(got?.title).toBe('Dropped from the merge queue');
    expect(got?.line).toBe('Forgejo gave no reason');
  });

  test("the status's own box stands alone, at its level", () => {
    const status = {
      code: 'stacked',
      message: 'Stacked.',
      notice: {
        level: 'info',
        title: 'Stacked on #88',
        line: 'Merge that one first',
      },
    };

    expect(rowNotice(item({}), status, false)).toEqual({
      level: 'info',
      title: 'Stacked on #88',
      line: 'Merge that one first',
      second: null,
      stop: false,
    });
  });

  test('a level it does not know is a warning', () => {
    const autoMerge = stopped('fatal', 'A', 'B');

    expect(rowNotice(item({ autoMerge }), null, false)?.level).toBe('warning');
  });

  test.each([
    [false, 'Update the branch to find out'],
    [true, 'Check again once Forgejo answers'],
  ])('an unconfirmed conflict, unanswered %p', (unanswered, line) => {
    const got = rowNotice(
      item({
        mergeStatus: 'conflicting',
        conflictConfirmed: false,
        conflictNotice: conflict,
      }),
      null,
      unanswered,
    );

    expect(got?.title).toBe('Conflict not confirmed');
    expect(got?.line).toBe(line);
  });

  test('nothing to box without a notice', () => {
    const autoMerge = { state: 'stopped', code: 'x', message: 'Long.' };

    expect(
      rowNotice(
        item({ autoMerge }),
        { code: 'draft', message: 'Draft.' },
        false,
      ),
    ).toBeNull();
    expect(stopNotice(item({ autoMerge }))).toBeNull();
  });

  test('a confirmed conflict has no stop box', () => {
    const autoMerge = stopped('error', 'A', 'B');

    expect(
      stopNotice(item({ autoMerge, mergeStatus: 'conflicting' })),
    ).toBeNull();
  });
});
