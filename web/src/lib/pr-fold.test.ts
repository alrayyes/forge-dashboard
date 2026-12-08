/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { type CheckCounts, checkSegments } from './check-counts';
import { factsOf } from './check-facts-fixture';
import type { Check } from './pipeline-checks';
import {
  foldPullRequest,
  type PullRequestFold,
  parseRunAwaitingApproval,
} from './pr-fold';
import { ciPillModel } from './ui/ci-pill-model';

function jobs(...states: string[]): Check[] {
  return states.map((state, i) => ({
    name: `job ${i}`,
    url: `https://forge.example/run/${i}`,
    ...factsOf(state),
  }));
}

// The pill a pull request draws is pending, failure or success, with a held
// job as its own flag. The branch fold's statuses map onto that.
describe('foldPullRequest ci', () => {
  const cases: [string, string[], PullRequestFold['ci']][] = [
    ['success', ['success'], 'success'],
    ['skipped beside successes', ['success', 'skipped'], 'success'],
    ['failure', ['failure'], 'failure'],
    ['timed out', ['timed_out'], 'failure'],
    ['failure beside a running job', ['failure', 'running'], 'failure'],
    ['running', ['running'], 'pending'],
    ['waiting', ['queued'], 'pending'],
    ['cancelled beside a job still going', ['cancelled', 'running'], 'pending'],
    ['held alone', ['awaiting_approval'], 'pending'],
    ['held beside a success', ['awaiting_approval', 'success'], 'pending'],
  ];

  for (const [name, states, want] of cases) {
    test(name, () => {
      expect(foldPullRequest('not_waiting', jobs(...states))?.ci).toBe(want);
    });
  }
});

// GitHub counts a run held as action_required as a failure in the rollup and
// says runAwaitingApproval is waiting beside it, whatever else the commit has: the
// flag survives a real failure, and a held run beside running jobs is still a
// failure.
describe('foldPullRequest with a run waiting for approval', () => {
  const cases: [string, string[], string, boolean][] = [
    ['held alone', ['awaiting_approval'], 'failure', true],
    [
      'held beside a success',
      ['awaiting_approval', 'success'],
      'failure',
      true,
    ],
    [
      'held beside a running job',
      ['awaiting_approval', 'running'],
      'failure',
      true,
    ],
    [
      'held beside a queued job',
      ['awaiting_approval', 'queued'],
      'failure',
      true,
    ],
    [
      'held beside a failure',
      ['awaiting_approval', 'failure'],
      'failure',
      true,
    ],
    [
      'held beside a cancelled job',
      ['awaiting_approval', 'cancelled'],
      'failure',
      true,
    ],
    ['no held run', ['success'], 'success', false],
    ['a failure with nothing held', ['failure'], 'failure', false],
  ];

  for (const [name, states, ci, awaiting] of cases) {
    test(name, () => {
      const fold = foldPullRequest('waiting', jobs(...states));

      expect(fold?.ci).toBe(ci as PullRequestFold['ci']);
      expect(fold?.awaiting).toBe(awaiting);
    });
  }
});

// Where runAwaitingApproval is not_waiting, a job waiting to be approved is
// a pending one, and the pill says so without the approval wording.
describe('foldPullRequest with no run waiting for approval', () => {
  const cases: [string, string[], string][] = [
    ['held alone', ['awaiting_approval'], 'pending'],
    ['held beside a success', ['awaiting_approval', 'success'], 'pending'],
    ['held beside a running job', ['awaiting_approval', 'running'], 'pending'],
    ['held beside a failure', ['awaiting_approval', 'failure'], 'failure'],
  ];

  for (const [name, states, ci] of cases) {
    test(name, () => {
      const fold = foldPullRequest('not_waiting', jobs(...states));

      expect(fold?.ci).toBe(ci as PullRequestFold['ci']);
      expect(fold?.awaiting).toBe(false);
    });
  }
});

describe('foldPullRequest other jobs', () => {
  test('a failure beside a cancelled job is a failure', () => {
    expect(foldPullRequest('waiting', jobs('failure', 'cancelled'))?.ci).toBe(
      'failure',
    );
  });

  test('a status the page does not know is unknown, and not a pass', () => {
    const odd: Check = { name: 'odd', url: '', status: 'pending' };
    const fold = foldPullRequest('not_waiting', [odd]);

    expect(fold?.ci).toBe('pending');
    expect(fold?.counts.unknown).toBe(1);
  });
});

// A run that was only cancelled reads as cancelled: the branch fold's reading,
// the word the dialog lists the job with, and what both servers send.
describe('foldPullRequest on a cancelled run', () => {
  test('cancelled alone', () => {
    for (const answer of ['waiting', 'not_waiting'] as const) {
      expect(foldPullRequest(answer, jobs('cancelled'))).toEqual({
        ci: 'cancelled',
        awaiting: false,
        counts: {
          passed: 0,
          skipped: 0,
          running: 0,
          waiting: 0,
          failed: 0,
          unknown: 0,
          cancelled: 1,
          held: 0,
          notStarted: 0,
        },
      });
    }
  });

  test('cancelled beside a success', () => {
    expect(
      foldPullRequest('not_waiting', jobs('cancelled', 'success'))?.ci,
    ).toBe('cancelled');
  });
});

describe('foldPullRequest leaves to the server', () => {
  test('no jobs', () => {
    expect(foldPullRequest('waiting', [])).toBeNull();
  });
});

describe('foldPullRequest counts', () => {
  test('are the branch fold counts', () => {
    expect(
      foldPullRequest(
        'waiting',
        jobs('success', 'skipped', 'running', 'queued', 'failure'),
      )?.counts,
    ).toEqual({
      passed: 2,
      skipped: 1,
      running: 1,
      waiting: 1,
      failed: 1,
      unknown: 0,
      cancelled: 0,
      held: 0,
      notStarted: 0,
    });
  });
});

// Every job is in exactly one count, so the segments a pill draws add up to the
// jobs its dialog lists, in every mix and on every forge (#4064).
describe('foldPullRequest counts add up to the jobs listed (#4064)', () => {
  const sum = (counts: CheckCounts): number => {
    const segments = checkSegments(counts);
    expect(segments.every((s) => s.n > 0)).toBe(true);

    return segments.reduce((total, s) => total + s.n, 0);
  };

  const cases: [string, string[]][] = [
    ['passed beside a cancelled job', ['success', 'success', 'cancelled']],
    ['a cancelled job beside a running one', ['cancelled', 'running']],
    ['a cancelled job beside a failure', ['cancelled', 'failure', 'success']],
    ['a held job beside a success', ['awaiting_approval', 'success']],
    ['a held job beside a failure', ['awaiting_approval', 'failure']],
    ['a held job beside a cancelled one', ['awaiting_approval', 'cancelled']],
    ['a held job beside a queued one', ['awaiting_approval', 'queued']],
    [
      'skipped beside cancelled and held',
      ['skipped', 'cancelled', 'awaiting_approval'],
    ],
  ];

  for (const [name, states] of cases) {
    test(name, () => {
      for (const answer of ['waiting', 'not_waiting'] as const) {
        const fold = foldPullRequest(answer, jobs(...states));
        expect(sum((fold as PullRequestFold).counts)).toBe(states.length);
      }
    });
  }

  test('a cancelled and a held job have their own counts', () => {
    const fold = foldPullRequest(
      'waiting',
      jobs('success', 'cancelled', 'awaiting_approval'),
    );

    expect(fold?.counts.cancelled).toBe(1);
    expect(fold?.counts.held).toBe(1);
    expect(fold?.awaiting).toBe(true);
  });

  // Every sequence of up to five jobs drawn from every state a job can be in.
  test('always, for every mix of states', () => {
    const states = [
      'success',
      'skipped',
      'running',
      'queued',
      'failure',
      'timed_out',
      'cancelled',
      'awaiting_approval',
    ];
    const mixes: string[][] = [[]];
    for (let size = 0; size < 5; size++) {
      for (const mix of mixes.filter((m) => m.length === size)) {
        for (const state of states) mixes.push([...mix, state]);
      }
    }

    for (const mix of mixes.filter((m) => m.length > 0)) {
      for (const answer of ['waiting', 'not_waiting'] as const) {
        const fold = foldPullRequest(answer, jobs(...mix));
        expect(sum((fold as PullRequestFold).counts)).toBe(mix.length);
      }
    }
  }, 30_000);
});

// Forgejo leaves a job whose needs failed blocked in the finished run and says
// pending for it. The run's own facts say the run is over, so nothing will
// start that job: it is no wait, and the pill is a plain failure.
describe('foldPullRequest, blocked jobs of a failed run', () => {
  const sum = (c?: Record<string, number>) =>
    c
      ? c.passed +
        c.running +
        c.waiting +
        c.failed +
        c.unknown +
        c.cancelled +
        c.held +
        c.notStarted
      : 0;
  const failedRun = {
    runId: 455,
    runAttempt: 1,
    status: 'completed',
    conclusion: 'failure',
  };
  const inRun = (check: Check, runId = 455, runAttempt = 1): Check => ({
    ...check,
    runId,
    runAttempt,
  });

  test('queued jobs of a failed run are not waiting', () => {
    const checks = [
      inRun(jobs('failure')[0]),
      inRun({ ...jobs('queued')[0], name: 'blocked' }),
    ];
    const fold = foldPullRequest('not_waiting', checks, [failedRun]);

    expect(fold?.ci).toBe('failure');
    expect(fold?.counts.waiting).toBe(0);
    expect(fold?.counts.failed).toBe(1);
  });

  test('they are counted as not started, so the counts add up (#4064)', () => {
    const checks = [
      inRun(jobs('failure')[0]),
      inRun({ ...jobs('queued')[0], name: 'blocked' }),
      inRun({ ...jobs('queued')[0], name: 'blocked too' }),
    ];
    const fold = foldPullRequest('not_waiting', checks, [failedRun]);

    expect(fold?.ci).toBe('failure');
    expect(fold?.counts.notStarted).toBe(2);
    expect(sum(fold?.counts)).toBe(checks.length);
  });

  test('a queued job of a run still going keeps waiting', () => {
    const going = {
      ...failedRun,
      status: 'in_progress',
      conclusion: undefined,
    };
    const checks = [
      inRun(jobs('failure')[0]),
      inRun({ ...jobs('queued')[0], name: 'next' }),
    ];
    const fold = foldPullRequest('not_waiting', checks, [going]);

    expect(fold?.counts.waiting).toBe(1);
  });

  test('a rerun of the run keeps its queued jobs waiting', () => {
    const checks = [
      inRun(jobs('failure')[0]),
      inRun({ ...jobs('queued')[0], name: 'rerun' }, 455, 2),
    ];
    const fold = foldPullRequest('not_waiting', checks, [failedRun]);

    expect(fold?.counts.waiting).toBe(1);
  });

  test('a queued job of another run keeps waiting', () => {
    const checks = [
      inRun(jobs('failure')[0]),
      inRun({ ...jobs('queued')[0], name: 'other' }, 456),
    ];
    const fold = foldPullRequest('not_waiting', checks, [failedRun]);

    expect(fold?.counts.waiting).toBe(1);
  });

  test('without run facts a queued job waits as before', () => {
    const checks = [inRun(jobs('failure')[0]), inRun(jobs('queued')[0])];

    expect(foldPullRequest('not_waiting', checks)?.counts.waiting).toBe(1);
  });

  test('a queued job with no run id is not matched by a run with none', () => {
    const noRun = { status: 'completed', conclusion: 'failure' };
    const checks = [jobs('failure')[0], jobs('queued')[0]];
    const fold = foldPullRequest('not_waiting', checks, [noRun]);

    expect(fold?.counts.waiting).toBe(1);
  });
});

describe('foldPullRequest cancelled count (#3395)', () => {
  test('counts the cancelled jobs beside the passed ones', () => {
    const fold = foldPullRequest(
      'not_waiting',
      jobs('success', 'success', 'cancelled', 'cancelled', 'cancelled'),
    );

    expect(fold?.ci).toBe('cancelled');
    expect(fold?.counts.passed).toBe(2);
    expect(fold?.counts.cancelled).toBe(3);
  });
});

describe('foldPullRequest by the server answer (#5237)', () => {
  test('waiting reads a held run as a failure waiting for approval', () => {
    const fold = foldPullRequest('waiting', jobs('awaiting_approval'));

    expect(fold?.ci).toBe('failure');
    expect(fold?.awaiting).toBe(true);
  });

  test('not_waiting reads a held run as pending', () => {
    const fold = foldPullRequest('not_waiting', jobs('awaiting_approval'));

    expect(fold?.ci).toBe('pending');
    expect(fold?.awaiting).toBe(false);
  });

  test('unknown is neither waiting nor approved', () => {
    const fold = foldPullRequest('unknown', jobs('awaiting_approval'));

    expect(fold?.ci).toBe('pending');
    expect(fold?.awaiting).toBe(false);
  });
});

describe('parseRunAwaitingApproval (#5237)', () => {
  test('reads the three tokens the server sends', () => {
    expect(parseRunAwaitingApproval('waiting')).toBe('waiting');
    expect(parseRunAwaitingApproval('not_waiting')).toBe('not_waiting');
    expect(parseRunAwaitingApproval('unknown')).toBe('unknown');
  });

  test('reads anything else as unknown', () => {
    for (const odd of [undefined, null, '', 'yes', 'no', true, 'Waiting', 3]) {
      expect(parseRunAwaitingApproval(odd)).toBe('unknown');
    }
  });
});

// Only a job list tells a queued check from a running one, so only a fold of
// one may let the pill say Queued (#6293).
describe('foldPullRequest reportsQueued', () => {
  const cases: [string, string[], boolean][] = [
    ['a queued job', ['success', 'queued'], true],
    ['only running jobs', ['running'], false],
    ['a queued job beside a running one', ['queued', 'running'], false],
    ['a queued job beside an unreadable one', ['queued', 'unknown'], false],
    ['no job waiting', ['success'], false],
  ];
  for (const [name, states, want] of cases) {
    test(name, () => {
      const fold = foldPullRequest('unknown', jobs(...states));

      expect(fold?.reportsQueued === true).toBe(want);
    });
  }

  // A required check nothing reported says nothing either way: it neither makes
  // a pill Queued nor stops a really queued job from doing so. It can come
  // unmarked, as a queued check with no page, job or run.
  const unreported: [string, Check][] = [
    [
      'marked as not reported',
      { name: 'ci', url: '', status: 'queued', notReported: true },
    ],
    ['listed with nothing to open', { name: 'ci', url: '', status: 'queued' }],
  ];
  for (const [name, check] of unreported) {
    for (const [beside, want] of [
      ['success', false],
      ['queued', true],
      ['running', false],
    ] as const) {
      test(`a required check ${name}, beside a ${beside} job`, () => {
        const fold = foldPullRequest('unknown', [...jobs(beside), check]);

        expect(fold?.reportsQueued === true).toBe(want);
      });
    }
  }
});

// The popover calls only a really queued job queued (#6293).
describe('the popover of a pill with an unreported check', () => {
  const kinds: [string, Check][] = [
    [
      'marked as not reported',
      { name: 'ci', url: '', status: 'queued', notReported: true },
    ],
    ['listed with nothing to open', { name: 'ci', url: '', status: 'queued' }],
  ];
  for (const [name, check] of kinds) {
    for (const [cls, beside, first] of [
      ['pending', ['queued'], []],
      ['failure', ['failure', 'queued'], ['1 check failed']],
    ] as const) {
      test(`counts it apart on a ${cls} pill, ${name}`, () => {
        const fold = foldPullRequest('unknown', [...jobs(...beside), check]);
        const { tip } = ciPillModel({
          cls,
          glyph: 'running',
          word: 'Running',
          counts: fold?.counts,
          reportsQueued: fold?.reportsQueued,
        });

        expect(tip?.rows.map((row) => row.text)).toEqual([
          ...first,
          '1 check queued',
          '1 check not reported',
        ]);
      });
    }
  }
});
