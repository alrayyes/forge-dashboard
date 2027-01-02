import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../style.css';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import Branches from './+page.svelte';

// The count inside a Main branches filter pill is 12px text, so it needs 4.5:1
// (WCAG 1.4.3) against the pill fill once its own opacity is blended in. It was
// white at opacity .85 on the teal fill of the active pill: 4.04:1.
// https://github.com/alrayyes/forge-dashboard/issues/3317

const realFetch = window.fetch;

const row = (name: string, status: string) => ({
  forge: 'github',
  fullName: `acme/${name}`,
  url: `https://example.com/acme/${name}`,
  branch: 'main',
  status,
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'dev',
    committedAt: new Date().toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.com/acme/${name}/actions/runs/1`,
  staleSince: null,
});

const media = (features: { name: string; value: string }[]) =>
  cdp().send('Emulation.setEmulatedMedia', { features });

beforeEach(() => {
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
});

afterEach(async () => {
  window.fetch = realFetch;
  resetDashboardRead();
  await media([]);
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

async function mount() {
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: new Date().toISOString(),
      forges: [],
      counts: { failed: 1, passed: 1, running: 0, none: 0, total: 2 },
      branches: [row('a', 'passed'), row('b', 'failed')],
    },
  } as never);
  await render(Branches);
  await expect
    .poll(
      () => document.querySelectorAll('[data-testid="main-branch-row"]').length,
    )
    .toBe(2);
}

// Each count's contrast against its pill, with the count's opacity blended in.
function countContrasts() {
  type Rgb = [number, number, number];
  const parse = (v: string) => {
    // color-mix() computes to color(srgb 0.87 0.93 0.93), channels 0 to 1.
    const srgb = v.match(/^color\(srgb ([^)]+)\)/);
    if (srgb) {
      const [r, g, b, a = 1] = srgb[1].split(/[ /]+/).map(Number);
      return { rgb: [r * 255, g * 255, b * 255] as Rgb, a };
    }
    const m = v.match(/rgba?\(([^)]+)\)/);
    if (!m) throw new Error(`not a colour: ${v}`);
    const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).map(Number);
    return { rgb: [r, g, b] as Rgb, a };
  };
  const lum = ([r, g, b]: Rgb) => {
    const [x, y, z] = [r, g, b].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  return [
    ...document.querySelectorAll(
      '#filter-controls .filter-pill .filter-pill-count',
    ),
  ].map((count) => {
    const pill = count.closest('.filter-pill') as HTMLElement;
    const bg = parse(getComputedStyle(pill).backgroundColor);
    const fg = parse(getComputedStyle(count).color);
    let opacity = 1;
    for (let el: Element | null = count; el; el = el.parentElement) {
      opacity *= Number(getComputedStyle(el).opacity);
    }
    const alpha = fg.a * opacity;
    const blended = fg.rgb.map(
      (c, i) => c * alpha + bg.rgb[i] * (1 - alpha),
    ) as Rgb;
    const [hi, lo] = [lum(blended), lum(bg.rgb)].sort((a, b) => b - a);
    return {
      pressed: pill.getAttribute('aria-checked') === 'true',
      ratio: (hi + 0.05) / (lo + 0.05),
    };
  });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 768, 1280]) {
    test(`pill counts are 4.5:1 in ${scheme} at ${width}px`, async () => {
      await media([{ name: 'prefers-color-scheme', value: scheme }]);
      expect(matchMedia(`(prefers-color-scheme: ${scheme})`).matches).toBe(
        true,
      );
      await page.viewport(width, 800);
      await mount();
      // On a phone the pills sit behind the Filters button, in the shared
      // sheet (#6820).
      if (matchMedia('(width <= 760px)').matches) {
        await page.getByRole('button', { name: /^Filters/ }).click();
        await expect
          .element(
            page.elementLocator(document.getElementById('filter-sheet')!),
          )
          .toBeVisible();
      }
      // All has no count (#8337), so press one that does.
      await page.getByRole('radio', { name: /^Failing/ }).click();

      await expect
        .poll(() => {
          const ratios = countContrasts();
          return {
            hasPressed: ratios.some((r) => r.pressed),
            hasUnpressed: ratios.some((r) => !r.pressed),
            low: ratios
              .filter(({ ratio }) => ratio < 4.5)
              .map(
                ({ pressed, ratio }) =>
                  `${pressed ? 'active' : 'inactive'} pill count ${ratio}`,
              ),
          };
        })
        .toEqual({ hasPressed: true, hasUnpressed: true, low: [] });

      const results = await axe.run(document, {
        runOnly: { type: 'rule', values: ['color-contrast'] },
      });
      expect(results.violations).toEqual([]);
    });
  }
}
