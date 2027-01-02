/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  leftOutLine,
  progressLabel,
  rebaseAllLabel,
  rebaseAllPlan,
  showRebaseAll,
  summaryLine,
} from './bot-rebase-all';
import type { AllowedAction } from './data/allowed-actions';

// "Rebase all" on the Bots page asks every listed, out-of-date bot pull
// request to rebase, through the per-row actions the server already offers.

type Row = {
  forge: string;
  repo: string;
  number: number;
  title: string;
  outOfDate?: boolean;
  ci?: string;
  failingCi?: boolean;
  allowedActions?: AllowedAction[];
};

function row(over: Partial<Row> & { number: number }): Row {
  return {
    forge: 'github',
    repo: 'acme/api',
    title: 'bump x',
    outOfDate: true,
    allowedActions: [{ action: 'bot_rebase' }, { action: 'bot_recreate' }],
    ...over,
  };
}

// A Dependabot row as the server sends it when the credential can't send
// commands (#5241): the action is listed blocked, with this code.
const noToken = (number: number, message = 'no token') =>
  row({
    number,
    allowedActions: [
      {
        action: 'bot_rebase',
        blocked: { code: 'dependabot_unavailable', message },
      },
      { action: 'bot_recreate' },
    ],
  });

describe('rebaseAllPlan', () => {
  test('counts the rows behind their base that offer a rebase', () => {
    const plan = rebaseAllPlan([
      row({ number: 1 }),
      row({
        number: 2,
        forge: 'forgejo',
        allowedActions: [{ action: 'bot_rebase' }],
      }),
      row({ number: 3, outOfDate: false }),
    ]);
    expect(plan.eligible.map((e) => [e.item.number, e.bot])).toEqual([
      [1, 'dependabot'],
      [2, 'renovate'],
    ]);
    expect(plan.total).toBe(3);
  });

  test('skips an empty pull request, as the Out of date badge does', () => {
    const plan = rebaseAllPlan([row({ number: 1, outOfDate: false })], {});
    expect(plan.eligible).toEqual([]);
  });

  test('skips a row whose rebase the server blocks', () => {
    const plan = rebaseAllPlan([
      row({
        number: 1,
        allowedActions: [
          {
            action: 'bot_rebase',
            blocked: { code: 'x', message: 'no' },
          },
          { action: 'bot_recreate' },
        ],
      }),
    ]);
    expect(plan.eligible).toEqual([]);
  });

  test('skips a row with no rebase to ask for', () => {
    const plan = rebaseAllPlan([row({ number: 1, allowedActions: [] })], {});
    expect(plan.eligible).toEqual([]);
  });

  test('leaves out a Dependabot row on a forge that blocks commands', () => {
    const plan = rebaseAllPlan([
      noToken(1, 'GitHub App, no token'),
      row({
        number: 2,
        forge: 'forgejo',
        allowedActions: [{ action: 'bot_rebase' }],
      }),
    ]);
    expect(plan.eligible.map((e) => e.item.number)).toEqual([2]);
    expect(plan.blockedReasons).toEqual(['GitHub App, no token']);
  });

  test('leaves out a row already asked, and says it once per reason', () => {
    const plan = rebaseAllPlan([row({ number: 1 }), row({ number: 2 })], {
      requested: (item) => item.number === 1,
    });
    expect(plan.eligible.map((e) => e.item.number)).toEqual([2]);
  });

  test('leaves out a row a refusal locked, with the refusal reason', () => {
    const plan = rebaseAllPlan([row({ number: 1 }), row({ number: 2 })], {
      locked: (item) => (item.number === 1 ? 'Conflict.' : undefined),
    });
    expect(plan.eligible.map((e) => e.item.number)).toEqual([2]);
    expect(plan.leftOut.map((l) => [l.item.number, l.reason])).toEqual([
      [1, 'Conflict.'],
    ]);
  });

  test('leaves out a row locked with an empty reason, with a plain one', () => {
    const plan = rebaseAllPlan([row({ number: 1 })], {
      locked: () => '',
    });
    expect(plan.eligible).toEqual([]);
    expect(plan.leftOut.map((l) => l.reason)).toEqual([
      'No rebase is offered for this pull request.',
    ]);
  });

  test('counts the rows behind apart from the ones it can ask', () => {
    const plan = rebaseAllPlan(
      [
        row({ number: 1 }),
        row({ number: 2 }),
        row({ number: 3, outOfDate: false }),
        row({ number: 4, outOfDate: false }),
      ],
      { requested: (item) => item.number === 1 },
    );
    expect(plan.behind).toBe(2);
    expect(plan.eligible).toHaveLength(1);
  });

  test('counts a repeated reason once', () => {
    const plan = rebaseAllPlan([noToken(1), noToken(2)]);
    expect(plan.blockedReasons).toEqual(['no token']);
  });
});

describe('labels', () => {
  test('the button names how many it will rebase', () => {
    expect(rebaseAllLabel(6)).toBe('Rebase all (6)');
  });

  test('with none, the button reads plain and the summary says why', () => {
    expect(rebaseAllLabel(0)).toBe('Auto-rebase all…');
    expect(summaryLine(0, 9)).toBe('Nothing is out of date.');
  });

  test('the summary counts out of date against listed', () => {
    expect(summaryLine(6, 9)).toBe('6 of 9 are out of date.');
    expect(summaryLine(1, 1)).toBe('1 of 1 is out of date.');
  });

  test('progress counts the rows asked so far', () => {
    expect(progressLabel(3, 6)).toBe('Rebasing 3 of 6');
  });
});

describe('showRebaseAll', () => {
  test('hides when nothing listed is out of date', () => {
    const plan = rebaseAllPlan([row({ number: 1, outOfDate: false })], {});
    expect(showRebaseAll(plan, false)).toBe(false);
  });

  test('hides when the only behind rows are empty', () => {
    const plan = rebaseAllPlan([row({ number: 1, outOfDate: false })], {});
    expect(showRebaseAll(plan, false)).toBe(false);
  });

  test('shows when a listed row is out of date, even if none can be asked', () => {
    const plan = rebaseAllPlan([row({ number: 1, allowedActions: [] })], {});
    expect(showRebaseAll(plan, false)).toBe(true);
  });

  test('stays through a run even when no row is behind any more', () => {
    const plan = rebaseAllPlan([row({ number: 1, outOfDate: false })], {});
    expect(showRebaseAll(plan, true)).toBe(true);
  });
});

// The Failing chip on the strip (#3276): every listed row, out of date or not,
// that the Failing CI pill would count.
describe('rebaseAllPlan failing count', () => {
  test('counts failing rows, not ones held for approval', () => {
    const plan = rebaseAllPlan(
      [
        row({ number: 1 }),
        row({
          number: 2,
          allowedActions: [],
        }),
        row({ number: 3, outOfDate: false, ci: 'failure', failingCi: true }),
        row({ number: 4, outOfDate: false, ci: 'failure', failingCi: false }),
        row({ number: 5 }),
      ],
      { requested: (item) => item.number === 5 },
    );
    expect(plan.behind).toBe(3);
    expect(plan.eligible.map((e) => e.item.number)).toEqual([1]);
    expect(plan.failing).toBe(1);
  });

  test('reads the raw CI state when the server gives no failingCi', () => {
    const plan = rebaseAllPlan([
      row({ number: 1, ci: 'failure' }),
      row({ number: 2, ci: 'failure', outOfDate: false }),
      row({ number: 3, ci: 'success' }),
    ]);
    expect(plan.failing).toBe(2);
  });

  test('is zero when nothing fails', () => {
    expect(rebaseAllPlan([row({ number: 1 })]).failing).toBe(0);
  });
});

// Rows that count as out of date but are not asked (#3281) keep a reason, in
// the words the row itself uses.
describe('rebaseAllPlan left-out rows', () => {
  test('lists a row already asked, with the row chip wording', () => {
    const plan = rebaseAllPlan([row({ number: 1 }), row({ number: 2 })], {
      requested: (item) => item.number === 1,
    });
    expect(plan.leftOut.map((l) => [l.item.number, l.reason])).toEqual([
      [1, 'Rebase requested.'],
    ]);
  });

  test('lists a Dependabot row on a forge that blocks commands', () => {
    const plan = rebaseAllPlan([noToken(1)]);
    expect(plan.leftOut.map((l) => [l.item.number, l.reason])).toEqual([
      [1, 'no token'],
    ]);
  });

  test('a block with a code it does not know is left out but not counted as this one', () => {
    const plan = rebaseAllPlan([
      row({
        number: 1,
        allowedActions: [
          {
            action: 'bot_rebase',
            blocked: { code: 'something_new', message: 'Wait.' },
          },
          { action: 'bot_recreate' },
        ],
      }),
    ]);
    expect(plan.blockedReasons).toEqual([]);
    expect(plan.leftOut.map((l) => l.reason)).toEqual(['Wait.']);
  });

  test('uses the message the server blocked the action with', () => {
    const plan = rebaseAllPlan([
      row({
        number: 1,
        allowedActions: [
          {
            action: 'bot_rebase',
            blocked: { code: 'x', message: 'Conflicts need a human.' },
          },
          { action: 'bot_recreate' },
        ],
      }),
    ]);
    expect(plan.leftOut.map((l) => l.reason)).toEqual([
      'Conflicts need a human.',
    ]);
  });

  test('says so when the server offers no rebase at all', () => {
    const plan = rebaseAllPlan([row({ number: 1, allowedActions: [] })], {});
    expect(plan.leftOut.map((l) => l.reason)).toEqual([
      'No rebase is offered for this pull request.',
    ]);
  });

  test('leaves out nothing when every behind row can run', () => {
    const plan = rebaseAllPlan([
      row({ number: 1 }),
      row({ number: 2, outOfDate: false }),
    ]);
    expect(plan.leftOut).toEqual([]);
  });

  test('every behind row is either eligible or left out', () => {
    const plan = rebaseAllPlan(
      [row({ number: 1 }), row({ number: 2 }), row({ number: 3 })],
      { requested: (i) => i.number === 2 },
    );
    expect(plan.eligible.length + plan.leftOut.length).toBe(plan.behind);
  });
});

describe('leftOutLine', () => {
  test('counts the rows that can run and names each reason once', () => {
    expect(leftOutLine(2, ['Rebase requested.', 'Rebase requested.'])).toBe(
      '2 can be rebased. 2 are left out: Rebase requested.',
    );
    expect(leftOutLine(2, ['Rebase requested.'])).toBe(
      '2 can be rebased. 1 is left out: Rebase requested.',
    );
  });
});
