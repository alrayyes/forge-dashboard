/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import { createRefsSegment } from './refs-segment.js';

function setup(pulls: boolean) {
  const state = { pr: {}, issue: {} } as unknown as SharedFilterState;
  let onPulls = pulls;
  const seg = createRefsSegment({ sharedState: state, pulls: () => onPulls });
  return { state, seg, flip: () => (onPulls = !onPulls) };
}

describe('createRefsSegment', () => {
  test('reads and writes the pull request board refs pick on the pull page', () => {
    const { state, seg } = setup(true);
    seg.set('on');
    expect(state.pr.refs).toBe('on');
    expect(seg.get()).toBe('on');
    expect(state.issue.refBy).toBeUndefined();
  });

  test('reads and writes the issue board refBy pick on the issue page', () => {
    const { state, seg } = setup(false);
    seg.set('off');
    expect(state.issue.refBy).toBe('off');
    expect(seg.get()).toBe('off');
    expect(state.pr.refs).toBeUndefined();
  });

  test('any removes the pick', () => {
    const { state, seg } = setup(true);
    seg.set('on');
    seg.set('any');
    expect(state.pr.refs).toBeUndefined();
    expect(seg.get()).toBeUndefined();
  });

  test('follows the page as it changes', () => {
    const { state, seg, flip } = setup(true);
    seg.set('on');
    flip();
    expect(seg.get()).toBeUndefined();
    seg.set('off');
    expect(state.issue.refBy).toBe('off');
  });
});
