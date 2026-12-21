import { describe, expect, test } from 'bun:test';
import { findReads, judge } from './check-effective-ci';

describe('findReads', () => {
  test('finds a CI field read off a pull request item', () => {
    const text = [
      'const a = item.ci;',
      'const b = pr?.checks;',
      'if (pull.failingCi) {}',
      'return pullRequest.queuedOnly === true;',
    ].join('\n');

    expect(findReads(text)).toEqual([1, 2, 3, 4]);
  });

  test('leaves comments, filter state, other fields and writes alone', () => {
    const text = [
      '// item.ci is read here',
      '/* pr.checks',
      '   item.queuedOnly */',
      'const a = state.pr.ci;',
      'const b = item.cio;',
      'const c = item.title;',
      'const d = branch.ci;',
    ].join('\n');

    expect(findReads(text)).toEqual([]);
  });
});

describe('judge', () => {
  const reads = new Map([['web/src/lib/a.ts', [3]]]);

  test('passes when every reader is the resolver or listed', () => {
    expect(judge(reads, ['web/src/lib/a.ts'])).toEqual([]);
    expect(judge(new Map([['web/src/lib/effective-ci.ts', [9]]]), [])).toEqual(
      [],
    );
  });

  test('fails on a reader that is neither', () => {
    const [problem] = judge(reads, []);

    expect(problem).toContain('web/src/lib/a.ts:3');
    expect(problem).toContain('effectiveCi');
  });

  test('fails on a listed file that no longer reads', () => {
    const [problem] = judge(new Map(), ['web/src/lib/gone.ts']);

    expect(problem).toContain('web/src/lib/gone.ts');
    expect(problem).toContain('remove it');
  });
});
