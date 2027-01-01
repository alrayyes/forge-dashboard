import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { RepoCombobox } from './features/audit-log/index.js';
import { TitleSearch } from './features/filters/index.js';

// One look for a filter's text field: the title search and the Audit log's
// Target box share height, radius, type size, fill, border, hover and focus
// ring, and the clear button sits in the same place and is as big on a phone
// (#8332). The Branches search, the Insights title box and the hide-by-title
// field wear the same class, which text-field-class.test.ts pins.

const mounted: ReturnType<typeof mount>[] = [];

function draw() {
  const root = document.body.appendChild(document.createElement('div'));
  const bar = root.appendChild(document.createElement('div'));
  bar.className = 'filter-bar';
  mounted.push(mount(TitleSearch, { target: bar }));
  const target = root.appendChild(document.createElement('div'));
  mounted.push(
    mount(RepoCombobox, {
      target,
      props: {
        id: 'target-box',
        labelledby: 'target-label',
        options: ['acme/app', 'acme/lib'],
        value: 'acme/app',
        onchange: () => {},
      },
    }),
  );
  flushSync();
  const title = bar.querySelector<HTMLInputElement>('#title-filter');
  const combo = target.querySelector<HTMLInputElement>('#target-box');
  if (!title || !combo) throw new Error('fields not drawn');
  title.value = 'abc';
  title.dispatchEvent(new Event('input'));
  return { title, combo };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

const look = (el: HTMLElement) => {
  const s = getComputedStyle(el);
  return {
    height: s.height,
    fontSize: s.fontSize,
    borderRadius: s.borderTopLeftRadius,
    borderWidth: s.borderTopWidth,
    borderColor: s.borderTopColor,
    background: s.backgroundColor,
    color: s.color,
  };
};

const clearOf = (el: HTMLElement) =>
  el.parentElement?.querySelector<HTMLElement>('.search-clear') as HTMLElement;

for (const [width, height] of [
  [1280, '32px'],
  [768, '32px'],
  [390, '44px'],
] as const) {
  test(`at ${width}px the title search and Target box look the same`, async () => {
    await page.viewport(width, 900);
    const { title, combo } = draw();

    expect(look(combo)).toEqual(look(title));
    expect(look(title).height).toBe(height);
    expect(look(title).borderRadius).toBe('6px');
    expect(look(title).borderWidth).toBe('1px');
    // 16px on a phone, so iOS Safari does not zoom when a box takes focus.
    expect(look(title).fontSize).toBe(width <= 760 ? '16px' : '13px');
  });

  test(`at ${width}px both clear buttons sit at the box's right edge`, async () => {
    await page.viewport(width, 900);
    const { title, combo } = draw();
    const size = width <= 760 ? 44 : 28;

    for (const box of [title, combo]) {
      const clear = clearOf(box);
      const b = box.getBoundingClientRect();
      const c = clear.getBoundingClientRect();
      expect(c.width).toBe(size);
      expect(c.height).toBe(size);
      expect(Math.round(b.right - c.right)).toBe(width <= 760 ? 0 : 2);
      expect(Math.round(c.top + c.height / 2)).toBe(
        Math.round(b.top + b.height / 2),
      );
    }
  });
}

test('hovering a text field darkens its border the same way', async () => {
  await page.viewport(1280, 900);
  const { title, combo } = draw();
  const before = getComputedStyle(title).borderTopColor;
  const hovered: string[] = [];

  for (const box of [title, combo]) {
    await page.elementLocator(box).hover();
    hovered.push(getComputedStyle(box).borderTopColor);
  }

  expect(hovered[0]).not.toBe(before);
  expect(hovered[1]).toBe(hovered[0]);
});

test('on a phone all five text fields are 16px, so iOS Safari does not zoom', async () => {
  await page.viewport(390, 900);
  const { title, combo } = draw();
  const root = title.closest('div')?.parentElement as HTMLElement;
  const extra = root.appendChild(document.createElement('div'));
  extra.innerHTML =
    '<input class="mb-search filter-field" type="search" aria-label="Search">' +
    '<input class="col-filter filter-field" type="text" aria-label="Title">' +
    '<label class="text-filter">Hide <input type="text"></label>';

  const fields = [title, combo, ...extra.querySelectorAll('input')];
  expect(fields).toHaveLength(5);
  for (const field of fields) {
    expect(getComputedStyle(field).fontSize).toBe('16px');
  }
});

test('focusing a text field draws a 2px accent ring offset 2px', async () => {
  await page.viewport(1280, 900);
  const { title, combo } = draw();

  for (const box of [title, combo]) {
    box.focus();
    const s = getComputedStyle(box);
    expect(s.outlineWidth).toBe('2px');
    expect(s.outlineStyle).toBe('solid');
    expect(s.outlineOffset).toBe('2px');
  }
});

test('both fields have a name apart from their placeholder', () => {
  const { title, combo } = draw();

  expect(title.getAttribute('aria-label')).toBe('Filter by title');
  expect(combo.getAttribute('aria-labelledby')).toBe('target-label');
  expect(title.placeholder).toBe('Title or #number');
  expect(combo.placeholder).toBe('Any repository');
});
