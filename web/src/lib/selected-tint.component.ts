import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import DisplaySection from './DisplaySection.svelte';
import { AutoMergeSegment } from './features/filters/index.js';
import RepoToggle from './RepoToggle.svelte';

// A selected filter pill, the Auto-merge "Any" segment, the current nav item
// (header and phone bar) and a switch that is on are a tint: accent text and
// border on an accent-tinted background. The solid accent is a row's primary
// action (#6851). Measured on the real stylesheet in Chromium, in both themes.
// A browser test is the lowest layer that can do it: the colours come from the
// cascade and color-mix(), which no parser in bun test resolves.
// https://www.w3.org/TR/WCAG22/#contrast-minimum (text 4.5:1)
// https://www.w3.org/TR/WCAG22/#non-text-contrast (border 3:1)

const parts: ReturnType<typeof mount>[] = [];

afterEach(async () => {
  await page.viewport(1280, 800);
  for (const part of parts.splice(0)) void unmount(part);
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

const SCHEMES = ['light', 'dark'] as const;

function html(markup: string): HTMLElement {
  const el = document.body.appendChild(document.createElement('div'));
  el.innerHTML = markup;
  return el;
}

// Each control selected, with the solid accent the page also draws, so the
// test can tell the two apart.
const controls: [string, () => HTMLElement][] = [
  [
    'filter pill',
    () =>
      html(
        '<div class="filter-pills"><button type="button" class="filter-pill" aria-pressed="true">All <span class="filter-pill-count">76</span></button></div>',
      ).querySelector('.filter-pill') as HTMLElement,
  ],
  [
    'Auto-merge Any segment',
    () => {
      const el = document.body.appendChild(document.createElement('div'));
      parts.push(mount(AutoMergeSegment, { target: el }));
      flushSync();
      return el.querySelector('[data-am="any"]') as HTMLElement;
    },
  ],
  [
    'repository toggle',
    () => {
      const el = document.body.appendChild(document.createElement('div'));
      parts.push(
        mount(RepoToggle, {
          target: el,
          props: {
            kind: 'auto-update',
            name: 'Auto-update on acme/app',
            pressed: true,
            onclick: () => {},
          },
        }),
      );
      flushSync();
      return el.querySelector('button') as HTMLElement;
    },
  ],
  [
    'header nav item',
    () =>
      html(
        '<nav class="app-nav"><a class="theme-toggle" href="/" aria-current="page">Pull requests</a></nav>',
      ).querySelector('a') as HTMLElement,
  ],
  [
    'phone bar nav item',
    () =>
      html(
        '<nav class="bottom-nav"><div class="bottom-nav-row"><a class="bottom-nav-link" href="/" aria-current="page"><span class="bottom-nav-label">Pull requests</span></a></div></nav>',
      ).querySelector('a') as HTMLElement,
  ],
];

function rgb(value: string): [number, number, number, number] {
  const m = value.match(/rgba?\(([^)]+)\)|color\(srgb ([^)]+)\)/);
  if (!m) throw new Error(`not a colour: ${value}`);
  if (m[2]) {
    const [r, g, b, a = '1'] = m[2].replace('/', ' ').trim().split(/\s+/);
    return [+r * 255, +g * 255, +b * 255, +a];
  }
  const [r, g, b, a = '1'] = m[1].split(/[ ,/]+/).filter(Boolean);
  return [+r, +g, +b, +a];
}

function luminance([r, g, b]: number[]): number {
  const [x, y, z] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * x + 0.7152 * y + 0.0722 * z;
}

function ratio(a: number[], b: number[]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

const over = (top: number[], under: number[]) =>
  top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));

const token = (name: string) => {
  const probe = document.body.appendChild(document.createElement('span'));
  probe.style.color = `var(${name})`;
  const value = rgb(getComputedStyle(probe).color);
  probe.remove();
  return value;
};

// The two surfaces the app really draws on: the card and the page.
const surfaces = () => [token('--surface'), token('--bg')];

for (const scheme of SCHEMES) {
  for (const [name, make] of controls) {
    test(`${name} selected is a tint, not solid accent, ${scheme}`, () => {
      document.documentElement.setAttribute('data-theme', scheme);
      const el = make();
      const solid = document.body.appendChild(document.createElement('span'));
      solid.style.color = 'var(--accent)';
      const accent = rgb(getComputedStyle(solid).color);
      const bg = rgb(getComputedStyle(el).backgroundColor);
      // Not the solid accent, and drawn: a tint has a fill of its own, but
      // stays near the page, far nearer than the accent is.
      expect(bg.slice(0, 3)).not.toEqual(accent.slice(0, 3));
      expect(bg[3]).toBeGreaterThan(0);
      expect(ratio(bg, accent)).toBeGreaterThan(3);
    });

    test(`${name} selected keeps text at 4.5:1 and its edge at 3:1, at rest, hovered and focused, ${scheme}`, async () => {
      document.documentElement.setAttribute('data-theme', scheme);
      // The header nav only draws wide, the bottom bar only narrow.
      await page.viewport(name === 'header nav item' ? 1280 : 390, 800);
      const el = make();
      const holds = () => {
        const style = getComputedStyle(el);
        for (const surface of surfaces()) {
          const fill = over(rgb(style.backgroundColor), surface);
          expect(ratio(rgb(style.color), fill)).toBeGreaterThanOrEqual(4.5);
          // The edge: the border. The nav items draw an underline instead.
          const edge = rgb(style.borderTopColor);
          if (edge[3] > 0 && parseFloat(style.borderTopWidth) > 0) {
            expect(ratio(over(edge, surface), surface)).toBeGreaterThanOrEqual(
              3,
            );
          }
        }
      };
      holds();
      await userEvent.hover(el);
      holds();
      await userEvent.unhover(el);
      el.focus({ focusVisible: true } as FocusOptions);
      expect(el.matches(':focus-visible')).toBe(true);
      holds();
    });
  }

  test(`a switch that is on is a tint track, keeps its role and aria-checked, ${scheme}`, () => {
    document.documentElement.setAttribute('data-theme', scheme);
    const el = html(
      '<div class="row"><button type="button" role="switch" aria-checked="true" class="row-action row-action-secondary row-action-toggle">Auto-merge<span class="row-action-switch" aria-hidden="true"><span class="row-action-thumb"></span></span></button></div>',
    );
    const button = el.querySelector('button') as HTMLElement;
    const track = el.querySelector('.row-action-switch') as HTMLElement;
    expect(button.getAttribute('role')).toBe('switch');
    expect(button.getAttribute('aria-checked')).toBe('true');
    const solid = document.body.appendChild(document.createElement('span'));
    solid.style.color = 'var(--accent)';
    const accent = rgb(getComputedStyle(solid).color);
    const bg = rgb(getComputedStyle(track).backgroundColor);
    expect(bg.slice(0, 3)).not.toEqual(accent.slice(0, 3));
    expect(ratio(bg, accent)).toBeGreaterThan(3);
    // Its edge and thumb still hold 3:1 on the row (1.4.11).
    for (const surface of surfaces()) {
      const edge = rgb(getComputedStyle(track).borderTopColor);
      expect(ratio(over(edge, surface), surface)).toBeGreaterThanOrEqual(3);
      const thumb = rgb(
        getComputedStyle(track.firstElementChild as Element).borderTopColor,
      );
      expect(ratio(thumb, over(bg, surface))).toBeGreaterThanOrEqual(3);
    }
  });

  // A switch that is off keeps its track edge and thumb at 3:1 (criterion 7,
  // WCAG 1.4.11): the off state is told apart by shape and edge, not by a fill.
  test(`a switch that is off keeps its track edge and thumb at 3:1, ${scheme}`, () => {
    document.documentElement.setAttribute('data-theme', scheme);
    const el = html(
      '<div class="row"><button type="button" role="switch" aria-checked="false" class="row-action row-action-secondary row-action-toggle">Auto-merge<span class="row-action-switch" aria-hidden="true"><span class="row-action-thumb"></span></span></button></div>',
    );
    const track = el.querySelector('.row-action-switch') as HTMLElement;
    expect(parseFloat(getComputedStyle(track).borderTopWidth)).toBeGreaterThan(
      0,
    );
    for (const surface of surfaces()) {
      const edge = rgb(getComputedStyle(track).borderTopColor);
      expect(ratio(over(edge, surface), surface)).toBeGreaterThanOrEqual(3);
      const thumb = rgb(
        getComputedStyle(track.firstElementChild as Element).borderTopColor,
      );
      expect(ratio(over(thumb, surface), surface)).toBeGreaterThanOrEqual(3);
    }
  });

  test(`the selected controls pass axe, ${scheme}`, async () => {
    document.documentElement.setAttribute('data-theme', scheme);
    for (const [, make] of controls) make();
    const { violations } = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      rules: { region: { enabled: false } },
    });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}

// The rest of the "you are here" and "this one is chosen" states: the page
// number, the theme picker and the count beside a multi-choice filter. Each
// entry gives the element that is drawn and the one that takes focus.
const chosen: [string, () => [HTMLElement, HTMLElement]][] = [
  [
    'current page number',
    () => {
      const el = html(
        '<div class="pagination"><button type="button" class="pagination-page active" aria-current="page">2</button></div>',
      ).querySelector('button') as HTMLElement;
      return [el, el];
    },
  ],
  [
    'chosen theme',
    () => {
      const el = document.body.appendChild(document.createElement('div'));
      parts.push(
        mount(DisplaySection, { target: el, props: { theme: 'light' } }),
      );
      flushSync();
      const input = el.querySelector('input:checked') as HTMLElement;
      return [input.nextElementSibling as HTMLElement, input];
    },
  ],
];

// The edge a chosen control draws: its border, or else its outline.
function edgeOf(el: Element): number[] {
  const style = getComputedStyle(el);
  if (parseFloat(style.borderTopWidth) > 0) {
    const border = rgb(style.borderTopColor);
    if (border[3] > 0) return border;
  }
  expect(style.outlineStyle, 'a chosen control has an edge').toBe('solid');
  return rgb(style.outlineColor);
}

function expectTint(el: Element) {
  const style = getComputedStyle(el);
  const accent = token('--accent');
  for (const surface of surfaces()) {
    const fill = over(rgb(style.backgroundColor), surface);
    expect(fill).not.toEqual(accent.slice(0, 3));
    expect(ratio(rgb(style.color), fill)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(over(edgeOf(el), surface), surface)).toBeGreaterThanOrEqual(3);
  }
}

for (const scheme of SCHEMES) {
  for (const [name, make] of chosen) {
    test(`${name} is a tint, at rest, hovered and focused, ${scheme}`, async () => {
      document.documentElement.setAttribute('data-theme', scheme);
      const [el, focusable] = make();
      expectTint(el);
      // The theme's radio lies over its label, so it is what takes the pointer.
      await userEvent.hover(focusable);
      expectTint(el);
      await userEvent.unhover(focusable);
      focusable.focus({ focusVisible: true } as FocusOptions);
      expect(focusable.matches(':focus-visible')).toBe(true);
      expectTint(el);
    });
  }

  test(`a multi-choice filter's count is a tint, ${scheme}`, () => {
    document.documentElement.setAttribute('data-theme', scheme);
    const badge = html('<span class="filter-group-badge">2</span>')
      .firstElementChild as Element;
    expectTint(badge);
  });

  test(`the chosen controls pass axe, ${scheme}`, async () => {
    document.documentElement.setAttribute('data-theme', scheme);
    for (const [, make] of chosen) make();
    const { violations } = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      rules: { region: { enabled: false } },
    });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}

// In forced colours each of them is ringed in a system colour, and its
// neighbour is not, so it reads as chosen without colour alone.
test.each(chosen)(
  'forced colours rings %s and only the chosen one',
  async (_, make) => {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'active' }],
    });
    try {
      const [el, focusable] = make();
      const ring = () => {
        const style = getComputedStyle(el);
        return [style.outlineStyle, style.outlineWidth];
      };
      expect(ring()).toEqual(['solid', '2px']);
      // Focused, it is still told apart from a focused unchosen control.
      focusable.focus({ focusVisible: true } as FocusOptions);
      expect(ring()).toEqual(['solid', '4px']);
      const others = [
        ...document.querySelectorAll(
          '.theme-segmented input:not(:checked) + span',
        ),
      ];
      for (const other of others)
        expect(getComputedStyle(other).outlineStyle).toBe('none');
    } finally {
      await cdp().send('Emulation.setEmulatedMedia', { features: [] });
    }
  },
);

// Forced colours drops every fill, so a selected control needs a mark that is
// not colour. matchMedia can't be forced from a page, so the stylesheet's own
// forced-colors rules are read: each selected selector gets a border or
// outline in a system colour there (#3377, #3388, #3392).
import css from '../style.css?raw';

function forcedBlocks(source: string): string {
  let out = '';
  for (const m of source.matchAll(/@media \(forced-colors: active\) \{/g)) {
    let depth = 0;
    for (
      let i = (m.index as number) + m[0].length - 1;
      i < source.length;
      i++
    ) {
      if (source[i] === '{') depth++;
      if (source[i] === '}' && --depth === 0) {
        out += source.slice(m.index as number, i + 1);
        break;
      }
    }
  }
  return out;
}

test.each([
  [
    '.filter-pill:is([aria-pressed="true"], [aria-checked="true"])',
    /border:\s*3px solid Highlight/,
  ],
  [
    'a.theme-toggle[aria-current="page"]',
    /border-bottom:\s*3px solid Highlight/,
  ],
  ['.bottom-nav-link[aria-current="page"]', /outline:\s*2px solid Highlight/],
  [
    '[role="switch"][aria-checked="true"]',
    /(?:border|outline)[^;]*(?:Highlight|CanvasText)/,
  ],
])('forced colours marks %s without colour alone', (selector, mark) => {
  const forced = forcedBlocks(css);
  const at = forced.indexOf(selector);
  expect(at, `${selector} has a forced-colors rule`).toBeGreaterThan(-1);
  expect(forced.slice(at, forced.indexOf('}', at))).toMatch(mark);
});
