import axe from 'axe-core';
import { afterEach, describe, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../../../.storybook/app-styles.ts';
// For their styles: the pills below are drawn from static markup.
import './ReviewPill.svelte';
import './StackLines.svelte';
import { shippedModel } from '../../shipped-in.js';
import CiPill from '../../ui/CiPill.svelte';
import { ciPillModel } from '../../ui/ci-pill-model.js';
import MilestoneChip from '../../ui/MilestoneChip.svelte';
import PackagePill from '../../ui/PackagePill.svelte';
import RefChip from '../../ui/RefChip.svelte';
import ShippedPill from '../../ui/ShippedPill.svelte';

// One hover cue for every boxed button and pill that acts: a ring around the
// whole shape, and nothing inside it underlines, at rest or hovered (#8613,
// reversing the underlines of #7002 and #8251 on hover and of #8180 and #8252
// at rest). A text link still underlines. Keyboard focus stays a
// different ring. Computed styles on the real stylesheet, in a real browser.

let host: HTMLElement;
afterEach(async () => {
  host?.remove();
  document.documentElement.removeAttribute('data-theme');
  await media();
});

const media = (forced = false) =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: forced ? 'active' : 'none' }],
  });

async function mount(html: string, width = 1280) {
  await page.viewport(width, 900);
  host = document.body.appendChild(document.createElement('main'));
  host.style.cssText = 'padding:24px;display:flex;gap:16px;flex-wrap:wrap';
  host.innerHTML = html;
}
const el = (sel: string) => host.querySelector(sel) as HTMLElement;

const ring = (e: Element) => {
  const s = getComputedStyle(e);
  return s.outlineStyle === 'none'
    ? 'none'
    : `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`;
};
/** Every underline drawn on the element or anywhere inside it. */
const underlined = (e: Element) =>
  [e, ...e.querySelectorAll('*')].filter((n) =>
    getComputedStyle(n).textDecorationLine.includes('underline'),
  ).length;
function colour(expr: string) {
  const probe = host.appendChild(document.createElement('i'));
  probe.style.color = expr;
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}
const hoverRing = () => `solid 2px ${colour('var(--control-border)')}`;

/** What acts and is drawn as a box. `ringed` is the drawn shape, where the
 * control is larger than it. */
const BOXED: {
  name: string;
  html: string;
  ringed?: string;
  width?: number;
}[] = [
  ...[
    'row-action',
    'row-action row-action-secondary',
    'row-action row-action-outlined',
    'row-action cancel',
    'row-action confirm',
    'update-all-button',
    'rerun-all-button',
    'rebase-all-button',
    'linked-pr-more',
    'review-pill',
    'stack-chip',
    'filter-pill',
    'filter-toggle',
    'clear-filters',
    'job-chip',
    'pagination-page',
    'pagination-nav',
    'btn',
    'btn btn-primary',
    'theme-toggle',
    'dialog-close',
    'repo-toggle',
    'state-menu-pill',
  ].map((cls) => ({
    name: cls,
    html: `<button type="button" class="${cls}">Act</button>`,
  })),
  // Drawn on a phone only.
  {
    name: 'filters-trigger',
    html: '<button type="button" class="filters-trigger">Filters</button>',
    width: 390,
  },
  // The package, shipped and ref chips are drawn from their components below:
  // their styles are scoped.
  ...['linked-pr', 'mb-advisory'].map((cls) => ({
    name: `a.${cls}`,
    html: `<a class="${cls}" href="#x">v1.4</a>`,
  })),
];

/** The boxed pills that carry styles of their own, drawn for real. */
const DRAWN = [
  {
    name: 'package pill',
    sel: 'a.pkg-pill',
    draw: () =>
      render(PackagePill, {
        props: {
          packages: {
            pills: [{ type: 'npm', href: '#x', label: 'npm package v1, open' }],
            more: 0,
          },
        },
        target: host,
      }),
  },
  {
    name: 'shipped-in pill',
    sel: 'a.shipped-pill',
    draw: () =>
      render(ShippedPill, {
        props: {
          model: shippedModel([
            {
              tag: 'v1.4.0',
              name: '',
              url: 'https://example.com/o/a/releases/tag/v1.4.0',
              publishedAt: '2026-12-01T00:00:00Z',
              prerelease: false,
            },
          ]),
        },
        target: host,
      }),
  },
  {
    name: 'version chip',
    sel: '.ref-chip-button',
    ringed: '.ref-chip',
    draw: () =>
      render(RefChip, {
        props: { icon: 'tag', text: 'v1.4.2', onclick: () => {} },
        target: host,
      }),
  },
];

/** What a hover must leave alone: the ring is the whole cue. */
const paint = (e: Element) => {
  const s = getComputedStyle(e);
  return [s.color, s.borderTopColor, s.backgroundColor].join(' / ');
};

// The underlines these text shapes carry are their own; hover adds none, which
// is what is counted.
const INERT = `
  <span class="linked-pr">closes o/a#1</span>
  <span class="label-chip">bug</span>
  <span class="pkg-pill">npm</span>
  <span class="milestone-chip">v1.0</span>
  <span class="ref-chip"><span class="ref-chip-text">main</span></span>
  <button type="button" class="row-action" disabled>Merge</button>
  <button type="button" class="row-action" aria-disabled="true">Merge</button>
  <button type="button" class="pagination-nav" disabled>Next</button>
  <button type="button" class="btn" disabled>Save</button>`;

const failed = ciPillModel({
  cls: 'failure',
  glyph: 'failure',
  word: 'Failed',
  counts: { passed: 3, running: 0, waiting: 0, failed: 1 },
});

describe.each(['light', 'dark'])('in the %s theme', (theme) => {
  const go = async (html: string, width?: number) => {
    document.documentElement.dataset.theme = theme;
    await mount(html, width);
  };

  test.each(BOXED)(
    'hovering $name rings it and underlines nothing',
    async ({ html, ringed, width }) => {
      await go(html, width);
      const control = el(':scope > *');
      const shape = ringed ? el(ringed) : control;
      expect(underlined(control)).toBe(0);
      expect(ring(shape)).toBe('none');
      await userEvent.hover(control);
      await expect.poll(() => ring(shape)).toBe(hoverRing());
      expect(underlined(control)).toBe(0);
      if (ringed) expect(ring(control)).toBe('none');
    },
  );

  test.each(DRAWN)(
    'the $name underlines nothing and hover only rings it',
    async ({ sel, ringed, draw }) => {
      await go('');
      await draw();
      const control = el(sel);
      const shape = ringed ? el(ringed) : control;
      const before = paint(shape);
      expect(underlined(control)).toBe(0);
      await userEvent.hover(control);
      await expect.poll(() => ring(shape)).toBe(hoverRing());
      // Past the 120 ms fade, so a colour change would have landed.
      await new Promise((done) => setTimeout(done, 200));
      expect(underlined(control)).toBe(0);
      expect(paint(shape)).toBe(before);
    },
  );

  test.each([1280, 768, 390, 320])(
    'a hovered package, shipped or version pill passes axe at %ipx without scrolling sideways',
    async (width) => {
      await go('', width);
      for (const { draw } of DRAWN) await draw();
      await userEvent.hover(el('a.pkg-pill'));
      await new Promise((done) => setTimeout(done, 200));
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const result = await axe.run(host, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'],
      });
      expect(result.violations.map((v) => v.id)).toEqual([]);
    },
  );

  test('a CI pill button rings its capsule and underlines nothing', async () => {
    await go('');
    await render(CiPill, {
      props: { model: failed, onopen: () => {} },
      target: host,
    });
    await userEvent.hover(el('button.ci-pill'));
    await expect.poll(() => ring(el('.ci-track'))).toBe(hoverRing());
    expect(ring(el('button.ci-pill'))).toBe('none');
    expect(underlined(el('button.ci-pill'))).toBe(0);
  });

  test('a CI pill that opens nothing does not change', async () => {
    await go('');
    await render(CiPill, { props: { model: failed }, target: host });
    await userEvent.hover(el('.ci-pill'));
    expect(ring(el('.ci-track'))).toBe('none');
    expect(underlined(el('.ci-pill'))).toBe(0);
  });

  test('a milestone chip rings and keeps its pointer', async () => {
    await go('');
    await render(MilestoneChip, {
      props: {
        title: 'v2',
        id: 'chip',
        targets: [{ forge: 'forge', repo: 'o/a', number: 1 }],
        onOpenIssue: () => {},
        onOpenLinked: () => {},
      },
      target: host,
    });
    const chip = el('button.milestone-chip');
    await userEvent.hover(chip);
    await expect.poll(() => ring(chip)).toBe(hoverRing());
    expect(underlined(chip)).toBe(0);
    expect(getComputedStyle(chip).cursor).toBe('pointer');
  });

  test('a text link underlines and gets no ring', async () => {
    await go('<a class="linked-pr linked-ref" href="#x">Closes #12</a>');
    const link = el('a');
    await userEvent.hover(link);
    expect(underlined(link)).toBe(1);
    expect(ring(link)).toBe('none');
  });

  test('nothing inert or switched off changes on hover', async () => {
    await go(INERT);
    for (const e of host.querySelectorAll<HTMLElement>(':scope > *')) {
      const before = underlined(e);
      await userEvent.hover(e, { force: true });
      expect(ring(e), e.outerHTML).toBe('none');
      expect(underlined(e), e.outerHTML).toBe(before);
    }
  });

  test('keyboard focus is another colour than hover, and wins over it', async () => {
    await go('<button type="button" class="row-action">Merge</button>');
    const b = el('button');
    await userEvent.tab();
    expect(b.matches(':focus-visible')).toBe(true);
    const focus = `solid 2px ${colour('var(--accent)')}`;
    expect(ring(b)).toBe(focus);
    expect(focus).not.toBe(hoverRing());
    await userEvent.hover(b);
    expect(ring(b)).toBe(focus);
  });

  test('in forced colours the hover ring is thinner than the focus ring', async () => {
    await media(true);
    await go(
      '<button type="button" class="row-action">Merge</button><button type="button" class="row-action">Close</button>',
    );
    const [first, second] = host.querySelectorAll('button');
    await userEvent.tab();
    await userEvent.hover(second);
    expect(getComputedStyle(first).outlineWidth).toBe('2px');
    expect(getComputedStyle(second).outlineStyle).toBe('solid');
    expect(getComputedStyle(second).outlineWidth).toBe('1px');
  });

  test.each([1280, 768, 390, 320])(
    'a hovered control passes axe at %ipx without scrolling sideways',
    async (width) => {
      document.documentElement.dataset.theme = theme;
      await mount(BOXED.map((b) => b.html).join(''), width);
      for (const e of host.querySelectorAll<HTMLElement>(':scope > *'))
        e.setAttribute('aria-label', e.textContent?.trim() || 'Act');
      await userEvent.hover(el('.row-action'));
      await new Promise((done) => setTimeout(done, 200));
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const result = await axe.run(host, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'],
        rules: { 'label-content-name-mismatch': { enabled: false } },
      });
      expect(result.violations.map((v) => v.id)).toEqual([]);
    },
  );
});
