/// <reference types="bun" />
import { afterEach, describe, expect, test } from 'bun:test';
import {
  applyServerState,
  type FilterableItem,
  releaseAllHeld,
  resetTouched,
  type SharedFilterState,
} from './filters';
import { SharedPicks, savePick } from './shared-picks';

// The Dashboard and Insights share one wiring for the Label, Repo and Author
// controls. A control is redrawn only when what it shows changes.

const item = (repo: string, author: string): FilterableItem => ({
  forge: 'github',
  repo,
  title: 't',
  author,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});
const state = (shared: Record<string, string> = {}): SharedFilterState => ({
  shared,
  pr: {},
  issue: {},
  view: {},
});
const fake = () => {
  const calls: unknown[][] = [];
  return {
    calls,
    render: (...args: unknown[]) => calls.push(args),
    announce: () => {},
    destroy: () => {},
  };
};

afterEach(() => {
  releaseAllHeld();
  resetTouched();
});

describe('SharedPicks.refresh', () => {
  const pool = [item('acme/api', 'ann'), item('acme/web', 'bob')];

  test('draws each control once, and not again while nothing changed', () => {
    const picks = new SharedPicks(() => undefined);
    const repo = fake();
    const author = fake();
    const label = fake();
    Object.assign(picks, { repo, author, label });
    const s = state();
    picks.refresh(s, () => pool, false);
    picks.refresh(s, () => pool, false);
    expect([
      repo.calls.length,
      author.calls.length,
      label.calls.length,
    ]).toEqual([1, 1, 1]);
  });

  test('draws a control again when its choices or ticks change', () => {
    const picks = new SharedPicks(() => undefined);
    const repo = fake();
    Object.assign(picks, { repo, author: fake(), label: fake() });
    const s = state();
    picks.refresh(s, () => pool, false);
    picks.refresh(s, () => [pool[0]], false);
    expect(repo.calls).toHaveLength(2);
    savePick(s, 'repo', ['github:acme/api']);
    picks.refresh(s, () => [pool[0]], false);
    expect(repo.calls).toHaveLength(3);
  });

  test('sets aside a saved pick the page does not offer', () => {
    const picks = new SharedPicks(() => undefined);
    const s = state({ author: 'github:ann\ngithub:gone' });
    expect(picks.refresh(s, () => pool, false)).toBe(true);
    expect(s.shared.author).toBe('github:ann');
  });
});

describe('savePick', () => {
  test('saves lowercase values joined by a newline', () => {
    const s = state();
    savePick(s, 'author', ['ann', 'bob']);
    expect(s.shared.author).toBe('ann\nbob');
  });

  test('an edit made while the server copy loads wins over that copy (#1713)', () => {
    const s = state({ author: 'github:ann' });
    savePick(s, 'author', []);
    applyServerState(s, {
      shared: { author: 'github:ann', label: 'bug' },
    });
    expect(s.shared.author).toBe('');
    // Only the key the user touched is protected; the rest takes the copy.
    expect(s.shared.label).toBe('bug');
  });
});

describe('SharedPicks.refresh with the Milestone control', () => {
  const inV1: FilterableItem = {
    ...item('acme/api', 'ann'),
    milestone: {
      number: 1,
      title: 'v1',
      state: 'open',
      openCount: 1,
      closedCount: 0,
    },
  };
  const pool = [inV1, item('acme/api', 'bob')];
  const make = () => {
    const picks = new SharedPicks(() => undefined);
    const milestone = fake();
    Object.assign(picks, {
      repo: fake(),
      author: fake(),
      label: fake(),
      milestone,
    });
    return { picks, milestone };
  };

  test('offers No milestone and each milestone on the Issues page', () => {
    const { picks, milestone } = make();
    picks.refresh(state(), () => pool, false, true);
    const offered = milestone.calls[0][0] as { value: string }[];
    expect(offered.map((c) => c.value)).toEqual(['none', 't:v1']);
  });

  test('leaves a saved pick alone where milestones are not offered', () => {
    const { picks, milestone } = make();
    const s = state({ milestone: 't:v1' });
    expect(picks.refresh(s, () => pool, false)).toBe(false);
    expect(s.shared.milestone).toBe('t:v1');
    expect(milestone.calls).toEqual([]);
  });

  test('sets aside a pick no issue on screen carries', () => {
    const { picks } = make();
    const s = state({ milestone: 't:v1\nt:gone' });
    expect(picks.refresh(s, () => pool, false, true)).toBe(true);
    expect(s.shared.milestone).toBe('t:v1');
  });

  test('savePick saves a milestone like the other picks', () => {
    const s = state();
    savePick(s, 'milestone', ['t:v1', 'none']);
    expect(s.shared.milestone).toBe('t:v1\nnone');
  });
});
