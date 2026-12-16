import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { MILESTONE_CONFIG } from './features/filters/index.js';
import { mountPickFilter, type PickChoice } from './label-filter.js';
import MilestoneChip from './ui/MilestoneChip.svelte';

// The Milestone filter's options draw the row's own pill, with the repository
// under it. What is offered is a unit test (milestone-pick.test.ts).

afterEach(() => {
  document.body.replaceChildren();
  delete document.documentElement.dataset.theme;
});

const LONG =
  'Greenhouse sensors and frost warnings for the whole plot, every bed';

function choices(): PickChoice[] {
  return [
    { value: 'none', text: 'No milestone', detail: '3' },
    {
      value: 't:accounts',
      text: 'Accounts',
      milestone: { openCount: 1, closedCount: 19, repos: 'example-org/tool' },
    },
    {
      value: 't:spring',
      text: 'Spring planting',
      milestone: { openCount: 5, closedCount: 7, repos: 'example-org/garden' },
    },
    {
      value: 't:long',
      text: LONG,
      milestone: { openCount: 4, closedCount: 6, repos: 'example-org/garden' },
    },
    {
      value: 't:fresh',
      text: 'Fresh',
      milestone: { openCount: 3, closedCount: 0, repos: '2 repos' },
    },
  ];
}

async function mounted(width = 360, theme?: string) {
  if (theme) document.documentElement.dataset.theme = theme;
  // The pill's styles come with the chip the rows draw, which the page has
  // mounted by the time a milestone is on offer; the filter borrows them.
  const rowChip = await render(MilestoneChip, {
    title: 'Row',
    id: 'row-chip',
    targets: [],
    onOpenIssue: () => {},
    onOpenLinked: () => {},
  });
  // Dev serves the chip's styles a moment after it mounts.
  const css = rowChip.container.querySelector('.milestone-chip') as HTMLElement;
  await expect.poll(() => getComputedStyle(css).borderTopStyle).toBe('dashed');
  const host = document.createElement('div');
  host.id = 'ms';
  host.style.width = `${width}px`;
  document.body.append(host);
  const control = mountPickFilter(host, MILESTONE_CONFIG, () => {});
  control.render(choices(), []);
  host.querySelector<HTMLButtonElement>('.label-filter-button')?.click();
  const row = (value: string) =>
    host.querySelector(`[data-label="${value}"]`) as HTMLElement;
  return { host, row, control };
}

test('an option draws the row pill, its count and the repository under it', async () => {
  const { row } = await mounted();
  const spring = row('t:spring');
  const chip = spring.querySelector('.milestone-chip') as HTMLElement;
  expect(chip.classList.contains('filled')).toBe(true);
  expect(chip.style.getPropertyValue('--fill')).toBe(`${(7 / 12) * 100}%`);
  expect(spring.querySelector('.milestone-count')?.textContent).toBe('7/12');
  const pill = spring.querySelector('.milestone-pill') as HTMLElement;
  const repos = spring.querySelector('.pick-repos') as HTMLElement;
  expect(repos.textContent).toBe('example-org/garden');
  expect(repos.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    pill.getBoundingClientRect().bottom,
  );
  expect(getComputedStyle(chip).borderTopStyle).toBe('dashed');
});

test('the pill is no control: no button inside the label', async () => {
  const { row } = await mounted();
  expect(row('t:spring').querySelector('button')).toBeNull();
});

test('a milestone with nothing closed has no fill, and No milestone stays text', async () => {
  const { row } = await mounted();
  const fresh = row('t:fresh');
  expect(fresh.querySelector('.milestone-fill')).toBeNull();
  expect(fresh.querySelector('.milestone-count')?.textContent).toBe('0/3');
  const none = row('none');
  expect(none.querySelector('.milestone-pill')).toBeNull();
  expect(none.querySelector('.pick-name')?.textContent).toBe('No milestone');
  expect(none.querySelector('.pick-detail')?.textContent).toBe('3');
});

test('the fill and the count are hidden, and the option reads the progress once', async () => {
  const { host, row } = await mounted();
  const spring = row('t:spring');
  for (const hidden of spring.querySelectorAll(
    '.milestone-clip, .milestone-over, .milestone-count',
  )) {
    expect(hidden.getAttribute('aria-hidden')).toBe('true');
  }
  const box = spring.querySelector('input') as HTMLInputElement;
  const labelled = host.querySelector(`label[data-label="t:spring"]`);
  expect(labelled).toBe(spring);
  // The label's text minus what is hidden: name, progress, repository.
  const text = [
    ...spring.querySelectorAll('.milestone-chip-name, .sr-only, .pick-repos'),
  ]
    .filter((n) => !n.closest('[aria-hidden="true"]'))
    .map((n) => n.textContent)
    .join('');
  expect(text).toBe('Spring planting, 7 of 12 closedexample-org/garden');
  expect(box.type).toBe('checkbox');
  expect(row('t:accounts').querySelector('.sr-only')?.textContent).toBe(
    ', 19 of 20 closed',
  );
});

test.each([360, 280])(
  'a long name wraps inside the option at %ipx',
  async (w) => {
    const { host, row } = await mounted(w);
    const long = row('t:long');
    const name = long.querySelector('.milestone-chip-name') as HTMLElement;
    const oneLine = (
      row('t:accounts').querySelector('.milestone-chip-name') as HTMLElement
    ).getBoundingClientRect().height;
    expect(name.getBoundingClientRect().height).toBeGreaterThan(oneLine * 1.5);
    expect(getComputedStyle(name).whiteSpace).toBe('normal');
    const panel = host.querySelector('.label-filter-options') as HTMLElement;
    for (const el of long.querySelectorAll(
      '.milestone-chip, .milestone-count, .pick-repos',
    )) {
      expect(el.getBoundingClientRect().right).toBeLessThanOrEqual(
        panel.getBoundingClientRect().right + 0.5,
      );
    }
    expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
  },
);

test('a redraw with new counts replaces the pill and keeps the checkbox', async () => {
  const { host, row, control } = await mounted();
  const box = row('t:spring').querySelector('input');
  const next = choices();
  next[2] = {
    ...next[2],
    milestone: { openCount: 0, closedCount: 12, repos: 'example-org/garden' },
  };
  control.render(next, []);
  expect(row('t:spring').querySelector('input')).toBe(box);
  expect(row('t:spring').querySelector('.milestone-count')).toBeNull();
  expect(
    host.querySelectorAll('[data-label="t:spring"] .milestone-pill'),
  ).toHaveLength(1);
  expect(row('t:spring').querySelector('.sr-only')?.textContent).toBe(
    ', 12 of 12 closed',
  );
});

test.each(['light', 'dark'])(
  'the open panel has no axe violations (%s)',
  async (theme) => {
    const { host } = await mounted(360, theme);
    const result = await axe.run(host);
    expect(result.violations).toEqual([]);
  },
);
