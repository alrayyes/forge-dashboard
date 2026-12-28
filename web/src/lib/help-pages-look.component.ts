import axe from 'axe-core';
import type { ComponentProps } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Index from '../routes/(app)/help/+page.svelte';
import { load } from '../routes/(app)/help/[slug]/+page.js';
import Doc from '../routes/(app)/help/[slug]/+page.svelte';
import Footer from './Footer.svelte';
import { OLD_ADDRESSES, USER_DOCS } from './help/docs-list';

// How Help's pages are drawn (#6852, #6855): the index's way out to the full
// docs, reading sizes, reflow, new-tab marks, the "On this page" layout,
// search states, pictures in both themes and axe at each width. Each page is
// drawn from the real docs, through the route's own load. Routing, anchors on
// arrival and the server stay in tests/help.spec.ts. Moved from there (#5931).

// The first two pages of the Merge group, read from the list the Help index
// is built from, so retiring or renaming a page never edits this file.
const [mergeFirst, mergeSecond] = USER_DOCS.filter((d) => d.group === 'merge');
// A retired page keeps an address that points at its replacements, and that
// page needs the same checks as a written one.
const [oldAddress] = Object.keys(OLD_ADDRESSES);

// The browser's own setting, which a data-theme attribute can't stand in for.
const emulate = (scheme: string | null) =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: scheme ? [{ name: 'prefers-color-scheme', value: scheme }] : [],
  });

const added: Element[] = [];

beforeEach(async () => {
  // The footer asks for the running version.
  vi.spyOn(window, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ version: '9.2.9' }), {
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  await page.viewport(1280, 720);
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const element of added.splice(0)) element.remove();
  document.documentElement.style.removeProperty('font-size');
  document.documentElement.removeAttribute('data-theme');
  await emulate(null);
});

// The page where the app's layout puts it: in <main>, above the footer.
async function inLayout<S extends { container: HTMLElement }>(screen: S) {
  const main = document.createElement('main');
  document.body.append(main);
  main.append(screen.container);
  added.push(main);
  await render(Footer);
  await document.fonts.ready;
  return screen;
}

const drawIndex = async () => inLayout(await render(Index));

async function drawDoc(slug: string) {
  const params = { slug };
  const data = (await load({ params } as Parameters<
    typeof load
  >[0])) as ComponentProps<typeof Doc>['data'];
  return inLayout(await render(Doc, { params, data }));
}

// The index, for '', or the doc at that address.
const draw = (slug: string) => (slug ? drawDoc(slug) : drawIndex());

const el = <T extends Element = HTMLElement>(selector: string) => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};

const violations = async () =>
  (
    await axe.run(document.body, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      },
    })
  ).violations;

const pageScrollsSideways = () =>
  document.documentElement.scrollWidth > document.documentElement.clientWidth;

test('ends the index with a link to the full docs, in a new tab', async () => {
  await drawIndex();
  const link = page.getByRole('link', { name: /full documentation/ });

  await expect
    .element(link)
    .toHaveAttribute(
      'href',
      expect.stringMatching(
        /^https:\/\/github\.com\/[^/]+\/forge-dashboard\/tree\/main\/docs$/,
      ),
    );
  await expect.element(link).toHaveAttribute('target', '_blank');
  expect(link.element().querySelector('.sr-only')?.textContent?.trim()).toBe(
    '(opens in a new tab)',
  );
  expect(link.element().closest('.legal-body')).not.toBeNull();
  // It is the last thing in the text, below every page link.
  expect(document.querySelectorAll('.legal-body > :last-child a')).toHaveLength(
    1,
  );
  expect(await violations()).toEqual([]);
});

// Computed values, so only a browser can prove the cascade lands them.
for (const { width, h1, h2, h3 } of [
  { width: 1280, h1: '28px', h2: '21px', h3: '17.5px' },
  { width: 390, h1: '24px', h2: '19px', h3: '17px' },
]) {
  test(`reads at the text-page sizes at ${width}px`, async () => {
    await page.viewport(width, 900);
    const style = (selector: string, ...props: string[]) => {
      const computed = getComputedStyle(el(selector));
      return props.map((name) => computed.getPropertyValue(name));
    };
    const first = await drawDoc('connect-an-ai-client');

    expect(style('.legal-header h1', 'font-size')).toEqual([h1]);
    expect(style('.legal-body h2', 'font-size')).toEqual([h2]);
    expect(style('.legal-body h3', 'font-size')).toEqual([h3]);
    expect(
      style('.legal-body', 'font-size', 'line-height', 'text-align'),
    ).toEqual(['16px', '25.6px', 'left']);
    expect(style('.legal-body pre code', 'font-size', 'line-height')).toEqual([
      '14px',
      '21.7px',
    ]);
    // The tool table is on a page of its own.
    await first.unmount();
    await drawDoc('what-an-ai-client-can-do');
    expect(style('.legal-body table', 'font-size')).toEqual(['15px']);
    expect(style('.legal-body td', 'padding')).toEqual(['9px 14px']);
  });
}

for (const width of [1280, 768, 390]) {
  for (const scheme of ['light', 'dark']) {
    test(`is axe clean with no sideways page scroll at ${width}px, ${scheme}`, async () => {
      await emulate(scheme);
      expect(matchMedia(`(prefers-color-scheme: ${scheme})`).matches).toBe(
        true,
      );
      await page.viewport(width, 844);
      for (const slug of [
        '',
        'connect-github',
        'why-a-repo-has-no-webhook',
        mergeSecond.slug,
        mergeFirst.slug,
        oldAddress,
      ]) {
        const screen = await draw(slug);
        await expect.element(el('.legal-header h1')).toBeVisible();
        expect(await violations(), slug).toEqual([]);
        expect(pageScrollsSideways(), slug).toBe(false);
        await screen.unmount();
        for (const element of added.splice(0)) element.remove();
        document.body.replaceChildren();
      }
    });
  }
}

for (const width of [1280, 768, 390]) {
  test(`keeps a new-tab mark on the line of its link's last word at ${width}px`, async () => {
    await page.viewport(width, 844);
    for (const slug of [
      'connect-an-ai-client',
      'create-a-github-app-by-hand',
    ]) {
      const screen = await drawDoc(slug);
      const links = [
        ...document.querySelectorAll('.legal-body a:has(svg.external-icon)'),
      ];
      expect(links.length, slug).toBeGreaterThan(0);
      const strays = links.flatMap((a) => {
        const last = [...a.childNodes].filter((n) => n.nodeType === 3).at(-1);
        if (!last) return [];
        const text = document.createRange();
        text.selectNodeContents(last);
        const end = [...text.getClientRects()].at(-1);
        const icon = a.querySelector('svg')?.getBoundingClientRect();
        if (!end || !icon) return [];
        return icon.top < end.top - 2 || icon.bottom > end.bottom + 2
          ? [a.textContent]
          : [];
      });
      expect(strays, slug).toEqual([]);
      expect(links[0].querySelector('.sr-only')?.textContent).toBe(
        ' (opens in a new tab)',
      );
      await screen.unmount();
    }
  });
}

test('keeps "On this page" beside the text when wide, and in a bar under the title on a phone', async () => {
  await page.viewport(1280, 900);
  await drawDoc('connect-an-ai-client');
  const text = el('.legal-body').getBoundingClientRect();
  const side = page
    .getByRole('navigation', { name: 'On this page' })
    .element()
    .getBoundingClientRect();
  expect(side.x).toBeGreaterThan(text.x + text.width);

  await page.viewport(390, 844);
  await expect
    .element(page.getByRole('navigation', { name: 'On this page' }))
    .not.toBeInTheDocument();
  const bar = el('.text-outline summary');
  expect(bar.textContent).toContain('On this page');
  expect(bar.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    el('.legal-body').getBoundingClientRect().top,
  );
});

// WCAG 1.4.10 and 1.4.4: the widest tables scroll in their own box.
for (const { name, width, zoom } of [
  { name: 'at 320px', width: 320, zoom: '100%' },
  { name: 'with text at 200%', width: 1280, zoom: '200%' },
]) {
  test(`reflows ${name}`, async () => {
    await page.viewport(width, 800);
    await drawDoc('what-works-differently-on-each-forge');
    document.documentElement.style.fontSize = zoom;

    expect(pageScrollsSideways()).toBe(false);
    const box = page.getByRole('region', { name: 'Table 1' }).element();
    expect(box.scrollWidth).toBeGreaterThan(box.clientWidth);
    expect(await violations()).toEqual([]);
  });
}

const searchBox = () => page.getByRole('textbox', { name: 'Search help' });

test('says nothing matched, and Browse all pages brings the index back', async () => {
  await drawIndex();
  await searchBox().fill('zebra');

  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent('Nothing matched “zebra”.');
  await page.getByRole('link', { name: 'Browse all pages' }).click();
  await expect.element(searchBox()).toHaveValue('');
  await expect
    .element(page.getByRole('link', { name: 'Sign in with a passkey' }))
    .toBeVisible();
});

for (const width of [1280, 768, 390]) {
  for (const scheme of ['light', 'dark']) {
    test(`search is axe clean in each state, full width on a phone, at ${width}px, ${scheme}`, async () => {
      await emulate(scheme);
      await page.viewport(width, 844);
      await drawIndex();
      for (const query of ['', 'rebase', 'zebra']) {
        await searchBox().fill(query);
        // The records load after the page does.
        if (query)
          await expect
            .element(page.getByRole('status'))
            .toMatchTextContent(/match/);
        expect(await violations(), query).toEqual([]);
        expect(pageScrollsSideways(), query).toBe(false);
      }
      if (width === 390) {
        const field = searchBox().element().getBoundingClientRect();
        const card = el('.legal-body').getBoundingClientRect();
        expect(field.width).toBeGreaterThan(card.width - 50);
      }
    });
  }
}

const alt = 'A behind row with its Update branch button';
const picture = () => page.getByRole('img', { name: alt });
const LIGHT = '/help/pictures/behind-main.webp';
const DARK = '/help/pictures/behind-main-dark.webp';

test('a picture follows the system theme', async () => {
  await emulate('dark');
  await drawDoc(mergeFirst.slug);

  await expect.poll(() => picture().elements()).toHaveLength(1);
  await expect.element(picture()).toHaveAttribute('src', DARK);
});

test('a picture follows the in-app theme over the system one', async () => {
  await emulate('dark');
  await drawDoc(mergeFirst.slug);

  document.documentElement.setAttribute('data-theme', 'light');
  await expect.element(picture()).toHaveAttribute('src', LIGHT);
  document.documentElement.setAttribute('data-theme', 'dark');
  await emulate('light');
  await expect.element(picture()).toHaveAttribute('src', DARK);
});
