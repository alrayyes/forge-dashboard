import { afterEach, expect, test } from 'vitest';
import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import { wireFilterControls } from './filter-controls.js';

// The group select, the sort select and Clear filters, against real controls.
// Moved out of Dashboard.svelte's startDashboard (#6994), behaviour unchanged.

let root: HTMLElement;
afterEach(() => root?.remove());

function state(): SharedFilterState {
  return {
    shared: { groupBy: 'repo', author: 'a' },
    pr: {},
    issue: { hideDependencyDashboard: '' },
    view: { sort: 'created' },
  };
}

function setup(
  settings = { hideDependencyDashboard: false, ignoreTitles: false },
) {
  root = document.body.appendChild(document.createElement('div'));
  root.innerHTML = `
    <div class="filter-bar"><input class="col-filter" data-col="author" value="a"></div>
    <select id="shared-group-select"><option value=""></option><option value="repo">r</option></select>
    <select id="pr-sort-select"><option value=""></option><option value="created">c</option></select>
    <button id="issue-hide-dependency-dashboard" aria-pressed="false"></button>
    <input id="issue-hide-title-regex" value="x">
    <button id="clear-filters-button">Clear</button>`;
  const calls: string[] = [];
  const s = state();
  wireFilterControls({
    sharedState: s,
    pulls: () => true,
    settings: () => settings,
    syncPills: () => calls.push('syncPills'),
    updateOptions: () => calls.push('updateOptions'),
    resetPages: () => calls.push('resetPages'),
    save: () => calls.push('save'),
    renderBoth: () => calls.push('renderBoth'),
  });
  return { s, calls };
}

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

test('the sort select starts at the saved sort and a change redraws in order', () => {
  const { s, calls } = setup();
  expect($<HTMLSelectElement>('pr-sort-select').value).toBe('created');
  const sort = $<HTMLSelectElement>('pr-sort-select');
  sort.value = '';
  sort.dispatchEvent(new Event('change'));
  expect(s.view.sort).toBe('');
  expect(calls).toEqual(['resetPages', 'save', 'renderBoth']);
});

test('the group select sets the grouping and redraws in order', () => {
  const { s, calls } = setup();
  const group = $<HTMLSelectElement>('shared-group-select');
  group.value = '';
  group.dispatchEvent(new Event('change'));
  expect(s.shared.groupBy).toBe('');
  expect(calls).toEqual(['resetPages', 'save', 'renderBoth']);
});

test('Clear filters empties the state and every control, then redraws', () => {
  const { s, calls } = setup();
  $('clear-filters-button').click();
  expect(s.shared).toEqual({});
  expect(
    (document.querySelector('.col-filter') as HTMLInputElement).value,
  ).toBe('');
  expect($<HTMLSelectElement>('shared-group-select').value).toBe('');
  expect(
    $('issue-hide-dependency-dashboard').getAttribute('aria-pressed'),
  ).toBe('true');
  expect($<HTMLInputElement>('issue-hide-title-regex').value).toBe('');
  expect(calls).toEqual([
    'syncPills',
    'updateOptions',
    'resetPages',
    'save',
    'renderBoth',
  ]);
});

test('Clear filters keeps what Settings holds', () => {
  const { s } = setup({ hideDependencyDashboard: true, ignoreTitles: true });
  s.issue.hideTitleRegex = 'keep';
  $('clear-filters-button').click();
  expect(
    $('issue-hide-dependency-dashboard').getAttribute('aria-pressed'),
  ).toBe('false');
  expect($<HTMLInputElement>('issue-hide-title-regex').value).toBe('x');
  expect(s.issue.hideTitleRegex).toBe('keep');
});
