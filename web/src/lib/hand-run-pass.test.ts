import { describe, expect, test } from 'bun:test';
import { type HandRun, passedByHand } from './hand-run-pass';

const NOW = Date.parse('2026-03-02T13:00:00Z');
const run = (over: Partial<HandRun> = {}): HandRun => ({
  id: 9,
  status: 'success' as const,
  url: 'https://forge.example/runs/9',
  commit: 'abc',
  startedAt: '2026-03-02T11:40:00Z',
  finishedAt: '2026-03-02T11:46:00Z',
  branch: 'main',
  ...over,
});

describe('passedByHand', () => {
  test('says the branch and time, and links the run', () => {
    const passed = passedByHand(run(), NOW, 'UTC');
    expect(passed?.text).toMatch(
      /^A run by hand on main passed at 11:46.*UTC\.$/,
    );
    expect(passed?.url).toBe('https://forge.example/runs/9');
  });

  test('a run with no time says none, and a bad link is none', () => {
    const bare = run({
      startedAt: null,
      finishedAt: null,
      url: 'javascript:1',
    });
    expect(passedByHand(bare, NOW, 'UTC')).toEqual({
      text: 'A run by hand on main passed.',
      url: null,
    });
  });

  test.each(['failure', 'running', 'queued', 'cancelled'] as const)(
    'a run in %s is no pass',
    (status) => {
      expect(passedByHand(run({ status }), NOW, 'UTC')).toBeNull();
    },
  );

  test('no run, or one with no branch, is no pass', () => {
    expect(passedByHand(null, NOW, 'UTC')).toBeNull();
    expect(passedByHand(run({ branch: undefined }), NOW, 'UTC')).toBeNull();
  });
});
