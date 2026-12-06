import { describe, expect, test } from 'bun:test';
import { flaky, type Report, summary } from './e2e-flaky';

const report: Report = {
  suites: [
    {
      specs: [],
      suites: [
        {
          specs: [
            {
              title: 'steady',
              file: 'a.spec.ts',
              line: 3,
              tests: [{ status: 'expected' }],
            },
            {
              title: 'wobbly',
              file: 'b.spec.ts',
              line: 9,
              tests: [{ status: 'flaky' }, { status: 'flaky' }],
            },
          ],
        },
      ],
    },
  ],
};

describe('e2e flaky summary', () => {
  test('names only the tests that passed on retry, once each', () => {
    expect(flaky(report)).toEqual(['tests/b.spec.ts:9 wobbly']);
  });
  test('says nothing when nothing was flaky', () => {
    expect(summary([])).toBe('');
  });
  test('lists each name', () => {
    expect(summary(['tests/b.spec.ts:9 wobbly'])).toContain(
      '- tests/b.spec.ts:9 wobbly',
    );
  });
});
