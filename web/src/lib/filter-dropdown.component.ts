import axe from 'axe-core';
import { afterEach, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import './../../.storybook/app-styles.ts';

// One dropdown style (#8333): Created, Updated, Sort, Group and the repo,
// author and label pickers look the same closed. Height, radius and text size
// come from the --filter-* spec (filter-control-spec.component.ts); this file
// holds what that spec leaves open: the chevron and the room around the text,
// in every place a dropdown is drawn, so one rule block owns all of them.

const DROPDOWNS = [
  {
    name: 'Created',
    html: '<select class="col-filter" aria-label="Created"><option>Created</option></select>',
  },
  {
    name: 'Sort',
    html: '<select class="group-select" aria-label="Sort"><option>Sorted by Last activity</option></select>',
  },
  {
    name: 'Repo picker',
    html: '<div class="label-filter"><button class="label-filter-button col-filter" aria-label="Repo" aria-expanded="false">2 repos</button></div>',
  },
] as const;

// Where a dropdown sits: the bar, a list card's header, the phone sheet.
const PLACES = [
  {
    name: 'the filter bar',
    width: 1280,
    wrap: (h: string) => `<div class="filter-bar">${h}</div>`,
  },
  {
    name: 'the filter bar on a tablet',
    width: 768,
    wrap: (h: string) => `<div class="filter-bar">${h}</div>`,
  },
  {
    name: 'the card header',
    width: 1280,
    wrap: (h: string) =>
      `<div class="board-head-controls"><div class="board-sorting">${h}</div></div>`,
  },
  {
    name: 'the phone sheet',
    width: 390,
    wrap: (h: string) =>
      `<dialog class="filter-sheet"><div class="filter-sheet-body"><div class="filter-controls">${h}</div></div></dialog>`,
  },
] as const;

let host: HTMLElement;
afterEach(() => {
  host?.remove();
  document.documentElement.removeAttribute('data-theme');
});

async function mount(place: (typeof PLACES)[number]) {
  await page.viewport(place.width, 900);
  host = document.body.appendChild(document.createElement('div'));
  host.innerHTML = place.wrap(
    DROPDOWNS.map((d) => `<div data-d="${d.name}">${d.html}</div>`).join(''),
  );
  host.querySelector('dialog')?.show();
}
const box = (name: string) =>
  host.querySelector<HTMLElement>(
    `[data-d="${name}"] :is(select, button)`,
  ) as HTMLElement;

const LOOK = [
  'height',
  'fontSize',
  'fontFamily',
  'lineHeight',
  'borderTopLeftRadius',
  'borderTopWidth',
  'paddingTop',
  'paddingBottom',
  'paddingLeft',
  'paddingRight',
  'backgroundColor',
  'backgroundImage',
  'backgroundPosition',
  'backgroundSize',
  'backgroundRepeat',
] as const;
const look = (el: HTMLElement) => {
  const s = getComputedStyle(el);
  return Object.fromEntries(LOOK.map((k) => [k, s[k]]));
};

describe.each(PLACES)('in $name', (place) => {
  test('every dropdown draws the same box and the same chevron', async () => {
    await mount(place);
    const first = look(box(DROPDOWNS[0].name));
    expect(first.backgroundImage).toContain('linear-gradient');
    // The room the drawn chevron sits in, so text never runs under it.
    expect(first.paddingRight).toBe('22px');
    expect(first.paddingLeft).toBe('8px');
    for (const d of DROPDOWNS.slice(1)) {
      expect(look(box(d.name)), d.name).toEqual(first);
    }
  });

  test('every dropdown is the same height, 44px on a phone', async () => {
    await mount(place);
    const heights = DROPDOWNS.map(
      (d) => box(d.name).getBoundingClientRect().height,
    );
    expect(new Set(heights).size, String(heights)).toBe(1);
    expect(heights[0]).toBe(place.width <= 760 ? 44 : 32);
  });

  test.each(['light', 'dark'])(
    'axe finds nothing on them in the %s theme',
    async (theme) => {
      document.documentElement.dataset.theme = theme;
      await mount(place);
      const r = await axe.run(host, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'],
      });
      expect(r.violations.map((v) => v.id)).toEqual([]);
    },
  );
});
