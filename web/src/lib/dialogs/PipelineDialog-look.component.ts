import { afterEach, beforeEach, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../../.storybook/mock-feed';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../data/forges';
import type { Check } from '../data/pipeline-checks';
import { dialogAxe } from './dialog-axe';
import PipelineDialog, { type PipelineTarget } from './PipelineDialog.svelte';

// What the pipeline dialog looks like: its name is the visible heading, and the
// run link sits in a footer under a divider, outside the scrolling body, so a
// long list never pushes it off screen. This is the dialog drawing itself with
// the app's styles and a stubbed job list on the stream.
// Moved from tests/pipeline-dialog-footer.spec.ts and
// tests/pipeline-dialog-name.spec.ts (#5931). Tickets #3876 and #3880.

const RUN = 'https://alpha.example/example/app/actions/runs';
const LINK_NAME = 'Open run on Alpha (opens in a new tab)';

const job = (n: number, run = 9, conclusion = 'success'): Check => ({
  name: `job-${n}`,
  status: 'completed',
  conclusion,
  url: `${RUN}/${run}/job/${n}`,
});

const jobs = (count: number) =>
  Array.from({ length: count }, (_, i) => job(i + 1));

const target: PipelineTarget = {
  subtitle: 'example/app#42',
  subject: {
    kind: 'pull_request',
    forge: 'alpha',
    fullName: 'example/app',
    number: 42,
  },
  repo: { forge: 'alpha', fullName: 'example/app' },
  emptyText: 'This pull request has no checks.',
  errorText: "Couldn't load the checks",
  forgeName: 'Alpha',
};

type Size = { width: number; height: number };
const PHONE: Size = { width: 390, height: 780 };
const TABLET: Size = { width: 768, height: 1024 };
const DESKTOP: Size = { width: 1280, height: 800 };
const SIZES: Size[] = [
  { width: 360, height: 640 },
  PHONE,
  TABLET,
  DESKTOP,
  { width: 844, height: 390 },
];

let restore: () => void = () => {};

async function media(feature: string, value: string) {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: feature, value }],
  });
}

async function open(
  size: Size,
  checks: Check[],
  scheme: 'light' | 'dark' = 'light',
  over: Partial<PipelineTarget> = {},
) {
  document.documentElement.setAttribute('data-theme', scheme);
  restore = mockFeed(() => ({ checks }));
  await page.viewport(size.width, size.height);
  const screen = await render(PipelineDialog);
  await document.fonts.ready;
  screen.component.open({ ...target, ...over });
  // Passed is folded while something failed: these tests read every row.
  await expect
    .poll(() => document.querySelector('#pipeline-dialog .pipeline-group'))
    .not.toBeNull();
  document
    .querySelector<HTMLElement>(
      '#pipeline-dialog .pipeline-group-toggle[aria-expanded="false"]',
    )
    ?.click();
  await expect
    .poll(
      () =>
        document.querySelectorAll('#pipeline-dialog .pipeline-check').length,
    )
    .toBe(checks.length);
  await document.fonts.ready;
}

beforeEach(() => {
  document.documentElement.setAttribute('data-theme', 'light');
});

afterEach(async () => {
  resetForgeCapabilities();
  axeFor.reset();
  restore();
  document.querySelector('dialog')?.close();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
  await media('forced-colors', 'none');
  await cdp().send('Emulation.setSafeAreaInsetsOverride', {
    insets: { bottom: 0 },
  });
});

const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const link = () =>
  page.getByRole('link', { name: LINK_NAME }).element() as HTMLElement;
const footer = () =>
  dialog().querySelector('.pipeline-dialog-footer') as HTMLElement;

// Reads the link's box until two reads in a row agree, so a slide-in or a late
// render can't decide the result.
async function settledBox() {
  let last = '';
  await expect
    .poll(() => {
      const now = JSON.stringify(link().getBoundingClientRect());
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  return link().getBoundingClientRect();
}

async function insideViewport() {
  const box = await settledBox();
  expect(box.width).toBeGreaterThan(0);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(window.innerWidth);
  expect(box.y + box.height).toBeLessThanOrEqual(window.innerHeight);
}

// ---- Contrast -------------------------------------------------------------
// axe skips colour contrast inside an open modal dialog (its nodes come back
// inapplicable, issue #6795), so a live run says nothing about contrast. Two
// checks stand in. `clean` keeps a copy of the dialog and `contrastClean` runs
// axe's rule over the copies once the dialog is closed, drawn non-modal (the
// shared helper in dialog-axe.ts); it fails if the rule found no text to check. `expectReadable` computes the
// ratio itself for the one control this file is about.
const axeFor = dialogAxe(dialog);
const clean = axeFor.clean;
const contrastClean = axeFor.contrastClean;

type Rgb = [number, number, number];

function luminance([r, g, b]: Rgb): number {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function parse(value: string) {
  const m = value.match(/rgba?\(([^)]+)\)/);
  if (!m) throw new Error(`not a colour: ${value}`);
  const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).map(Number);
  return { rgb: [r, g, b] as Rgb, alpha: a };
}

// What is behind the control: the first opaque background above it.
function behind(el: Element): Rgb {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const bg = parse(getComputedStyle(node).backgroundColor);
    if (bg.alpha === 1) return bg.rgb;
  }
  throw new Error('no opaque background behind the control');
}

// The run button's text clears 4.5:1 and its border 3:1 (WCAG 2.2 SC 1.4.3
// and 1.4.11). The ratio is also bounded above 1, so a text drawn in the
// background's own colour can't pass as an unmeasurable value.
function expectReadable(control: Element, label: string) {
  const style = getComputedStyle(control);
  const bg = behind(control);
  const text = contrast(parse(style.color).rgb, bg);
  const border = contrast(parse(style.borderTopColor).rgb, bg);
  expect(text, `${label} text contrast`).toBeGreaterThanOrEqual(4.5);
  expect(border, `${label} border contrast`).toBeGreaterThanOrEqual(3);
  expect(
    parse(style.color).rgb,
    `${label} text differs from its background`,
  ).not.toEqual(bg);
}

// ---- The name -------------------------------------------------------------

test('the dialog is named by its visible heading and carries no aria-label', async () => {
  await open(DESKTOP, jobs(1));
  const heading = dialog().querySelector('h2') as HTMLElement;
  expect(heading.textContent?.trim()).toBe('Pipeline checks');
  const id = heading.getAttribute('id');
  expect(id).toBeTruthy();
  expect(dialog().getAttribute('aria-labelledby')).toBe(id);
  expect(dialog().hasAttribute('aria-label')).toBe(false);
  // The accessible name equals the heading text.
  await expect
    .element(
      page.getByRole('dialog', {
        name: heading.textContent?.trim() ?? '',
        exact: true,
      }),
    )
    .toBeVisible();
});

for (const size of [PHONE, TABLET, DESKTOP]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the one-check dialog passes axe in ${scheme} at ${size.width}px`, async () => {
      await open(size, jobs(1), scheme);
      expect(await clean(), 'axe').toEqual([]);
      expect(await contrastClean(), 'contrast').toEqual([]);
    });
  }
}

// ---- The footer -----------------------------------------------------------

for (const size of SIZES) {
  for (const scheme of ['light', 'dark'] as const) {
    for (const count of [4, 40]) {
      test(`the run link is on screen at ${size.width}x${size.height}, ${scheme}, ${count} checks`, async () => {
        await open(size, jobs(count), scheme);
        await expect.element(link()).toBeVisible();
        await insideViewport();
      });
    }
  }
}

test('the run link stays on screen at 200% root font', async () => {
  await open(PHONE, jobs(40));
  document.documentElement.style.fontSize = '200%';
  await expect
    .poll(() => getComputedStyle(document.documentElement).fontSize)
    .toBe('32px');
  await insideViewport();
});

for (const size of [{ width: 360, height: 640 }, PHONE, TABLET, DESKTOP]) {
  test(`the run link is a real outlined button, 44px high, full width on a phone, at ${size.width}x${size.height}`, async () => {
    await open(size, jobs(40));
    const inFooter = footer().querySelectorAll('a');
    expect(inFooter).toHaveLength(1);
    expect(inFooter[0].getAttribute('aria-label')).toBe(LINK_NAME);
    expect(
      dialog()
        .querySelector('.pipeline-dialog-body')
        ?.querySelectorAll(`a[aria-label="${LINK_NAME}"]`),
    ).toHaveLength(0);
    await settledBox();
    const a = link();
    await expect
      .poll(() => {
        const box = a.getBoundingClientRect();
        const style = getComputedStyle(a);
        const checks: [string, boolean][] = [
          ['under 44px high', box.height >= 44],
          ['no border', Number.parseFloat(style.borderTopWidth) > 0],
          [
            'not full width',
            size.width >= 761 ||
              box.width > footer().getBoundingClientRect().width - 40,
          ],
        ];
        return checks.filter(([, ok]) => !ok).map(([what]) => what);
      })
      .toEqual([]);
    expect(a.textContent?.trim()).toBe('Open run on Alpha');
    expect(a.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(1);
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toMatch(/noopener/);
  });
}

test('several runs with a failure link the failed run and say so', async () => {
  await open(DESKTOP, [job(1, 7, 'failure'), job(2, 9)]);
  const failed = page
    .getByRole('link', {
      name: 'Open latest failed run on Alpha (opens in a new tab)',
    })
    .element();
  expect(failed.getAttribute('href')).toBe(`${RUN}/7`);
  expect(failed.textContent?.trim()).toBe('Open latest failed run on Alpha');
  expect(dialog().textContent).not.toMatch(/whole run/i);
});

test('several runs with nothing failed link the newest and say latest', async () => {
  await open(DESKTOP, [job(1, 7), job(2, 9)]);
  const latest = page
    .getByRole('link', {
      name: 'Open latest run on Alpha (opens in a new tab)',
    })
    .element();
  expect(latest.getAttribute('href')).toBe(`${RUN}/9`);
});

test('no run id means no run link', async () => {
  await open(DESKTOP, [
    {
      name: 'external',
      status: 'completed',
      conclusion: 'success',
      url: 'https://ci.example/build/1',
    },
  ]);
  expect(dialog().querySelectorAll('.pipeline-dialog-footer a')).toHaveLength(
    0,
  );
});

test('a bottom safe-area inset pads the footer and keeps the button whole', async () => {
  const inset = 34;
  await cdp().send('Emulation.setSafeAreaInsetsOverride', {
    insets: { bottom: inset },
  });
  await open(PHONE, jobs(40));
  await insideViewport();
  await expect
    .poll(() => {
      const pad = Number.parseFloat(getComputedStyle(footer()).paddingBottom);
      const b = link().getBoundingClientRect();
      const checks: [string, boolean][] = [
        ['padding under 12px plus the inset', pad >= 12 + inset],
        ['button under 44px high', b.height >= 44],
        [
          'button closer to the edge than the inset',
          window.innerHeight - b.bottom >= inset,
        ],
      ];
      return checks.filter(([, ok]) => !ok).map(([what]) => what);
    })
    .toEqual([]);
});

test('with no inset the footer keeps its 12px padding', async () => {
  await open(PHONE, jobs(40));
  expect(getComputedStyle(footer()).paddingBottom).toBe('12px');
});

test('on desktop the run link is at least 24px high and left aligned', async () => {
  await open(DESKTOP, jobs(4));
  await settledBox();
  await expect
    .poll(() => {
      const box = link().getBoundingClientRect();
      const offset = box.x - dialog().getBoundingClientRect().x;
      return { tallEnough: box.height >= 24, leftAligned: offset < 40 };
    })
    .toEqual({ tallEnough: true, leftAligned: true });
});

for (const size of [PHONE, TABLET, DESKTOP]) {
  test(`the body scrolls to its last row above the footer at ${size.width}px`, async () => {
    await open(size, jobs(40));
    const last = dialog().querySelector(
      '.pipeline-check:last-child',
    ) as HTMLElement;
    last.scrollIntoView({ block: 'end' });
    await expect
      .poll(
        () =>
          last.getBoundingClientRect().bottom <=
          link().getBoundingClientRect().top,
      )
      .toBe(true);
  });
}

test('the run link is the last stop in tab order and shows its focus ring', async () => {
  await open(PHONE, jobs(4));
  (dialog().querySelector('a[href$="/job/4"]') as HTMLElement).focus();
  await userEvent.tab();
  expect(document.activeElement).toBe(link());
  expect(getComputedStyle(link()).outlineStyle).toBe('solid');
});

for (const scheme of ['light', 'dark'] as const) {
  for (const size of [PHONE, TABLET, DESKTOP]) {
    test(`the footer passes axe and is readable in ${scheme} at ${size.width}px`, async () => {
      await open(size, jobs(40), scheme);
      expectReadable(link(), 'run link');
      expect(await clean(), 'axe').toEqual([]);
      expect(await contrastClean(), 'contrast').toEqual([]);
    });
  }
}

test('forced colors keep the run link a bordered button and pass axe', async () => {
  await media('forced-colors', 'active');
  await open(PHONE, jobs(40));
  expect(matchMedia('(forced-colors: active)').matches).toBe(true);
  expect(
    Number.parseFloat(getComputedStyle(link()).borderTopWidth),
  ).toBeGreaterThan(0);
  expect(await clean(), 'axe').toEqual([]);
  expect(await contrastClean(), 'contrast').toEqual([]);
});

// The forge's logo beside the run button (#5198).
const markIn = (el: Element) => el.querySelector('svg.forge-mark');

test('the run link carries its forge mark', async () => {
  registerForgeCapabilities([
    { forge: target.repo.forge, capabilities: { brandMark: 'github' } },
  ]);
  await open(DESKTOP, jobs(1));
  expect(markIn(link())?.getAttribute('data-mark')).toBe('github');
});

test('the run link keeps its name with the mark in', async () => {
  registerForgeCapabilities([
    { forge: target.repo.forge, capabilities: { brandMark: 'forgejo' } },
  ]);
  await open(DESKTOP, jobs(1));
  expect(link().textContent?.trim()).toBe('Open run on Alpha');
});

test('a forge with no mark leaves the run link as it was', async () => {
  await open(DESKTOP, jobs(1));
  expect(markIn(link())).toBeNull();
});

test('a failed check page, which may be another service, carries no mark', async () => {
  registerForgeCapabilities([
    { forge: target.repo.forge, capabilities: { brandMark: 'github' } },
  ]);
  await open(DESKTOP, [
    {
      name: 'external',
      status: 'completed',
      conclusion: 'failure',
      url: 'https://ci.example/build/1',
    },
  ]);
  const a = dialog().querySelector('.pipeline-dialog-footer a') as Element;
  expect(markIn(a)).toBeNull();
});

test('that failed check page is the link the test looked at', async () => {
  await open(DESKTOP, [
    {
      name: 'external',
      status: 'completed',
      conclusion: 'failure',
      url: 'https://ci.example/build/1',
    },
  ]);
  const a = dialog().querySelector('.pipeline-dialog-footer a') as Element;
  expect(a.textContent).toContain('Open failed check page');
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the run link with its mark passes axe and is readable in ${scheme}`, async () => {
    registerForgeCapabilities([
      { forge: target.repo.forge, capabilities: { brandMark: 'github' } },
    ]);
    await open(PHONE, jobs(4), scheme);
    expectReadable(link(), 'run link');
    expect(await clean(), 'axe').toEqual([]);
  });
}
