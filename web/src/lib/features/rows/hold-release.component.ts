import { afterEach, expect, test, vi } from 'vitest';
import { wireHoldRelease } from './hold-release.js';

// What lifts a held snapshot: focus leaving a row, the pipeline dialog
// closing, and on the issues page a scroll. Moved out of Dashboard.svelte's
// startDashboard (#6994), behaviour unchanged.

const fire = (id: string, event: Event) =>
  document.getElementById(id)?.dispatchEvent(event);

let root: HTMLElement;
let abort: AbortController;
afterEach(() => {
  root?.remove();
  abort?.abort();
  vi.useRealTimers();
});

function setup(view: 'pulls' | 'issues', waiting = true) {
  vi.useFakeTimers();
  root = document.body.appendChild(document.createElement('div'));
  root.innerHTML = `
    <div id="pr-rows"><button>a</button></div>
    <div id="issue-rows"><button>b</button></div>
    <dialog id="pipeline-dialog"></dialog>`;
  abort = new AbortController();
  const calls: string[] = [];
  wireHoldRelease({
    view,
    reconcilePulls: () => calls.push('pulls'),
    reconcileIssues: () => calls.push('issues'),
    issuesWaiting: () => waiting,
    signal: abort.signal,
  });
  return calls;
}

test('focus leaving a pull request row reconciles the pulls on the next tick', () => {
  const calls = setup('pulls');
  fire('pr-rows', new FocusEvent('focusout', { bubbles: true }));
  expect(calls).toEqual([]);
  vi.runAllTimers();
  expect(calls).toEqual(['pulls']);
});

test('focus leaving an issue row reconciles the issues on the next tick', () => {
  const calls = setup('pulls');
  fire('issue-rows', new FocusEvent('focusout', { bubbles: true }));
  vi.runAllTimers();
  expect(calls).toEqual(['issues']);
});

test('the pipeline dialog closing reconciles the pulls on the next tick', () => {
  const calls = setup('pulls');
  fire('pipeline-dialog', new Event('close'));
  expect(calls).toEqual([]);
  vi.runAllTimers();
  expect(calls).toEqual(['pulls']);
});

test('a scroll on the issues page reconciles once per frame while issues wait', () => {
  const calls = setup('issues');
  window.dispatchEvent(new Event('scroll'));
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(50);
  expect(calls).toEqual(['issues']);
});

test('a scroll does nothing when no issues are waiting', () => {
  const calls = setup('issues', false);
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(50);
  expect(calls).toEqual([]);
});

test('a scroll does nothing on the pull requests page', () => {
  const calls = setup('pulls');
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(50);
  expect(calls).toEqual([]);
});

test('leaving the page stops the scroll listener', () => {
  const calls = setup('issues');
  abort.abort();
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(50);
  expect(calls).toEqual([]);
});
