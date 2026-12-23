import axe from 'axe-core';
import { afterEach, describe, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import './../../.storybook/app-styles.ts';
import CiPill from './ui/CiPill.svelte';
import { ciPillModel } from './ui/ci-pill-model.js';
import MergeState from './ui/MergeState.svelte';

// Every filled and outlined control reacts to the pointer (#8251): a filled
// action moves 18% toward --ink, the bulk buttons take a 22% accent tint, the
// selected filter pill a 24% one, ↻ Update a 6% wash of its own colour and a
// CI pill button underlines. Each fades over 120ms and, with reduced motion,
// changes at once. Computed styles on the real stylesheet, in both themes.

const FADE = 120;

let host: HTMLElement;
afterEach(async () => {
  host?.remove();
  document.documentElement.removeAttribute('data-theme');
  await motion('no-preference');
});

const motion = (value: 'reduce' | 'no-preference') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }],
  });

// The colour a CSS expression gives in the current theme, as 0-255 channels.
function rgba(expr: string): number[] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', {
    willReadFrequently: true,
  }) as CanvasRenderingContext2D;
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = expr;
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  ctx.fillStyle = resolved;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2], d[3] / 255];
}
const same = (a: string, b: string) => {
  const x = rgba(a);
  const y = rgba(b);
  // 8-bit rounding between two routes to the same colour.
  return x.every((v, i) => Math.abs(v - y[i]) <= 1.5);
};
function lum([r, g, b]: number[]) {
  const [R, G, B] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(rgba(a)), lum(rgba(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const bg = (e: Element) => getComputedStyle(e).backgroundColor;
const fg = (e: Element) => getComputedStyle(e).color;
const edge = (e: Element) => getComputedStyle(e).borderTopColor;
const wait = (ms = FADE + 80) => new Promise((done) => setTimeout(done, ms));

async function mount(width: number, html: string) {
  await page.viewport(width, 900);
  host = document.body.appendChild(document.createElement('div'));
  host.style.cssText = 'padding:24px;display:flex;gap:12px;flex-wrap:wrap';
  host.innerHTML = html;
}
const el = (sel: string) => host.querySelector(sel) as HTMLElement;
const BEHIND = {
  merge: {
    pill: { status: 'behind', label: 'Behind' },
    update: { kind: 'open', press: () => {} },
  } as never,
};

const FILLED = `
  <button class="row-action" id="merge">Merge</button>
  <a class="row-action row-action-resolve" id="resolve" href="#x">Resolve</a>`;
const BULK = `
  <div class="bulk-actions">
    <span class="bulk-action"><button class="update-all-button">Update all (1)</button></span>
    <span class="bulk-action"><button class="rerun-all-button">Rerun all (2)</button></span>
    <span class="bulk-action"><button class="rebase-all-button">Rebase all (3)</button></span>
  </div>`;
const INERT = `
  <button class="row-action" id="off" disabled>Merge</button>
  <button class="row-action" id="locked" aria-disabled="true">Merge</button>
  <button class="row-action confirm" id="confirm">Confirm merge?</button>
  <button class="row-action cancel" id="cancel">Cancel</button>
  <button class="row-action wait-chip-action" id="queued">Cancel</button>
  <button class="row-action row-action-secondary" id="secondary">Update branch</button>
  <button class="row-action row-action-outlined" id="outlined">Rebase</button>
  <button class="rebase-all-button" id="bulk-off" aria-disabled="true">Rebase all</button>`;
const PILLS = `
  <div class="filter-pills">
    <button class="filter-pill" id="selected" aria-pressed="true">All <span class="filter-pill-count">7</span></button>
  </div>`;

describe.each([1280, 768, 390])('at %ipx', (width) => {
  describe.each(['light', 'dark'])('in the %s theme', (theme) => {
    const go = async (html: string) => {
      document.documentElement.dataset.theme = theme;
      await mount(width, html);
    };

    test('a filled action moves 18% toward --ink and keeps 4.5:1', async () => {
      await go(FILLED);
      for (const id of ['#merge', '#resolve']) {
        const b = el(id);
        const rest = bg(b);
        await userEvent.hover(b);
        await wait();
        expect(bg(b), id).not.toBe(rest);
        expect(
          same(bg(b), 'color-mix(in srgb, var(--accent) 82%, var(--ink))'),
          id,
        ).toBe(true);
        expect(contrast(fg(b), bg(b)), id).toBeGreaterThanOrEqual(4.5);
        await userEvent.unhover(b);
      }
    });

    test('the bulk buttons take a 22% accent tint and --accent-text', async () => {
      await go(BULK);
      for (const b of host.querySelectorAll<HTMLElement>(
        '.bulk-action > button',
      )) {
        const name = b.textContent as string;
        await userEvent.hover(b);
        await wait();
        expect(
          same(bg(b), 'color-mix(in srgb, var(--accent) 22%, var(--surface))'),
          name,
        ).toBe(true);
        expect(same(fg(b), 'var(--accent-text)'), name).toBe(true);
        expect(contrast(fg(b), bg(b)), name).toBeGreaterThanOrEqual(4.5);
        await userEvent.unhover(b);
      }
    });

    test('the selected filter pill deepens its tint to 24%, text unchanged', async () => {
      await go(PILLS);
      const p = el('#selected');
      const textRest = fg(p);
      await userEvent.hover(p);
      await wait();
      expect(
        same(bg(p), 'color-mix(in srgb, var(--accent) 24%, var(--surface))'),
      ).toBe(true);
      expect(fg(p)).toBe(textRest);
      expect(contrast(fg(p), bg(p))).toBeGreaterThanOrEqual(4.5);
    });

    test('a CI pill button underlines and keeps every colour', async () => {
      await go('');
      const model = ciPillModel({
        cls: 'failure',
        glyph: 'failure',
        word: 'Failed',
        counts: { passed: 3, running: 0, waiting: 0, failed: 1 },
      });
      await render(CiPill, {
        props: { model, onopen: () => {} },
        target: host,
      });
      const pill = el('button.ci-pill');
      const track = el('.ci-track');
      const look = () => [
        bg(pill),
        fg(pill),
        bg(track),
        getComputedStyle(track).filter,
      ];
      const rest = look();
      expect(getComputedStyle(pill).textDecorationLine).toBe('none');
      await userEvent.hover(pill);
      expect(getComputedStyle(pill).textDecorationLine).toBe('underline');
      expect(look()).toEqual(rest);
    });

    test('↻ Update gets a 6% wash of its own colour', async () => {
      await go('');
      await render(MergeState, { props: BEHIND, target: host });
      const b = el('.row-action.behind-update');
      expect(bg(b)).toBe('rgba(0, 0, 0, 0)');
      await userEvent.hover(b);
      await wait();
      expect(
        same(bg(b), 'color-mix(in srgb, var(--warning) 6%, transparent)'),
      ).toBe(true);
      expect(same(fg(b), 'var(--warning)')).toBe(true);
    });

    test('a disabled, locked, confirm or cancel control does not change on hover', async () => {
      await go(INERT);
      for (const b of host.querySelectorAll<HTMLElement>('button')) {
        const rest = [bg(b), fg(b), edge(b)];
        await userEvent.hover(b);
        await wait();
        expect(b.matches(':hover'), b.id).toBe(true);
        expect([bg(b), fg(b), edge(b)], b.id).toEqual(rest);
        await userEvent.unhover(b);
      }
    });

    test('the Auto-merge toggle keeps its own hover, with no fade added', async () => {
      await go(
        '<button class="row-action row-action-toggle" id="t">Auto-merge</button>',
      );
      const t = el('#t');
      expect(getComputedStyle(t).transitionDuration).toBe('0s');
      await userEvent.hover(t);
      expect(
        same(bg(t), 'color-mix(in srgb, var(--ink) 7%, transparent)'),
      ).toBe(true);
    });
  });
});

test('a Retry beside the Behind chip is a filled action and darkens like one', async () => {
  for (const theme of ['light', 'dark']) {
    document.documentElement.dataset.theme = theme;
    await mount(
      1280,
      '<main><span class="merge-state behind-widget"><span class="row-action-locked"><button class="row-action behind-update" id="retry">Retry</button></span></span></main>',
    );
    const b = el('#retry');
    await userEvent.hover(b);
    await wait();
    expect(
      same(bg(b), 'color-mix(in srgb, var(--accent) 82%, var(--ink))'),
      theme,
    ).toBe(true);
    expect(contrast(fg(b), bg(b)), theme).toBeGreaterThanOrEqual(4.5);
    const r = await axe.run(host, { runOnly: ['wcag2aa'] });
    expect(
      r.violations.map((v) => v.id),
      theme,
    ).toEqual([]);
    await userEvent.unhover(b);
  }
});

test('a hover fades in over 120ms ease-out', async () => {
  await mount(1280, `${FILLED}${BULK}`);
  await render(MergeState, { props: BEHIND, target: host });
  for (const sel of [
    '#merge',
    '#resolve',
    '.update-all-button',
    '.rerun-all-button',
    '.rebase-all-button',
    '.behind-update',
  ]) {
    await userEvent.hover(el(sel));
    const s = getComputedStyle(el(sel));
    expect(
      s.transitionDuration.split(', ').every((d) => d === '0.12s'),
      sel,
    ).toBe(true);
    expect(
      s.transitionTimingFunction.split(', ').every((f) => f === 'ease-out'),
      sel,
    ).toBe(true);
    await userEvent.unhover(el(sel));
  }
});

test('a state change under a resting pointer snaps, so a scan never sees a half-faded colour', async () => {
  await mount(
    1280,
    `${FILLED}${PILLS}<button class="filter-pill" id="plain" aria-pressed="false">Failing</button>`,
  );
  const pill = el('#selected');
  await userEvent.hover(pill);
  expect(getComputedStyle(pill).transitionDuration).toBe('0s');
  pill.setAttribute('aria-pressed', 'false');
  expect(getComputedStyle(pill).backgroundColor).toBe(
    getComputedStyle(el('#plain')).backgroundColor,
  );
  const merge = el('#merge');
  await userEvent.hover(merge);
  merge.setAttribute('aria-disabled', 'true');
  expect(getComputedStyle(merge).transitionDuration).toBe('0s');
});

test('with reduced motion the change is instant', async () => {
  await motion('reduce');
  await mount(1280, `${FILLED}${BULK}${PILLS}`);
  await render(MergeState, { props: BEHIND, target: host });
  for (const sel of [
    '#merge',
    '#resolve',
    '.update-all-button',
    '#selected',
    '.behind-update',
  ]) {
    const s = getComputedStyle(el(sel));
    expect(
      s.transitionDuration.split(', ').every((d) => d === '0s'),
      sel,
    ).toBe(true);
  }
  const b = el('#merge');
  await userEvent.hover(b);
  expect(same(bg(b), 'color-mix(in srgb, var(--accent) 82%, var(--ink))')).toBe(
    true,
  );
});

test('the hovered controls pass axe in both themes', async () => {
  for (const theme of ['light', 'dark']) {
    document.documentElement.dataset.theme = theme;
    for (const width of [1280, 390]) {
      await mount(width, `<main>${FILLED}${BULK}${PILLS}</main>`);
      await userEvent.hover(el('#merge'));
      await wait();
      const r = await axe.run(host, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'],
      });
      expect(
        r.violations.map((v) => v.id),
        `${theme} ${width}`,
      ).toEqual([]);
    }
  }
});
