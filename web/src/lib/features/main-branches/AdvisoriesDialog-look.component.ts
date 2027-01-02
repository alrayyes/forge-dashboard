import { afterEach, beforeEach, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../data/forges';
import { dialogAxe } from '../../dialogs/dialog-axe';
import AdvisoriesDialog, {
  type AdvisoriesTarget,
} from './AdvisoriesDialog.svelte';

// What the advisories dialog looks like: its controls carry the standard
// button border, the severity pills are the shared 32px pill, a long package
// name stays inside its row, and the detail leaves a phone's height to the
// scrolling body. This is the dialog drawing itself with the app's styles.
// Moved from tests/advisories-dialog-button-border.spec.ts,
// tests/advisory-chip-fit.spec.ts and tests/advisory-detail-scroll-share.spec.ts
// (#5931). Tickets #3902, #3389, #4614 and #3390.

const REPO = 'acme-platform/critical-infrastructure-scanner';
const LIST_URL = `https://example.com/${REPO}/security/dependabot`;
const TITLE =
  'Prototype pollution in lodash-es allows remote code execution via crafted input';
const LONG_PACKAGE = `@acme-platform/${'very-long-package-name-'.repeat(2)}core-runtime-lib`;

const advisory = (
  n: number,
  over: { severity?: string; summary?: string; package?: string } = {},
) => ({
  number: n,
  state: 'open',
  severity: over.severity ?? 'high',
  summary: over.summary ?? `Flaw ${n}`,
  ghsaId: `GHSA-aaaa-bbbb-${n}`,
  package: over.package ?? `pkg-${n}`,
  ecosystem: 'npm',
  manifestPath: 'requirements.txt',
  openedAt: new Date(Date.now() - n * 86_400_000).toISOString(),
  patchedVersion: '2.0.0',
  url: `${LIST_URL}/${n}`,
});

const BODIES = {
  // Two severities, so the pills have something to filter.
  severities: [
    advisory(1, { severity: 'critical' }),
    advisory(2, { severity: 'high' }),
  ],
  longPackage: [
    advisory(1, { summary: 'Long package', package: LONG_PACKAGE }),
    advisory(2, { summary: 'Short flaw' }),
  ],
  longTitle: [advisory(1, { summary: TITLE }), advisory(2)],
};

const target: AdvisoriesTarget = {
  forge: 'alpha',
  fullName: REPO,
  branch: 'main',
  advisories: {
    state: 'known',
    count: 2,
    highest: 'critical',
    url: LIST_URL,
  } as AdvisoriesTarget['advisories'],
};

const realFetch = window.fetch;

async function open(
  advisories: object[],
  scheme: 'light' | 'dark',
  size: { width: number; height?: number },
) {
  document.documentElement.setAttribute('data-theme', scheme);
  window.fetch = (async () =>
    new Response(
      JSON.stringify({ state: 'known', url: LIST_URL, advisories }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as unknown as typeof fetch;
  await page.viewport(size.width, size.height ?? 900);
  document.body.style.minHeight = '0';
  const screen = await render(AdvisoriesDialog);
  await document.fonts.ready;
  screen.component.open(target);
  await expect.element(page.getByTestId('advisories-dialog')).toBeVisible();
  await expect
    .poll(() => page.getByTestId('advisory-row').elements().length)
    .toBe(advisories.length);
  await document.fonts.ready;
}

async function media(feature: string, value: string) {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: feature, value }],
  });
}

beforeEach(() => {
  document.documentElement.setAttribute('data-theme', 'light');
});

afterEach(async () => {
  resetForgeCapabilities();
  axeFor.reset();
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.documentElement.removeAttribute('data-theme');
  document.body.style.minHeight = '';
  await media('forced-colors', 'none');
});

const dialog = () => page.getByTestId('advisories-dialog').element();
const inDialog = (sel: string) => {
  const el = dialog().querySelector(sel);
  if (!el) throw new Error(`${sel} is not in the dialog`);
  return el as HTMLElement;
};
const byTestId = (id: string) => page.getByTestId(id).element() as HTMLElement;

// axe skips colour contrast inside an open modal dialog, so the live run says
// nothing about it. The shared helper checks contrast on a copy drawn
// non-modal; `contrastClean` closes the dialog, so each test calls it last.
const axeFor = dialogAxe(() => dialog() as HTMLDialogElement);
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

// The --control-border token as the browser resolves it, read off a probe
// inside the control so it sees the same theme.
function tokenColour(el: Element, token: string): Rgb {
  const probe = document.createElement('span');
  probe.style.color = `var(${token})`;
  el.appendChild(probe);
  const rgb = parse(getComputedStyle(probe).color).rgb;
  probe.remove();
  return rgb;
}

// The control's border is the standard one and clears 3:1 against the first
// opaque background above it (WCAG 2.2 SC 1.4.11).
function expectStandardBorder(control: Element, label: string) {
  const border = parse(getComputedStyle(control).borderTopColor).rgb;
  expect(border, `${label} uses --control-border`).toEqual(
    tokenColour(control, '--control-border'),
  );
  let behind: Rgb = [255, 255, 255];
  for (let node = control.parentElement; node; node = node.parentElement) {
    const bg = parse(getComputedStyle(node).backgroundColor);
    if (bg.alpha === 1) {
      behind = bg.rgb;
      break;
    }
  }
  expect(contrast(border, behind), `${label} contrast`).toBeGreaterThanOrEqual(
    3,
  );
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test(`the dialog buttons have the standard border in ${scheme} at ${width}px`, async () => {
      await open(BODIES.severities, scheme, { width });

      // List view: every pill (pressed and not), the X, the footer Close.
      const pills = [...dialog().querySelectorAll('.adv-filters .filter-pill')];
      expect(pills).toHaveLength(3);
      await userEvent.click(page.getByTestId('advisory-filter-critical'));
      for (const [i, pill] of pills.entries()) {
        if (pill.getAttribute('aria-checked') === 'true') {
          continue;
        }
        expectStandardBorder(pill, `pill ${i}`);
      }
      expectStandardBorder(inDialog('.adv-close'), 'close X');
      expectStandardBorder(inDialog('.adv-footer .adv-ghost'), 'footer Close');
      expect(await clean(), 'list').toEqual([]);

      // Detail view: Back and Open on the forge.
      await userEvent.click(page.getByTestId('advisory-row').first());
      await expect.element(page.getByTestId('advisory-detail')).toBeVisible();
      expectStandardBorder(byTestId('advisory-back'), 'Back');
      expectStandardBorder(byTestId('advisory-open-on-forge'), 'Open on forge');
      expect(await clean(), 'detail').toEqual([]);
      expect(await contrastClean(), 'contrast').toEqual([]);
    });
  }
}

test('the pressed pill takes the shared accent tint in light', async () => {
  await open(BODIES.severities, 'light', { width: 1280 });
  const pill = byTestId('advisory-filter-critical');
  await userEvent.click(pill);
  await expect.element(pill).toHaveAttribute('aria-checked', 'true');
  const drawn = getComputedStyle(pill);
  const colour = (token: string) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${token})`;
    pill.appendChild(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  };
  expect(pill.classList.contains('filter-pill')).toBe(true);
  expect(drawn.backgroundColor).toBe(colour('--accent-tint'));
  expect(drawn.borderTopColor).toBe(colour('--accent'));
});

// The severity filter is the shared FilterPill in a labelled FilterGroup: 32px
// high with a count, and on a phone a 44px hit area around the drawn pill.
for (const width of [1280, 390, 320]) {
  test(`the filter pills are shared 32px pills with a count at ${width}px`, async () => {
    await open(BODIES.severities, 'light', { width });
    const group = page
      .getByRole('radiogroup', { name: 'Show', exact: true })
      .element();
    const label = group.querySelector('.filter-group-label');
    expect(label).not.toBeNull();
    await expect.element(page.elementLocator(label as Element)).toBeVisible();
    const pills = [...group.querySelectorAll<HTMLElement>('.filter-pill')];
    expect(pills).toHaveLength(3);
    for (const pill of pills) {
      expect(pill.getBoundingClientRect().height).toBe(32);
      // The All pill carries no count (#8337); the others do.
      const count = pill.querySelector('.filter-pill-count')?.textContent;
      if (/^All/.test(pill.textContent?.trim() ?? ''))
        expect(count).toBeUndefined();
      else expect(count).toMatch(/^\d+$/);
      if (width > 760) {
        continue;
      }
      const r = pill.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const owns = (y: number) => {
        const e = document.elementFromPoint(x, y);
        return e === pill || pill.contains(e);
      };
      expect([owns(r.top - 5), owns(r.bottom + 5)]).toEqual([true, true]);
    }
  });
}

test('the provider chip keeps its decorative border', async () => {
  await open(BODIES.severities, 'light', { width: 1280 });
  expect(getComputedStyle(inDialog('.adv-source')).borderTopColor).toBe(
    'rgb(217, 224, 232)',
  );
});

test('forced colors still marks the pressed pill with a 3px border', async () => {
  await media('forced-colors', 'active');
  await open(BODIES.severities, 'light', { width: 1280 });
  expect(matchMedia('(forced-colors: active)').matches).toBe(true);
  const pill = byTestId('advisory-filter-critical');
  await userEvent.click(pill);
  await expect.element(pill).toHaveAttribute('aria-checked', 'true');
  expect(getComputedStyle(pill).borderTopWidth).toBe('3px');
  expect(await clean(), 'axe').toEqual([]);
  expect(await contrastClean(), 'contrast').toEqual([]);
});

// A long package name stays inside its row. The package chip was nowrap with
// no max width, so a scoped npm name pushed past the row and clipped the
// ecosystem after it.
for (const width of [320, 390, 820, 1280]) {
  test(`at ${width}px the package chip ends inside its row and keeps the ecosystem`, async () => {
    expect(LONG_PACKAGE.length).toBeGreaterThanOrEqual(60);
    await open(BODIES.longPackage, 'light', { width });
    const row = page.getByTestId('advisory-row').first().element();
    const chips = [...dialog().querySelectorAll('.adv-chip-package')];
    const [chip, short] = chips.map((c) => c.getBoundingClientRect());
    const rowBox = row.getBoundingClientRect();
    expect(rowBox.width).toBeGreaterThan(0);
    expect(chip.width).toBeGreaterThan(0);
    expect(short.height).toBeGreaterThan(0);
    expect(chip.x, 'chip starts inside the row').toBeGreaterThanOrEqual(
      rowBox.x,
    );
    expect(chip.x + chip.width, 'chip ends inside the row').toBeLessThanOrEqual(
      rowBox.x + rowBox.width,
    );
    expect(short.height, 'short chip does not wrap').toBeLessThan(26);
    // The full name and the ecosystem are in the text, not cut away.
    expect(chips[0].textContent).toContain(LONG_PACKAGE);
    expect(chips[0].textContent).toContain('npm');

    expect(
      document.documentElement.scrollWidth - window.innerWidth,
      'no horizontal page overflow',
    ).toBeLessThanOrEqual(0);
    const body = inDialog('.adv-body');
    expect(body.clientWidth).toBeGreaterThan(0);
    expect(
      body.scrollWidth - body.clientWidth,
      'no horizontal dialog overflow',
    ).toBeLessThanOrEqual(0);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 390, 820, 1280]) {
    test(`the list with a long package name passes axe in ${scheme} at ${width}px`, async () => {
      await open(BODIES.longPackage, scheme, { width });
      expect(await clean(dialog(), null)).toEqual([]);
      expect(await contrastClean(), 'contrast').toEqual([]);
    });
  }
}

// The advisory detail leaves most of a small phone to the scrolling body: the
// title block scrolls with it and the footer that repeated Back and Close is
// gone.
for (const scheme of ['light', 'dark'] as const) {
  for (const [width, height, share] of [
    [320, 568, 0.5],
    [390, 664, 0.5],
    [1280, 900, 0],
  ]) {
    test(`the detail scroll area is a fair share of ${width}x${height} in ${scheme}`, async () => {
      await open(BODIES.longTitle, scheme, { width, height });
      await userEvent.click(page.getByTestId('advisory-row').first());
      await expect.element(page.getByTestId('advisory-detail')).toBeVisible();
      const body = inDialog('.adv-body');
      expect(
        body.getBoundingClientRect().height / height,
      ).toBeGreaterThanOrEqual(share);

      // The title is part of the scrolling body now.
      expect(inDialog('.adv-body .adv-title').textContent?.trim()).toBe(TITLE);
      await expect
        .element(page.elementLocator(dialog()))
        .toHaveAccessibleName(TITLE);
      expect(dialog().querySelector('.adv-footer')).toBeNull();

      // Back and Close stay reachable, and at 44px on a phone.
      const min = width <= 760 ? 44 : 32;
      for (const sel of ['.adv-back', '.adv-close']) {
        const box = inDialog(sel).getBoundingClientRect();
        expect(box.height, sel).toBeGreaterThanOrEqual(min);
        expect(box.width, sel).toBeGreaterThan(0);
      }
      // The shared close X is 44px at every width.
      expect(inDialog('.adv-close').getBoundingClientRect().width).toBe(44);
      await expect.element(page.getByTestId('advisory-back')).toHaveFocus();
      await userEvent.tab();
      expect(document.activeElement).toBe(inDialog('.adv-close'));

      expect(await clean()).toEqual([]);
      expect(await contrastClean(), 'contrast').toEqual([]);
    });
  }
}

// The forge's logo beside "Open on …" (#5198).
const openLink = () => byTestId('advisory-open-on-forge');

async function openDetail() {
  await open(BODIES.severities, 'light', { width: 1280 });
  await userEvent.click(page.getByTestId('advisory-row').first());
  await expect.element(page.getByTestId('advisory-detail')).toBeVisible();
}

test('Open on the forge carries the forge mark', async () => {
  registerForgeCapabilities([
    { forge: 'alpha', capabilities: { brandMark: 'forgejo' } },
  ]);
  await openDetail();
  expect(
    openLink().querySelector('svg.forge-mark')?.getAttribute('data-mark'),
  ).toBe('forgejo');
});

test('Open on a forge with no mark is as it was', async () => {
  await openDetail();
  expect(openLink().querySelector('svg.forge-mark')).toBeNull();
});
