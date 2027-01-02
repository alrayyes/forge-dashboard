/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

const {
  budgetLeftText,
  budgetNamed,
  budgetResetText,
  isRateLimited,
  isRunningLow,
  pollCostText,
  rateLimitResetText,
  rateLimitSeverity,
  rateLimitWhy,
  showsOnOverview,
} = await import('./rate-limit');
const { formatTime } = await import('../time.svelte');

const now = Date.parse('2030-01-01T12:00:00Z');
const future = '2030-01-01T12:10:00Z';
const past = '2030-01-01T11:50:00Z';

const grade = (limit: number, remaining: number, resetsAt: string) =>
  rateLimitSeverity({ limit, remaining, resetsAt }, now);

describe('rateLimitSeverity', () => {
  test('plenty left is ok', () => {
    expect(grade(5000, 4000, future)).toBe('ok');
  });

  test('exactly 20% left is still ok', () => {
    expect(grade(5000, 1000, future)).toBe('ok');
  });

  test('just under 20% is a warning', () => {
    expect(grade(5000, 999, future)).toBe('warning');
  });

  test('exactly 5% left is a warning, not low yet', () => {
    expect(grade(5000, 250, future)).toBe('warning');
  });

  test('just under 5% is low', () => {
    expect(grade(5000, 249, future)).toBe('low');
  });

  test('one request left is low', () => {
    expect(grade(5000, 1, future)).toBe('low');
  });

  test('spent with the reset ahead is exceeded', () => {
    expect(grade(5000, 0, future)).toBe('exceeded');
  });

  test('spent but already reset is low, not exceeded', () => {
    expect(grade(5000, 0, past)).toBe('low');
  });

  test('spent with no usable reset time is exceeded', () => {
    expect(grade(5000, 0, '')).toBe('exceeded');
    expect(grade(5000, 0, 'not a date')).toBe('exceeded');
  });

  test('the clock decides, so the same reading flips at the reset', () => {
    const rl = { limit: 5000, remaining: 0, resetsAt: future };
    expect(rateLimitSeverity(rl, Date.parse(future) - 1)).toBe('exceeded');
    expect(rateLimitSeverity(rl, Date.parse(future))).toBe('low');
  });

  test('a zero limit with requests left is ok, not a division by zero', () => {
    expect(grade(0, 3, future)).toBe('ok');
  });
});

describe('isRateLimited', () => {
  test('is true only for a spent budget ahead of its reset', () => {
    const spent = { limit: 5000, remaining: 0, resetsAt: future };
    expect(isRateLimited(spent, now)).toBe(true);
    expect(isRateLimited({ ...spent, remaining: 10 }, now)).toBe(false);
    expect(isRateLimited(spent, Date.parse(future) + 1)).toBe(false);
    expect(isRateLimited(undefined, now)).toBe(false);
  });
});

describe('isRunningLow', () => {
  test('is true for a low budget with something left', () => {
    expect(
      isRunningLow({ limit: 5000, remaining: 100, resetsAt: future }, now),
    ).toBe(true);
  });

  test('is false for a spent budget, even one past its reset', () => {
    expect(
      isRunningLow({ limit: 5000, remaining: 0, resetsAt: past }, now),
    ).toBe(false);
    expect(
      isRunningLow({ limit: 5000, remaining: 0, resetsAt: future }, now),
    ).toBe(false);
  });

  test('is false once the reset has passed, since that reading is old (#6344)', () => {
    expect(
      isRunningLow({ limit: 5000, remaining: 100, resetsAt: past }, now),
    ).toBe(false);
  });

  test('is false for a warning', () => {
    expect(
      isRunningLow({ limit: 5000, remaining: 500, resetsAt: future }, now),
    ).toBe(false);
  });
});

describe('showsOnOverview', () => {
  const at = (remaining: number) => ({
    limit: 5000,
    remaining,
    resetsAt: future,
  });

  test('a budget with 20% or more left stays off the overview', () => {
    expect(showsOnOverview(at(5000), now)).toBe(false);
    expect(showsOnOverview(at(1000), now)).toBe(false);
  });

  test('under 20% left it shows, and so does a spent one', () => {
    expect(showsOnOverview(at(999), now)).toBe(true);
    expect(showsOnOverview(at(100), now)).toBe(true);
    expect(showsOnOverview(at(0), now)).toBe(true);
  });
});

describe('rateLimitWhy', () => {
  test('a budget with a help link says the forge counts requests and links to it', () => {
    const why = rateLimitWhy('GitHub', 'https://docs.github.example/limits');

    expect(why.text).toContain('GitHub gives each token a request budget');
    expect(why.text).toContain('refuses requests until the reset time');
    expect(why.text).not.toContain('proxy');
    expect(why.docsUrl).toBe('https://docs.github.example/limits');
  });

  test('a budget with no help link blames the proxy and links nowhere', () => {
    const why = rateLimitWhy('Forgejo', undefined);

    expect(why.text).toContain('Forgejo itself');
    expect(why.text).toContain('a proxy in front of it does');
    expect(why.docsUrl).toBeNull();
  });
});

describe('budgetNamed', () => {
  const rest = {
    name: 'rest' as const,
    limit: 10,
    remaining: 1,
    resetsAt: future,
  };
  const graphql = { ...rest, name: 'graphql' as const };

  test('finds a budget by name, in whatever order the list is', () => {
    expect(budgetNamed({ rateLimits: [graphql, rest] }, 'rest')).toBe(rest);
    expect(budgetNamed({ rateLimits: [graphql, rest] }, 'graphql')).toBe(
      graphql,
    );
  });

  test('is undefined when the forge reported no such budget, or none', () => {
    expect(budgetNamed({ rateLimits: [rest] }, 'graphql')).toBeUndefined();
    expect(budgetNamed({}, 'rest')).toBeUndefined();
  });
});

describe('rateLimitResetText', () => {
  test('names the forge, the reset time and the minutes left', () => {
    expect(rateLimitResetText('GitHub', future, now)).toMatch(
      /^GitHub API rate limit reached\. It resets at .+ \(in 10 min\)\.$/,
    );
  });

  test('says nothing without a time it can read', () => {
    expect(rateLimitResetText('GitHub', undefined, now)).toBeNull();
    expect(rateLimitResetText('GitHub', 'soon', now)).toBeNull();
  });
});

describe('pollCostText', () => {
  const budget = {
    name: 'graphql' as const,
    limit: 5000,
    remaining: 4000,
    resetsAt: future,
  };

  test('says what the last poll cost when the server knows', () => {
    expect(
      pollCostText({ ...budget, pollCost: { state: 'known', points: 7 } }),
    ).toBe('Last poll cost 7 points');
    expect(
      pollCostText({ ...budget, pollCost: { state: 'known', points: 1 } }),
    ).toBe('Last poll cost 1 point');
  });

  test('says nothing for an unknown cost, never a zero', () => {
    expect(
      pollCostText({ ...budget, pollCost: { state: 'unknown' } }),
    ).toBeNull();
  });

  test('says nothing for a budget that carries no cost', () => {
    expect(pollCostText({ ...budget, name: 'rest' })).toBeNull();
  });
});

describe('budgetLeftText', () => {
  const budget = (name: 'graphql' | 'rest', remaining = 4321) => ({
    name,
    limit: 5000,
    remaining,
    resetsAt: future,
  });

  test('a REST budget says what is left of the whole', () => {
    expect(budgetLeftText(budget('rest'))).toBe('4,321 of 5,000 left');
  });

  test('GraphQL counts points, not requests', () => {
    expect(budgetLeftText(budget('graphql'))).toBe(
      '4,321 of 5,000 points left',
    );
  });

  test('more left than the limit prints no ratio that cannot be true', () => {
    expect(budgetLeftText(budget('rest', 6000))).toBe('6,000 left');
  });
});

describe('budgetResetText', () => {
  const at = (seconds: number) => new Date(now + seconds * 1000).toISOString();

  test.each([-30, 0, 59])('%p seconds away is within a minute', (seconds) => {
    expect(budgetResetText(at(seconds), now)).toBe('resets within a minute');
  });

  test('further off, it names the time', () => {
    expect(budgetResetText(at(600), now)).toBe(
      `resets at ${formatTime(at(600))}`,
    );
  });
});
