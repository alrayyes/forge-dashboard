/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { createPauseToggle } from './pause-toggle';

// The live control: pausing holds updates, resuming restarts the stream and
// lets a held snapshot land on the view being shown. Moved out of
// Dashboard.svelte's startDashboard (#6994).

function setup(view: string, start: boolean) {
  const calls: string[] = [];
  let paused = start;
  const toggle = createPauseToggle({
    paused: () => paused,
    setPaused: (p) => {
      paused = p;
    },
    say: (m) => calls.push(`say:${m}`),
    resume: [
      () => calls.push('resume:dashboard'),
      () => calls.push('resume:pipeline'),
    ],
    view: () => view,
    reconcilePulls: () => calls.push('pulls'),
    reconcileIssues: () => calls.push('issues'),
  });
  return { toggle, calls, paused: () => paused };
}

test('pausing says so, resumes nothing and still reconciles the view', () => {
  const s = setup('pulls', false);
  s.toggle();
  expect(s.paused()).toBe(true);
  expect(s.calls).toEqual(['say:Live updates paused', 'pulls']);
});

test('resuming says so, resumes each source, then reconciles', () => {
  const s = setup('pulls', true);
  s.toggle();
  expect(s.paused()).toBe(false);
  expect(s.calls).toEqual([
    'say:Live updates resumed',
    'resume:dashboard',
    'resume:pipeline',
    'pulls',
  ]);
});

test('the issues view reconciles issues', () => {
  const s = setup('issues', false);
  s.toggle();
  expect(s.calls).toEqual(['say:Live updates paused', 'issues']);
});
