import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  armedRowChip,
  autoMergeChip,
  buildWaitChip,
  type Chip,
  type MergeWait,
  mergeWaitChip,
  STILL_WAITING,
} from './wait-chip.js';

// The merge-wait chip as the row draws it: the words, the tooltip that opens on
// keyboard focus and describes the chip, and a chip that passes axe in both
// colour schemes. These were the chip checks in tests/merge-wait-chip.spec.ts;
// what stays there is where the chip sits in a real row (#5931).

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

// The chip sits in a row's status cell, which is where its colours come from.
let drawn = 0;
function draw(chip: Chip, source: 'auto-merge' | 'feedback' = 'auto-merge') {
  drawn += 1;
  const list = document.body.appendChild(document.createElement('div'));
  list.id = 'pr-rows';
  const row = list.appendChild(document.createElement('div'));
  row.className = 'row';
  const cell = row.appendChild(document.createElement('div'));
  cell.className = 'status-cell';
  const el = buildWaitChip(chip, {
    source,
    subject: `demo-owner/demo-repo#${drawn}`,
    // As the board names it: one id per row, so rows never share a tooltip.
    tipId: `wait-chip-tip-demo-owner-demo-repo-${drawn}`,
  });
  cell.appendChild(el);
  return el;
}

const label = (el: HTMLElement) =>
  el.querySelector('.wait-chip-label')?.textContent;
const tip = (el: HTMLElement) =>
  el.querySelector('.wait-chip-tip') as HTMLElement;
const described = (el: HTMLElement) =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');

const waits: [MergeWait, string, RegExp][] = [
  ['ci', 'Waiting for CI', /CI is still running/],
  ['conflict-check', 'Checking for conflicts', /still working out whether/],
  ['status-unknown', 'Status unknown', /hasn't said yet whether it merges/],
  [
    'status-unknown-late',
    'Still waiting',
    /Open the pull request on the forge/,
  ],
];

for (const [wait, words, description] of waits) {
  test(`${words}: one chip with no button, the extra words its description`, () => {
    const el = draw(mergeWaitChip(wait));
    expect(label(el)).toBe(words);
    expect(el.querySelectorAll('button')).toHaveLength(0);
    expect(described(el)).toMatch(description);
    // A title would say it a second time, and only to a mouse.
    expect(el.hasAttribute('title')).toBe(false);
  });
}

test('an armed row is the same chip, saying Auto-merge on with no button of its own', () => {
  const chip = autoMergeChip({
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for checks to finish.',
    draft: false,
    forge: 'demo',
  });
  expect(chip).not.toBeNull();
  const el = draw(armedRowChip(chip as Chip));
  expect(label(el)).toBe('Auto-merge on');
  expect(el.querySelectorAll('button')).toHaveLength(0);
});

test('the extra words open on keyboard focus and describe the chip', async () => {
  const el = draw(mergeWaitChip('ci'));
  expect(getComputedStyle(tip(el)).opacity).toBe('0');
  await userEvent.tab();
  expect(document.activeElement).toBe(el);
  expect(getComputedStyle(tip(el)).opacity).toBe('1');
  expect(tip(el).textContent).toContain('CI is still running');
  expect(described(el)).toMatch(/CI is still running/);
  expect(el.hasAttribute('title')).toBe(false);
});

test('a wait that cannot arm has a tooltip that does not offer auto-merge', () => {
  const el = draw(mergeWaitChip('ci', false, false));
  expect(described(el)).toMatch(/CI is still running/);
  expect(tip(el).textContent).not.toMatch(/auto-merge/i);
  expect(el.querySelectorAll('button')).toHaveLength(0);
});

test('a chip that offers arming says so in its tooltip', () => {
  expect(tip(draw(mergeWaitChip('ci', false, true))).textContent).toMatch(
    /turn on Auto-merge/,
  );
});

test('the still-waiting wording is shared by both stalled chips', () => {
  expect(label(draw(mergeWaitChip('status-unknown-late')))).toBe(
    STILL_WAITING.label,
  );
});

test('the chip is a tab stop that is not a locked control', () => {
  const el = draw(mergeWaitChip('ci'));
  expect(el.tabIndex).toBe(0);
  expect(el.querySelectorAll('[aria-disabled="true"]')).toHaveLength(0);
});

const cases: [string, () => Chip][] = [
  ['Waiting for CI', () => mergeWaitChip('ci')],
  ['Checking for conflicts', () => mergeWaitChip('conflict-check')],
  ['Status unknown', () => mergeWaitChip('status-unknown')],
  ['Still waiting', () => mergeWaitChip('status-unknown-late')],
  [
    'Auto-merge on',
    () =>
      armedRowChip(
        autoMergeChip({
          state: 'waiting',
          message: 'Auto-merge is waiting for checks to finish.',
          draft: false,
          forge: 'demo',
        }) as Chip,
      ),
  ],
];

for (const scheme of ['light', 'dark']) {
  for (const [name, make] of cases) {
    test(`${name} passes axe, ${scheme}`, async () => {
      document.documentElement.setAttribute('data-theme', scheme);
      const el = draw(make());
      // The tooltip is part of the chip, so check it open as well as shut.
      for (const open of [false, true]) {
        if (open) el.focus();
        const { violations } = await axe.run(document.body, {
          runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
        });
        expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
      }
    });
  }
}

test('two chips on a page each describe themselves with their own tooltip', () => {
  const first = draw(mergeWaitChip('ci'));
  const second = draw(mergeWaitChip('status-unknown'));
  expect(first.getAttribute('aria-describedby')).not.toBe(
    second.getAttribute('aria-describedby'),
  );
  expect(described(first)).toMatch(/CI is still running/);
  expect(described(second)).toMatch(/hasn't said yet/);
  expect(first.getAttribute('aria-label')).not.toBe(
    second.getAttribute('aria-label'),
  );
});
