import axe from 'axe-core';
import { afterEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import './../../.storybook/app-styles.ts';

// One size scale for every filter control (#8331): the same height, radius,
// font size, hover and focus ring, as computed styles on the real stylesheet.
// Pills, fields (text, select, picker button) and on/off toggles are the three
// families; the numbers live in the --filter-* tokens, so a family that drifts
// fails here without the test repeating a literal beyond the spec's own.

const FIELD = 'field';
const PILL = 'pill';
const TOGGLE = 'toggle';

const CONTROLS = [
  {
    name: 'pill',
    kind: PILL,
    html: '<button class="filter-pill" aria-pressed="false">Open</button>',
  },
  {
    name: 'CI pill',
    kind: PILL,
    html: '<button class="filter-pill ci-filter-pill" data-status="failed" aria-pressed="false">Failed</button>',
  },
  {
    name: 'Created select',
    kind: FIELD,
    html: '<select class="col-filter" aria-label="Created"><option>Created</option></select>',
  },
  {
    name: 'Sort select',
    kind: FIELD,
    html: '<select class="group-select" aria-label="Sort"><option>Sort</option></select>',
  },
  {
    name: 'picker button',
    kind: FIELD,
    html: '<button class="label-filter-button col-filter" aria-label="Repo">All repos</button>',
  },
  {
    name: 'title box',
    kind: FIELD,
    html: '<input class="col-filter" type="text" aria-label="Title" placeholder="Title">',
  },
  {
    name: 'hide-titles box',
    kind: FIELD,
    html: '<label class="text-filter">Hide <input type="text" aria-label="Hide titles"></label>',
  },
  {
    name: 'Branches search',
    kind: FIELD,
    html: '<input class="mb-search" type="search" aria-label="Search" placeholder="Search">',
  },
  {
    name: 'Clear filters',
    kind: FIELD,
    html: '<button class="clear-filters">Clear filters</button>',
  },
  {
    name: 'Show drafts',
    kind: TOGGLE,
    html: '<button class="filter-pill filter-toggle" aria-pressed="false">Show drafts</button>',
  },
] as const;

// Drawn on a phone only: the bar hides it wider than that.
const PHONE_ONLY = [
  {
    name: 'Filters button',
    kind: FIELD,
    html: '<button class="filters-trigger">Filters</button>',
  },
] as const;

let host: HTMLElement;
afterEach(() => {
  host?.remove();
  document.documentElement.removeAttribute('data-theme');
});

// A phone gets the controls in the Filters sheet; a wider window in the bar.
async function mount(width: number) {
  await page.viewport(width, 900);
  host = document.body.appendChild(document.createElement('div'));
  const inner = [...CONTROLS, ...(width <= 760 ? PHONE_ONLY : [])]
    .map((c) => `<div data-c="${c.name}">${c.html}</div>`)
    .join('');
  host.innerHTML =
    width <= 760
      ? `<dialog class="filter-sheet"><div class="filter-sheet-body"><div class="filter-controls">${inner}</div></div></dialog>`
      : `<div class="filter-bar">${inner}</div>`;
  host.querySelector('dialog')?.show();
}

const control = (name: string) =>
  host.querySelector<HTMLElement>(
    `[data-c="${name}"] > :is(button, select, input, label)`,
  ) as HTMLElement;
// The element that draws the box: the label's input, otherwise the control.
const box = (name: string) => {
  const el = control(name);
  return (el.matches('label') ? el.querySelector('input') : el) as HTMLElement;
};
const cssVar = (v: string) => {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = `var(${v})`;
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
};

describe.each([1280, 768])('at %ipx', (width) => {
  test('every control is 32px high, 13px, and shaped by its family', async () => {
    await mount(width);
    for (const c of CONTROLS) {
      const el = box(c.name);
      const s = getComputedStyle(el);
      expect(el.getBoundingClientRect().height, c.name).toBe(32);
      expect(s.fontSize, c.name).toBe('13px');
      expect(s.borderRadius, c.name).toBe(c.kind === FIELD ? '6px' : '999px');
      expect(s.borderTopWidth, c.name).toBe('1px');
    }
  });
});

test('on a phone every field is 44px high and every pill has a 44px hit area', async () => {
  await mount(390);
  for (const c of [...CONTROLS, ...PHONE_ONLY]) {
    const el = box(c.name);
    if (c.name === 'Clear filters') continue; // the sheet footer has its own
    const rect = el.getBoundingClientRect();
    if (c.kind === PILL || c.kind === TOGGLE) {
      const hit = getComputedStyle(el, '::after');
      expect(Number.parseFloat(hit.height), c.name).toBeGreaterThanOrEqual(44);
      expect(
        Math.max(rect.width, Number.parseFloat(hit.width)),
        c.name,
      ).toBeGreaterThanOrEqual(44);
      expect(rect.height, c.name).toBe(32);
    } else {
      expect(rect.height, c.name).toBeGreaterThanOrEqual(44);
    }
  }
});

test('on a phone the text boxes are 16px, so iOS Safari does not zoom on focus', async () => {
  await mount(390);
  for (const name of ['title box', 'hide-titles box', 'Branches search']) {
    expect(getComputedStyle(box(name)).fontSize, name).toBe('16px');
  }
});

describe.each(['light', 'dark'])('in the %s theme', (theme) => {
  test('hover darkens every border the same way', async () => {
    document.documentElement.dataset.theme = theme;
    await mount(1280);
    const hover = cssVar('--ink-2');
    for (const c of CONTROLS) {
      const el = box(c.name);
      const rest = getComputedStyle(el).borderTopColor;
      await userEvent.hover(el);
      expect(getComputedStyle(el).borderTopColor, c.name).toBe(hover);
      expect(rest, c.name).not.toBe(hover);
      await userEvent.unhover(el);
    }
  });

  test('keyboard focus is a 2px accent outline, 2px off', async () => {
    document.documentElement.dataset.theme = theme;
    await mount(1280);
    const accent = cssVar('--accent');
    for (const c of CONTROLS) {
      const el = box(c.name);
      el.focus();
      const s = getComputedStyle(el);
      expect(el.matches(':focus-visible'), c.name).toBe(true);
      expect(
        [s.outlineStyle, s.outlineWidth, s.outlineOffset, s.outlineColor],
        c.name,
      ).toEqual(['solid', '2px', '2px', accent]);
      el.blur();
    }
  });
});

test('the controls pass axe at both widths', async () => {
  for (const width of [1280, 390]) {
    await mount(width);
    const r = await axe.run(host, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'],
    });
    expect(
      r.violations.map((v) => v.id),
      String(width),
    ).toEqual([]);
    host.remove();
  }
});
