import { afterEach, expect, test, vi } from 'vitest';
import { wireHoldRelease } from './hold-release.js';

// What lifts a held snapshot: focus leaving a row and the pipeline dialog
// closing. Moved out of Dashboard.svelte's
// startDashboard (#6994), behaviour unchanged.

const fire = (id: string, event: Event) =>
  document.getElementById(id)?.dispatchEvent(event);

let root: HTMLElement;
afterEach(() => {
  root?.remove();
  vi.useRealTimers();
});

function setup() {
  vi.useFakeTimers();
  root = document.body.appendChild(document.createElement('div'));
  root.innerHTML = `
    <div id="pr-rows"><button>a</button></div>
    <div id="issue-rows"><button>b</button></div>
    <dialog id="pipeline-dialog"></dialog>`;
  const calls: string[] = [];
  wireHoldRelease({
    reconcilePulls: () => calls.push('pulls'),
    reconcileIssues: () => calls.push('issues'),
  });
  return calls;
}

test('focus leaving a pull request row reconciles the pulls on the next tick', () => {
  const calls = setup();
  fire('pr-rows', new FocusEvent('focusout', { bubbles: true }));
  expect(calls).toEqual([]);
  vi.runAllTimers();
  expect(calls).toEqual(['pulls']);
});

test('focus leaving an issue row reconciles the issues on the next tick', () => {
  const calls = setup();
  fire('issue-rows', new FocusEvent('focusout', { bubbles: true }));
  vi.runAllTimers();
  expect(calls).toEqual(['issues']);
});

test('the pipeline dialog closing reconciles the pulls on the next tick', () => {
  const calls = setup();
  fire('pipeline-dialog', new Event('close'));
  expect(calls).toEqual([]);
  vi.runAllTimers();
  expect(calls).toEqual(['pulls']);
});
