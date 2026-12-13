/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

const {
  carriedOverLock,
  dependabotBlockedForForge,
  dependabotBlockedReason,
  lockFromActionError,
  forgeLockReason,
  isReadRow,
  rerunBlockedLock,
  restBudgetOf,
  spentLimit,
} = await import('./forge-lock');

const NOW = Date.parse('2026-10-22T12:00:00Z');
const spent = (resetsAt: string) => ({
  limit: 5000,
  remaining: 0,
  resetsAt,
});
const host = (over: Record<string, unknown> = {}) => ({
  forge: 'github',
  reachable: true,
  ...over,
});

describe('forgeLockReason', () => {
  test('a healthy host, or none of that kind, is not locked', () => {
    expect(forgeLockReason([host()], 'github', { now: NOW })).toBeNull();
    expect(forgeLockReason([host()], 'forgejo', { now: NOW })).toBeNull();
    expect(forgeLockReason(undefined, 'github', { now: NOW })).toBeNull();
  });

  test('an unreachable host locks, and an entry silent on reachability does not', () => {
    expect(
      forgeLockReason([host({ reachable: false })], 'github', { now: NOW })
        ?.code,
    ).toBe('forge_unreachable');
    expect(
      forgeLockReason([{ forge: 'github' } as never], 'github', { now: NOW }),
    ).toBeNull();
  });

  test('a spent budget locks until its reset, then no longer', () => {
    const forges = [
      host({
        rateLimits: [{ name: 'rest', ...spent('2026-10-22T12:30:00Z') }],
      }),
    ];
    const lock = forgeLockReason(forges, 'github', { now: NOW });
    expect(lock?.code).toBe('rate_limited');
    expect(lock?.resetsAt).toBe('2026-10-22T12:30:00Z');
    expect(
      forgeLockReason(forges, 'github', { now: NOW + 31 * 60_000 }),
    ).toBeNull();
  });

  test('REST and GraphQL are judged on their own budget', () => {
    const forges = [
      host({
        rateLimits: [{ name: 'graphql', ...spent('2026-10-22T12:30:00Z') }],
      }),
    ];
    expect(
      forgeLockReason(forges, 'github', { now: NOW, budget: 'rest' }),
    ).toBeNull();
    expect(
      forgeLockReason(forges, 'github', { now: NOW, budget: 'graphql' })?.code,
    ).toBe('rate_limited');
  });

  test('with several hosts it locks only when all refuse, and reports the earliest reset', () => {
    const late = host({
      rateLimits: [{ name: 'rest', ...spent('2026-10-22T14:00:00Z') }],
    });
    const early = host({
      rateLimits: [{ name: 'rest', ...spent('2026-10-22T12:10:00Z') }],
    });
    expect(forgeLockReason([late, host()], 'github', { now: NOW })).toBeNull();
    expect(
      forgeLockReason([late, early], 'github', { now: NOW })?.resetsAt,
    ).toBe('2026-10-22T12:10:00Z');
  });

  test('a rate limit outranks an unreachable host in the report', () => {
    const lock = forgeLockReason(
      [
        host({ reachable: false }),
        host({
          rateLimits: [{ name: 'rest', ...spent('2026-10-22T12:10:00Z') }],
        }),
      ],
      'github',
      { now: NOW },
    );
    expect(lock?.code).toBe('rate_limited');
  });
});

describe('spentLimit', () => {
  const rest = spent('2026-10-22T12:10:00Z');
  const graphql = spent('2026-10-22T13:00:00Z');

  test('reads only the budget it is asked for', () => {
    const forges = [
      host({
        rateLimits: [
          { name: 'rest', ...rest },
          { name: 'graphql', ...graphql },
        ],
      }),
    ];
    expect(
      spentLimit(forges, 'github', { budget: 'rest', now: NOW }),
    ).toMatchObject(rest);
    expect(
      spentLimit(forges, 'github', { budget: 'graphql', now: NOW }),
    ).toMatchObject(graphql);
    expect(
      spentLimit(
        [host({ rateLimits: [{ name: 'graphql', ...graphql }] })],
        'github',
        {
          budget: 'rest',
          now: NOW,
        },
      ),
    ).toBeUndefined();
  });

  test('prefers a budget graded spent, and falls back to a reset still ahead', () => {
    const healthy = {
      ...spent('2026-10-22T13:30:00Z'),
      remaining: 4000,
    };
    const forges = [
      host({ rateLimits: [{ name: 'rest', ...healthy }] }),
      host({ rateLimits: [{ name: 'rest', ...rest }] }),
    ];
    expect(
      spentLimit(forges, 'github', { budget: 'rest', now: NOW }),
    ).toMatchObject(rest);
  });

  test('skips a limit that has passed, and other forges', () => {
    const forges = [
      host({
        rateLimits: [{ name: 'rest', ...spent('2026-10-22T11:00:00Z') }],
      }),
      {
        ...host({ rateLimits: [{ name: 'rest', ...graphql }] }),
        forge: 'forgejo',
      },
      host({ rateLimits: [{ name: 'rest', ...rest }] }),
    ];
    expect(
      spentLimit(forges, 'github', { budget: 'rest', now: NOW }),
    ).toMatchObject(rest);
  });
});

const row = (actions: unknown[], over: Record<string, unknown> = {}) =>
  ({ forge: 'github', allowedActions: actions, ...over }) as never;
const block = (action: string, code: string, message = 'why') => ({
  action,
  blocked: { code, message },
});

describe('dependabotBlockedReason', () => {
  test('reads the block on either Dependabot action', () => {
    const code = 'dependabot_unavailable';
    for (const actions of [
      [block('bot_rebase', code, 'no token'), { action: 'bot_recreate' }],
      [block('bot_recreate', code, 'no token')],
    ])
      expect(dependabotBlockedReason(row(actions))).toBe('no token');
  });

  test('an open action, an absent one and no list at all block nothing', () => {
    expect(
      dependabotBlockedReason(
        row([{ action: 'bot_rebase' }, { action: 'bot_recreate' }]),
      ),
    ).toBeUndefined();
    expect(dependabotBlockedReason(row([]))).toBeUndefined();
    expect(
      dependabotBlockedReason({ forge: 'github' } as never),
    ).toBeUndefined();
  });

  test('a code it does not know, or another block, is not this block', () => {
    expect(
      dependabotBlockedReason(row([block('bot_recreate', 'something_new')])),
    ).toBeUndefined();
    expect(
      dependabotBlockedReason(
        row([block('bot_recreate', 'forge_unreachable')]),
      ),
    ).toBeUndefined();
    expect(
      dependabotBlockedReason(row([block('merge', 'dependabot_unavailable')])),
    ).toBeUndefined();
  });
});

describe('dependabotBlockedForForge', () => {
  const dep = { code: 'dependabot_unavailable', message: 'needs a token' };

  test('a forge entry listing the block carries its message', () => {
    const forges = [host({ blocks: [dep] }), host({ forge: 'forgejo' })];
    expect(dependabotBlockedForForge(forges, 'github')).toBe('needs a token');
    expect(dependabotBlockedForForge(forges, 'forgejo')).toBeUndefined();
  });

  test('absent, empty or no forges is no block', () => {
    expect(dependabotBlockedForForge([host()], 'github')).toBeUndefined();
    expect(
      dependabotBlockedForForge([host({ blocks: [] })], 'github'),
    ).toBeUndefined();
    expect(dependabotBlockedForForge(undefined, 'github')).toBeUndefined();
  });

  test('a code it does not know never locks', () => {
    const forges = [
      host({ blocks: [{ code: 'something_new', message: 'x' }] }),
    ];
    expect(dependabotBlockedForForge(forges, 'github')).toBeUndefined();
  });

  test('an unreachable forge still carries it', () => {
    const forges = [host({ reachable: false, blocks: [dep] })];
    expect(dependabotBlockedForForge(forges, 'github')).toBe('needs a token');
  });

  test('a known code with an empty message still locks', () => {
    const forges = [host({ blocks: [{ code: dep.code, message: '' }] })];
    expect(dependabotBlockedForForge(forges, 'github')).toBe('');
  });

  test('any host of the kind carrying it locks', () => {
    const forges = [host(), host({ blocks: [dep] })];
    expect(dependabotBlockedForForge(forges, 'github')).toBe('needs a token');
  });
});

describe('rerunBlockedLock', () => {
  test('reads the block on rerun_checks as its own kind of lock', () => {
    const lock = rerunBlockedLock(
      row([block('rerun_checks', 'rerun_unsupported', 'no route')]),
    );
    expect(lock).toEqual({ code: 'rerun_unsupported', reason: 'no route' });
  });

  test('an open or absent rerun, or another code, blocks nothing', () => {
    expect(rerunBlockedLock(row([{ action: 'rerun_checks' }]))).toBeNull();
    expect(rerunBlockedLock(row([]))).toBeNull();
    expect(
      rerunBlockedLock(row([block('rerun_checks', 'something_new')])),
    ).toBeNull();
  });

  test('a forge that is unreachable keeps precedence', () => {
    const item = row([block('rerun_checks', 'forge_unreachable')]);
    expect(rerunBlockedLock(item)).toBeNull();
    expect(
      forgeLockReason([host({ reachable: false })], 'github', { now: NOW })
        ?.code,
    ).toBe('forge_unreachable');
  });
});

describe('lockFromActionError', () => {
  test('turns the rerun block code into a lock with the server message', () => {
    expect(
      lockFromActionError({ code: 'rerun_unsupported', message: 'no route' }),
    ).toEqual({ code: 'rerun_unsupported', reason: 'no route' });
  });

  test('anything else, known or not, is not a block', () => {
    for (const code of [
      'forge_unreachable',
      'conflict',
      'brand_new',
      undefined,
    ])
      expect(lockFromActionError({ code, message: 'x' })).toBeNull();
  });
});

describe('a forge that is still starting up', () => {
  test('locks a write with a reason that says it is loading, not unreachable', () => {
    const lock = forgeLockReason(
      [host({ reachable: false, starting: true })],
      'github',
      { now: NOW },
    );
    expect(lock?.code).toBe('forge_starting');
    expect(lock?.reason).toMatch(/still loading/i);
    expect(lock?.reason).not.toMatch(/try again/i);
    expect(lock?.reason).not.toMatch(/can't be reached/);
  });
});

describe('carriedOverLock', () => {
  const since = '2026-10-22T11:50:00Z';

  test('is nothing while every host answers, or for another kind', () => {
    expect(carriedOverLock([host()], 'github')).toBeNull();
    expect(carriedOverLock([host({ reachable: false })], 'forgejo')).toBeNull();
    expect(carriedOverLock(undefined, 'github')).toBeNull();
  });

  test('is set when any host of the kind can not be asked, with its since-time', () => {
    const down = host({ reachable: false, staleSince: since });
    expect(carriedOverLock([host(), down], 'github')).toEqual({
      lock: expect.objectContaining({ code: 'forge_unreachable' }),
      staleSince: since,
    });
    expect(
      carriedOverLock([host({ starting: true })], 'github')?.lock.code,
    ).toBe('forge_starting');
  });

  test('a spent budget says nothing about how old the rows are', () => {
    const forges = [
      host({
        rateLimits: [{ name: 'rest', ...spent('2026-10-22T12:30:00Z') }],
      }),
    ];
    expect(carriedOverLock(forges, 'github')).toBeNull();
  });
});
const ODD = ['constructor', 'toString', '__proto__', 'hasOwnProperty'];

describe('forgeLockReason forge names', () => {
  test.each(ODD)(
    'a rate-limited forge named %s is named by its id',
    (forge) => {
      const lock = forgeLockReason(
        [
          host({
            forge,
            rateLimits: [{ name: 'rest', ...spent('2026-10-22T13:00:00Z') }],
          }),
        ],
        forge,
        { now: NOW },
      );
      expect(lock?.code).toBe('rate_limited');
      expect(lock?.reason).toContain(forge);
    },
  );
});

// A forge on its first read has no rows to be sure of: nothing it doesn't list
// is known to be gone.
describe('a slow forge', () => {
  test('never read, it locks as one still starting does', () => {
    const forges = [host({ cause: 'slow' })];
    expect(forgeLockReason(forges, 'github', { now: NOW })?.code).toBe(
      'forge_starting',
    );
    expect(carriedOverLock(forges, 'github')?.lock.code).toBe('forge_starting');
  });

  test('with rows read before, it stays open', () => {
    const forges = [
      host({ cause: 'slow', rowsReadAt: '2026-10-22T11:55:00Z' }),
    ];
    expect(forgeLockReason(forges, 'github', { now: NOW })).toBeNull();
  });
});

test('a host refused for its rate limit does not say it can not be reached (#6344)', () => {
  const lock = forgeLockReason(
    [host({ reachable: false, errorKind: 'rate_limited' })],
    'github',
    { now: NOW },
  );
  expect(lock?.code).toBe('forge_unreachable');
  expect(lock?.reason).toBe(
    "This forge's rate limit stopped the last read, so this waits for the next one.",
  );
});

const reset = '2026-10-22T12:30:00Z';
const lockedRest = {
  scope: 'rest',
  code: 'rate_limited',
  actions: ['merge', 'close'],
  resetsAt: reset,
};
const refused = (over: Record<string, unknown> = {}) =>
  host({
    reachable: false,
    errorKind: 'rate_limited',
    staleSince: '2026-10-22T11:00:00Z',
    rateLimits: [{ name: 'rest', ...spent(reset) }],
    ...over,
  });

describe('forgeLockReason with an actionLock (#6348)', () => {
  const at = (budget: 'rest' | 'graphql', over: Record<string, unknown>) =>
    forgeLockReason([refused(over)], 'github', { now: NOW, budget });

  test('locks only the actions of the spent budget, whatever reachable says', () => {
    expect(at('rest', { actionLock: lockedRest })?.code).toBe('rate_limited');
    expect(at('rest', { actionLock: lockedRest })?.resetsAt).toBe(reset);
    expect(at('graphql', { actionLock: lockedRest })).toBeNull();
  });

  test('lifts at the reset', () => {
    expect(
      forgeLockReason([refused({ actionLock: lockedRest })], 'github', {
        now: NOW + 31 * 60_000,
      }),
    ).toBeNull();
  });

  test('a refused refresh with nothing spent locks nothing', () => {
    const left = { name: 'rest', limit: 5000, remaining: 9, resetsAt: reset };
    expect(at('rest', { rateLimits: [left] })).toBeNull();
  });

  test('an older server, no actionLock, keeps the unreachable lock', () => {
    expect(forgeLockReason([host({ reachable: false })], 'github')?.code).toBe(
      'forge_unreachable',
    );
  });

  test('an unknown failure locks the forge but not a row read since', () => {
    const forges = [
      host({
        reachable: false,
        errorKind: 'unknown',
        actionLock: {
          scope: 'all',
          code: 'forge_unreachable',
          actions: ['merge'],
        },
      }),
    ];
    expect(forgeLockReason(forges, 'github')?.code).toBe('forge_unreachable');
    expect(forgeLockReason(forges, 'github', { readRow: true })).toBeNull();
    expect(carriedOverLock(forges, 'github', { readRow: true })).toBeNull();
  });

  test('rows after a refused refresh are an earlier answer', () => {
    expect(carriedOverLock([refused()], 'github')?.lock.code).toBe(
      'rate_limit_refused',
    );
  });
});

describe('isReadRow', () => {
  test('only a row the server blocks nowhere as unreachable', () => {
    expect(isReadRow({ allowedActions: [{ action: 'merge' }] })).toBe(true);
    expect(
      isReadRow({
        allowedActions: [
          { action: 'merge', blocked: { code: 'forge_unreachable' } },
        ],
      } as never),
    ).toBe(false);
    expect(isReadRow({})).toBe(false);
  });
});

describe('restBudgetOf', () => {
  const rest = {
    name: 'rest' as const,
    limit: 5000,
    remaining: 10,
    resetsAt: 'x',
  };
  test('is the REST budget of the forge kind asked for', () => {
    const forges = [
      { forge: 'forgejo', rateLimits: [] },
      { forge: 'github', rateLimits: [rest] },
    ] as never;
    expect(restBudgetOf(forges, 'github')).toEqual(rest);
  });
  test('is undefined when the forge reported none', () => {
    expect(restBudgetOf([{ forge: 'github' }], 'github')).toBeUndefined();
    expect(restBudgetOf([], 'github')).toBeUndefined();
  });
});
