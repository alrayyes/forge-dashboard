import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Disclaimer from '../routes/(app)/disclaimer/+page.svelte';
import Licence from '../routes/(app)/licence/+page.svelte';
import Privacy from '../routes/(app)/privacy/+page.svelte';
import Footer from './Footer.svelte';
import { session } from './session-state.svelte';

// How Disclaimer, Privacy and Licence are drawn: reading sizes (#6166), no
// sideways scroll as text grows (#3398, #6957), the back link as a target
// (#6657) and axe at each width in both themes. Serving them is e2e's job.

const PAGES = [
  { name: 'disclaimer', Page: Disclaimer, title: 'Disclaimer' },
  { name: 'privacy', Page: Privacy, title: 'Privacy' },
  { name: 'licence', Page: Licence, title: 'Licence' },
];

// The browser's own setting, which a data-theme attribute can't stand in for.
const emulate = (scheme: string | null) =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: scheme ? [{ name: 'prefers-color-scheme', value: scheme }] : [],
  });

beforeEach(() => {
  session.signedIn = true;
  vi.spyOn(window, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ version: '9.2.9' }), {
      headers: { 'Content-Type': 'application/json' },
    }),
  );
});

afterEach(async () => {
  vi.restoreAllMocks();
  session.signedIn = null;
  sessionStorage.clear();
  document.documentElement.style.removeProperty('font-size');
  await emulate(null);
});

// Only the page itself: axe's page-wide rules belong to the assembled page,
// which e2e scans.
const violations = async (el: Element) => (await axe.run(el)).violations;

const overflow = () =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth;

const back = () => page.getByRole('link', { name: /^Back to/ });

const SCALE = [
  { width: 1280, h1: '28px', h2: '21px' },
  { width: 768, h1: '28px', h2: '21px' },
  { width: 390, h1: '24px', h2: '19px' },
];

for (const { name, Page, title } of PAGES) {
  for (const { width, h1, h2 } of SCALE) {
    for (const scheme of ['light', 'dark']) {
      test(`${name} reads at 16px, left-aligned, headings ${h1}/${h2}, dated, axe clean at ${width}px, ${scheme}`, async () => {
        await page.viewport(width, 900);
        await emulate(scheme);
        expect(matchMedia(`(prefers-color-scheme: ${scheme})`).matches).toBe(
          true,
        );
        const { container } = await render(Page);
        const find = (q: string) => container.querySelector(q) as HTMLElement;

        expect(find('.legal-header h1').textContent).toBe(title);
        expect(find('.legal-header .updated').textContent).toMatch(
          /Last updated\s+\d{4}-\d{2}-\d{2}/,
        );
        const body = find('.legal-body');
        const cs = getComputedStyle(body);
        expect(cs.fontSize).toBe('16px');
        expect(
          Number.parseFloat(cs.lineHeight) / Number.parseFloat(cs.fontSize),
        ).toBeCloseTo(1.6, 2);
        expect(cs.textAlign).toBe('left');
        expect(getComputedStyle(find('h1')).fontSize).toBe(h1);
        expect(getComputedStyle(find('h2')).fontSize).toBe(h2);
        // The cap, measured: a probe 68ch wide in the card's own font, once
        // that font has arrived. The first test to draw it would otherwise
        // measure the fallback.
        await document.fonts.load(cs.font);
        await document.fonts.ready;
        const probe = document.createElement('div');
        probe.style.width = '68ch';
        body.appendChild(probe);
        const measure = probe.getBoundingClientRect().width;
        probe.remove();
        const text =
          body.getBoundingClientRect().width -
          Number.parseFloat(cs.paddingLeft) -
          Number.parseFloat(cs.paddingRight);
        // Wide screens hit the cap exactly; a phone is narrower than it.
        if (width >= 768) expect(text).toBeCloseTo(measure, 0);
        else expect(text).toBeLessThanOrEqual(measure);

        expect(overflow()).toBeLessThanOrEqual(0);
        expect(await violations(container)).toEqual([]);
      });
    }
  }

  // A long link or code word used to overflow once the body grew. The h1 sits
  // outside the card, so at 400% it needs the wrap too.
  for (const zoom of [200, 300, 400]) {
    test(`${name} and the footer have no sideways scroll at 320px with ${zoom}% text`, async () => {
      await page.viewport(320, 640);
      await render(Page);
      await render(Footer);
      await expect
        .element(page.getByRole('link', { name: 'v9.2.9' }))
        .toBeInTheDocument();
      document.documentElement.style.fontSize = `${zoom}%`;
      await document.fonts.ready;

      expect(overflow()).toBeLessThanOrEqual(0);
    });
  }
}

for (const scheme of ['light', 'dark']) {
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
    [1280, 800],
  ]) {
    for (const signedIn of [true, false]) {
      test(`the back link is a 44px target, reached by Tab and axe clean at ${width}px, ${scheme}, ${signedIn ? 'signed in' : 'signed out'}`, async () => {
        await page.viewport(width, height);
        await emulate(scheme);
        session.signedIn = signedIn;
        const { container } = await render(Disclaimer);

        await expect.element(back()).toBeVisible();
        const link = back().element();
        expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        for (let i = 0; i < 12 && document.activeElement !== link; i++)
          await userEvent.tab();
        await expect.element(back()).toHaveFocus();
        expect(await violations(container)).toEqual([]);
      });
    }
  }
}

test('the disclaimer opens the licence on the board, not on a code host', async () => {
  const { container } = await render(Disclaimer);

  expect(
    container.querySelectorAll('.legal-body a[href*="github.com"]'),
  ).toHaveLength(0);
  await expect
    .element(page.getByRole('link', { name: 'AGPL-3.0' }))
    .toHaveAttribute('href', '/licence.html');
});

test('the privacy page links to the webhooks Help page', async () => {
  const { container } = await render(Privacy);

  expect(
    container.querySelector(
      'a[href="/help/how-the-dashboard-looks-after-its-webhooks"]',
    ),
  ).not.toBeNull();
});

test('the licence page shows the licence text', async () => {
  const { container } = await render(Licence);

  expect(container.querySelector('.legal-body pre')?.textContent).toContain(
    'GNU AFFERO GENERAL PUBLIC LICENSE',
  );
});
