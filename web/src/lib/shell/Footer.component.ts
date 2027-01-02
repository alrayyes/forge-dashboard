import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { appVersion, setAppVersion } from '../data/app-version';
import Footer from './Footer.svelte';

// The footer's links read as links, and on a short page the footer sits at
// the bottom of the viewport (#6167).

// The footer's parent in the app is a display: contents div in <body>, so its
// place on the page is body's to decide.
let host: HTMLDivElement;

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

beforeEach(() => {
  clearState();
  vi.spyOn(window, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ version: '9.2.9' }), {
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  host = document.createElement('div');
  host.style.display = 'contents';
  document.body.append(host);
});

afterEach(() => {
  vi.restoreAllMocks();
  setAppVersion(undefined);
  host.remove();
  clearState();
});

const github = () =>
  page.getByRole('link', { name: 'GitHub (opens in a new tab)' });
const version = () => page.getByRole('link', { name: 'v9.2.9' });
const footer = () => host.querySelector('footer') as HTMLElement;

async function draw() {
  await render(Footer, { target: host });
  await expect.element(version()).toBeVisible();
}

// What body keeps under its last child.
const roomBelow = () =>
  Number.parseFloat(getComputedStyle(document.body).paddingBottom);

test('a dev build is labelled, with no link to a release', async () => {
  vi.spyOn(window, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ version: 'dev' }), {
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  await render(Footer, { target: host });

  const slot = host.querySelector('#footer-version') as HTMLElement;
  await expect.poll(() => slot.textContent?.trim()).toMatch(/^·\s+dev build$/);
  expect(slot.querySelector('a')).toBeNull();
});

// Copy reads the version from here, without a fetch of its own.
test('the footer hands the app version to Copy', async () => {
  setAppVersion(undefined);
  await draw();

  expect(appVersion()).toBe('9.2.9');
});

test('the version link is underlined', async () => {
  await draw();

  expect(getComputedStyle(version().element()).textDecorationLine).toBe(
    'underline',
  );
});

test('the external link has an icon and says it opens in a new tab', async () => {
  await draw();

  await expect.element(github()).toBeVisible();
  const icon = github().element().querySelector('svg.external-icon');
  expect(icon?.getAttribute('aria-hidden')).toBe('true');
});

test('the footer links the repository as GitHub, with the mark, and has no Source link', async () => {
  await draw();

  const link = github();
  await expect.element(link).toBeVisible();
  expect(link.element().getAttribute('href')).toBe(
    'https://github.com/alrayyes/forge-dashboard',
  );
  // The mark and the new-tab icon, both decoration.
  const icons = link.element().querySelectorAll('svg[aria-hidden="true"]');
  expect(icons).toHaveLength(2);
  expect(page.getByRole('link', { name: 'Source' }).elements()).toHaveLength(0);
});

// The footer's resting and failure state: no version text and no link,
// rather than an error or a stale value.
async function settledVersion() {
  await render(Footer, { target: host });
  await vi.waitFor(() => expect(window.fetch).toHaveBeenCalled());
  // Let the rejected or non-ok response run through the .then chain.
  await new Promise((resolve) => setTimeout(resolve, 50));
  const slot = host.querySelector('#footer-version') as HTMLElement;
  return slot;
}

test('the footer shows nothing version-related when /api/version fails', async () => {
  vi.mocked(window.fetch).mockResolvedValue(
    new Response(JSON.stringify({ version: '9.2.9' }), { status: 500 }),
  );
  const slot = await settledVersion();

  expect(slot.childElementCount).toBe(0);
  expect(slot.textContent?.trim()).toBe('');
  await expect
    .element(page.getByRole('link', { name: 'GitHub (opens in a new tab)' }))
    .toBeVisible();
});

test('the footer shows nothing version-related when /api/version cannot be reached', async () => {
  vi.mocked(window.fetch).mockRejectedValue(new TypeError('offline'));
  const slot = await settledVersion();

  expect(slot.textContent?.trim()).toBe('');
});

test('the footer shows nothing version-related while /api/version is unresolved', async () => {
  vi.mocked(window.fetch).mockReturnValue(new Promise<Response>(() => {}));
  const slot = await settledVersion();

  expect(slot.textContent?.trim()).toBe('');
});

for (const [width, height] of [
  [390, 844],
  [768, 1024],
  [1280, 800],
] as const) {
  test(`at ${width}px a short page keeps the footer at the bottom`, async () => {
    await page.viewport(width, height);
    await draw();

    const gap = window.innerHeight - footer().getBoundingClientRect().bottom;
    expect(Math.abs(gap - roomBelow())).toBeLessThanOrEqual(1);
    const root = document.documentElement;
    expect(root.scrollHeight).toBeLessThanOrEqual(root.clientHeight);
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
    expect((await axe.run(footer())).violations).toEqual([]);
  });
}

test('on a long page the footer comes after the content', async () => {
  await page.viewport(1280, 800);
  const content = document.createElement('div');
  content.style.height = '2000px';
  host.append(content);
  await draw();
  // render() appends after what is already in the target.
  const top = footer().getBoundingClientRect().top;

  expect(top).toBeGreaterThanOrEqual(content.getBoundingClientRect().bottom);
});

test('on a desktop the room under the footer is small', async () => {
  await page.viewport(1280, 800);
  await draw();

  expect(roomBelow()).toBeLessThanOrEqual(16);
});

// The error page draws no tab bar, so it keeps no room for one.
test('at 390px the footer of an error page sits at the bottom', async () => {
  await page.viewport(390, 844);
  const card = document.createElement('main');
  card.className = 'error-card';
  host.append(card);
  await draw();

  expect(roomBelow()).toBeLessThanOrEqual(16);
});

// Help is the footer's fourth page (#6852). It sits with Disclaimer and
// Privacy on every page, a phone included.
test('the footer links to Help beside Disclaimer and Privacy', async () => {
  await draw();

  const links = [...footer().querySelectorAll('a')].map((a) =>
    a.textContent?.trim(),
  );
  expect(links.slice(-3)).toEqual(['Help', 'Disclaimer', 'Privacy']);
  const help = page.getByRole('link', { name: 'Help', exact: true });
  await expect.element(help).toBeVisible();
  expect(help.element().getAttribute('href')).toBe('/help');
});

// A short word is still a 44px target on a phone, padding and all (#6852).
test('at 390px the Help link is at least 44px square', async () => {
  await page.viewport(390, 844);
  await draw();

  const box = page
    .getByRole('link', { name: 'Help', exact: true })
    .element()
    .getBoundingClientRect();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
});
