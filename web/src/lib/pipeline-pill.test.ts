import { describe, expect, test } from 'bun:test';
import type { Check } from './pipeline-checks';
import { pipelinePill } from './pipeline-pill';

const check = (name: string, over: Partial<Check> = {}): Check => ({
  name,
  status: 'completed',
  conclusion: 'success',
  url: 'https://alpha.example/c',
  ...over,
});
const going = { status: 'in_progress', conclusion: '' };

describe('the pill a dialog header draws', () => {
  test.each(['pull_request', 'main_branch'] as const)(
    'counts done over total while a %s run is going',
    (kind) => {
      const pill = pipelinePill(kind, [check('a'), check('b', going)]);
      expect(pill?.word).toBe('Running');
      expect(pill?.count).toBe('1/2');
    },
  );

  test('says Failed for a failed check', () => {
    expect(
      pipelinePill('pull_request', [check('a', { conclusion: 'failure' })])
        ?.word,
    ).toBe('Failed');
  });

  test('has nothing to draw for no checks', () => {
    expect(pipelinePill('main_branch', [])).toBeNull();
    expect(pipelinePill('pull_request', [])).toBeNull();
  });
});
