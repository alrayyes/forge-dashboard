import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { focusFirstDrawn } from '#lib/ui/dom.js';
import { focusFilterBar } from './bar-dom.js';

// The pills are the desktop bar's: a phone has the Filters button instead.
beforeEach(() => page.viewport(1280, 844));

afterEach(() => {
  document.body.innerHTML = '';
});

const group = (name: string, all: string) => `
  <div class="quick-pills">
    <button class="quick-pill" data-pill="all" ${all}>${name} All</button>
    <button class="quick-pill" aria-checked="true">${name} shown</button>
  </div>`;

test('focus lands on the value shown in place of a hidden All', () => {
  document.body.innerHTML = `<div class="filter-bar">
    ${group('Forge', 'hidden')}${group('Merge', '')}
  </div>`;

  focusFilterBar();

  expect(document.activeElement?.textContent).toBe('Forge shown');
});

test('focus lands on All while it is drawn', () => {
  document.body.innerHTML = `<div class="filter-bar">${group('Forge', '')}</div>`;

  focusFilterBar();

  expect(document.activeElement?.textContent).toBe('Forge All');
});

test('a closing dialog passes over the pills that are neither All nor shown', () => {
  document.body.innerHTML = `<div class="filter-bar">
    <button class="quick-pill" role="radio" data-pill="all" aria-checked="false" hidden>All</button>
    <button class="quick-pill" role="radio" aria-checked="false">dimmed</button>
    <button class="quick-pill" role="radio" aria-checked="true">shown</button>
  </div>`;

  focusFirstDrawn([]);

  expect(document.activeElement?.textContent).toBe('shown');
});

for (const rows of [0, 1]) {
  test(`a closing dialog over ${rows} pull request rows ${rows ? 'enters the bar' : 'leaves the list to take focus'}`, () => {
    document.body.innerHTML = `<div class="filter-bar">${group('Forge', '')}</div>
      <div id="pr-rows">${'<div class="row"></div>'.repeat(rows)}</div>`;

    focusFirstDrawn([]);

    const active = document.activeElement;
    expect(active === document.body ? 'nothing' : active?.textContent).toBe(
      rows ? 'Forge All' : 'nothing',
    );
  });
}

test('with the filters open the pill takes the focus, shut the button does', () => {
  // The button is drawn at every width now (#5896).
  document.body.innerHTML = `<div class="filter-bar">
    <button id="filters-button">Filters</button>${group('Forge', '')}
  </div>`;

  focusFilterBar();
  expect(document.activeElement?.textContent).toBe('Forge All');

  document.querySelector<HTMLElement>('.quick-pills')!.style.display = 'none';
  focusFilterBar();
  expect(document.activeElement?.id).toBe('filters-button');
});
