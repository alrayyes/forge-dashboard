import { describe, expect, test } from 'bun:test';
import { defaultSpecFile, loadSpec } from '../tests/mock-spec/spec-file';
import { SpecValidator } from '../tests/mock-spec/spec-validator';
import { bodies, SIZES } from './perf-board/board';
import { judge, LIMITS, STEPS, scaled, TARGET_MS } from './perf-board/limits';

describe('the made-up board', () => {
  const board = bodies();
  const json = (path: string) => JSON.parse(board[path]);

  test('is large', () => {
    expect(SIZES.repos).toBeGreaterThanOrEqual(36);
    expect(json('/api/v1/dashboard').issues).toHaveLength(SIZES.openIssues);
    for (const query of ['', '?titles=true']) {
      expect(
        json(`/api/v1/issues/closed/compact${query}`).items.repo,
      ).toHaveLength(SIZES.closedIssues);
      expect(
        json(`/api/v1/pull-requests/closed/compact${query}`).items.repo,
      ).toHaveLength(SIZES.closedPulls);
    }
  });

  test('spreads its rows over every repository', () => {
    const rows = [
      json('/api/v1/dashboard').issues,
      json('/api/v1/dashboard').pullRequests,
      json('/api/v1/issues/closed/compact').repos,
      json('/api/v1/pull-requests/closed/compact').repos,
    ];
    for (const list of rows) {
      const used = new Set(list.map((row: { repo: string }) => row.repo));
      expect(used.size).toBe(SIZES.repos);
    }
  });

  // The server pages them, so the page draws 25 of a list of 10,000.
  test('has a page of 10,000 milestones', () => {
    expect(json('/api/v1/milestones')).toMatchObject({ total: 10_000 });
    expect(json('/api/v1/milestones').milestones).toHaveLength(25);
    expect(json('/api/v1/milestones?q=4321').milestones).toHaveLength(1);
  });

  test('matches api/openapi.yaml', () => {
    const validator = new SpecValidator(loadSpec(defaultSpecFile()));
    for (const [path, body] of Object.entries(board)) {
      const verdict = validator.validate({
        method: 'GET',
        path: path.split('?')[0],
        status: 200,
        body: JSON.parse(body),
        hasBody: true,
      });
      expect({ path, verdict }).toEqual({ path, verdict: { kind: 'ok' } });
    }
  });
});

describe('the verdict', () => {
  const limits = { open: { '1x': 1000, '4x': 3000, ticket: '#1' } };
  const at = (ms: number) => [{ step: 'open', rate: '1x' as const, ms }];
  const rates = ['1x'] as const;

  test('passes a task within its limit', () => {
    expect(judge(at(400), limits, rates)).toEqual({
      failures: [],
      overTarget: [],
      canLower: [],
    });
  });

  test('fails a task over its limit', () => {
    expect(judge(at(1001), limits, rates).failures).toEqual([
      'open at 1x: longest task 1001 ms, limit 1000 ms',
    ]);
  });

  test('fails a step that was not measured', () => {
    expect(judge([], limits, rates).failures).toEqual([
      'open at 1x: not measured',
    ]);
  });

  test('fails a measured step that has no limit', () => {
    const measured = [...at(1), { step: 'new', rate: '1x' as const, ms: 1 }];
    expect(judge(measured, limits, rates).failures).toEqual([
      'new at 1x: no limit in scripts/perf-board/limits.ts',
    ]);
  });

  test('names a task over the target that its limit lets through', () => {
    expect(judge(at(700), limits, rates).overTarget).toEqual([
      'open at 1x: 700 ms, over the 500 ms target (#1)',
    ]);
  });

  test('says when a limit above the target can come down', () => {
    const wide = { open: { '1x': 8000, '4x': 9000, ticket: '#1' } };
    expect(judge(at(100), wide, rates).canLower).toEqual([
      'open at 1x: limit 8000 ms, measured 100 ms',
    ]);
  });
});

describe('a slower runner', () => {
  const limits = { open: { '1x': 500, '4x': 1500, ticket: '#1' } };

  test('PERF_LIMIT_SCALE multiplies every limit', () => {
    expect(scaled(limits, '2')).toEqual({
      open: { '1x': 1000, '4x': 3000, ticket: '#1' },
    });
  });

  test('the limits stand as written without it', () => {
    expect(scaled(limits, undefined)).toEqual(limits);
  });

  test.each(['', 'fast', '0', '0.5', 'Infinity'])(
    'it only loosens: "%s" is refused',
    (factor) => {
      expect(() => scaled(limits, factor)).toThrow('PERF_LIMIT_SCALE');
    },
  );
});

describe('the limits', () => {
  test('cover every step', () => {
    const sorted = (names: readonly string[]) =>
      names.toSorted((a, b) => a.localeCompare(b));
    expect(sorted(Object.keys(LIMITS))).toEqual(sorted(STEPS));
  });

  // Without a ticket, a new one-second block at normal speed has to fail, and
  // a three-second one at 4x.
  test('allow a long block only where a ticket says why', () => {
    for (const [step, limit] of Object.entries(LIMITS)) {
      if (limit['1x'] > 1000 || limit['4x'] > 3000)
        expect({ step, ticket: limit.ticket }).toEqual({
          step,
          ticket: expect.stringMatching(/^#\d+/),
        });
      expect(limit['1x']).toBeGreaterThanOrEqual(TARGET_MS);
    }
  });
});
