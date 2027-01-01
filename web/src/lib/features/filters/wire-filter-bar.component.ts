import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import { SharedPicks } from '#lib/shared-picks.js';
import { createToggles } from './toggles.js';
import { wireFilterBar } from './wire-filter-bar.js';

// What the page wires onto the shared bar's markup once it exists. Real
// Chromium, since it listens for clicks and keys on the markup.
let calls: string[];
let onPulls: boolean;
let state: SharedFilterState;
let abort: AbortController;

function wire() {
  const toggles = createToggles({
    pillPicks: () => ({ forge: 'all', ci: 'all', merge: 'all', review: 'all' }),
    setPill: () => {},
    resetBoards: () => calls.push('reset pulls'),
    updateOptions: () => calls.push('options'),
    save: () => {},
    render: () => calls.push('render'),
  });
  return wireFilterBar({
    sharedState: state,
    pulls: () => onPulls,
    toggles,
    picks: new SharedPicks(() => undefined),
    applyPicks: () => {},
    resetPulls: () => calls.push('reset pulls'),
    resetIssues: () => calls.push('reset issues'),
    updateOptions: (typing) =>
      calls.push(typing ? 'options typing' : 'options'),
    renderBoth: () => calls.push('render'),
    signal: abort.signal,
    chrome: {
      drafts: () => false,
      draftsButton: null,
      visibleCount: () => 0,
      filtersAreDefault: () => true,
      syncBar: () => {},
      drawEmpty: () => {},
      releaseHeld: () => [],
      setHeld: () => {},
      setChips: () => {},
    },
  });
}

beforeEach(() => {
  calls = [];
  onPulls = true;
  abort = new AbortController();
  state = { shared: {}, pr: {}, issue: {}, view: {} } as SharedFilterState;
  document.body.innerHTML = `
    <div class="filter-bar">
      <input class="col-filter" data-col="title" type="text" />
      <button id="title-filter-clear" type="button">x</button>
    </div>
    <div class="refs-group">
      <button role="radio" data-ref="any" type="button">Any</button>
      <button role="radio" data-ref="on" type="button">On</button>
    </div>
    <div class="needs-group">
      <button role="radio" data-needs="any" type="button">All</button>
      <button role="radio" data-needs="you" type="button">Needs you</button>
    </div>
    <div class="from-group">
      <button role="radio" data-from="any" type="button">Anyone</button>
      <button role="radio" data-from="outside" type="button">Outside</button>
    </div>
    <div class="blocked-group">
      <button role="radio" data-blocked="any" type="button">Any</button>
      <button role="radio" data-blocked="can-start" type="button">Can start</button>
      <button role="radio" data-blocked="blocked" type="button">Blocked</button>
    </div>
    <div class="am-group">
      <button role="radio" data-am="any" type="button">Any</button>
      <button role="radio" data-am="on" type="button">On</button>
    </div>`;
});

afterEach(() => {
  abort.abort();
  document.body.replaceChildren();
});

const click = (selector: string) =>
  document.querySelector<HTMLButtonElement>(selector)?.click();

test('the refs segment writes to the board the page shows now', () => {
  wire();
  click('.refs-group [data-ref="on"]');
  expect(state.pr.refs).toBe('on');

  onPulls = false;
  click('.refs-group [data-ref="on"]');
  expect(state.issue.refBy).toBe('on');
});

test('a refs pick sends both boards to their first page and redraws', () => {
  wire();
  click('.refs-group [data-ref="on"]');
  expect(calls).toEqual(['reset pulls', 'reset issues', 'options', 'render']);
});

test('the auto-merge segment is the pull request board only', () => {
  wire();
  click('.am-group [data-am="on"]');
  expect(state.pr.autoMerge).toBe('on');
  expect(calls).toEqual(['reset pulls', 'options', 'render']);
});

test('the From segment is the shared pick, the same on both pages', () => {
  wire();
  click('.from-group [data-from="outside"]');
  expect(state.shared.from).toBe('outside');
  expect(calls).toEqual(['reset pulls', 'reset issues', 'options', 'render']);

  onPulls = false;
  click('.from-group [data-from="any"]');
  expect(state.shared.from).toBeUndefined();
});

test('the Needs you segment is the shared pick, and All clears it', () => {
  wire();
  click('.needs-group [data-needs="you"]');
  expect(state.shared.needs).toBe('you');
  expect(calls).toEqual(['reset pulls', 'reset issues', 'options', 'render']);

  onPulls = false;
  click('.needs-group [data-needs="any"]');
  expect(state.shared.needs).toBeUndefined();
});

test('the Blocked segment is the issue board only, and Any clears it', () => {
  wire();
  onPulls = false;
  click('.blocked-group [data-blocked="can-start"]');
  expect(state.issue.blocked).toBe('can-start');
  expect(calls).toEqual(['reset issues', 'options', 'render']);

  click('.blocked-group [data-blocked="any"]');
  expect(state.issue.blocked).toBeUndefined();
});

test('syncRefs also redraws the Blocked segment', () => {
  const bar = wire();
  state.issue.blocked = 'blocked';
  bar.syncRefs();
  expect(
    document
      .querySelector('.blocked-group [data-blocked="blocked"]')
      ?.getAttribute('aria-checked'),
  ).toBe('true');
});

test('syncRefs also redraws the From segment', () => {
  const bar = wire();
  state.shared.from = 'outside';
  bar.syncRefs();
  expect(
    document
      .querySelector('.from-group [data-from="outside"]')
      ?.getAttribute('aria-checked'),
  ).toBe('true');
});

test('syncRefs redraws the segment from the state', () => {
  const bar = wire();
  state.pr.refs = 'on';
  bar.syncRefs();
  expect(
    document
      .querySelector('.refs-group [data-ref="on"]')
      ?.getAttribute('aria-checked'),
  ).toBe('true');
});

test('pillsDrawn rebuilds the choices and the pills', () => {
  const bar = wire();
  bar.pillsDrawn();
  expect(calls).toEqual(['options']);
});

test('a slash focuses the title box until the page goes', () => {
  const bar = wire();
  const title = document.querySelector<HTMLInputElement>('[data-col="title"]');
  title?.getClientRects();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }));
  expect(document.activeElement).toBe(title);

  title?.blur();
  bar.stopSlashShortcut();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }));
  expect(document.activeElement).not.toBe(title);
});

test('the clear button empties the title box and nothing else', () => {
  wire();
  const title = document.querySelector<HTMLInputElement>('[data-col="title"]');
  if (title) title.value = 'fix';
  click('#title-filter-clear');
  expect(title?.value).toBe('');
});

test('the filter chrome is destroyed when the page goes', () => {
  const realMatchMedia = window.matchMedia;
  const removed: string[] = [];
  window.matchMedia = () =>
    ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: (type: string) => removed.push(type),
    }) as unknown as MediaQueryList;
  try {
    wire();
    expect(removed).toEqual([]);
    abort.abort();
    expect(removed).toEqual(['change']);
  } finally {
    window.matchMedia = realMatchMedia;
  }
});
