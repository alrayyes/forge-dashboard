import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { SHIPPED_OPEN, shippedModel } from '../shipped-in.js';
import ShippedPill from './ShippedPill.svelte';

// A plain click on the "Shipped in" pill opens the release dialog; a modified
// click keeps the link to the forge (#8426).

const opened = vi.hoisted(() => vi.fn());
vi.mock('#lib/release-dialog.js', () => ({ openRelease: opened }));

afterEach(() => {
  document.body.replaceChildren();
  opened.mockReset();
});

const release = (tag: string) => ({
  tag,
  name: '',
  url: `https://example.com/demo-lab/portal/releases/tag/${tag}`,
  publishedAt: '2026-12-01T00:00:00Z',
  prerelease: false,
});
const where = { forge: 'github', repo: 'demo-lab/portal' };
const model = shippedModel([release('v1.4.0'), release('v1.3.2')], where);

const pillOf = async (props: Record<string, unknown> = {}) => {
  const screen = await render(ShippedPill, { model, ...props });
  return screen.container.querySelector('a.shipped-pill') as HTMLAnchorElement;
};

test('a plain click opens the release dialog and does not follow the link', async () => {
  const pill = await pillOf();
  let followed = false;
  document.addEventListener('click', (e) => (followed = !e.defaultPrevented), {
    once: true,
  });
  pill.click();
  expect(followed).toBe(false);
  expect(opened).toHaveBeenCalledTimes(1);
  expect(opened.mock.calls[0]?.[0]).toMatchObject({
    ...where,
    tag: 'v1.4.0',
    url: 'https://example.com/demo-lab/portal/releases/tag/v1.4.0',
    openerId: pill.id,
  });
  expect(pill.id).not.toBe('');
});

test.each([
  ['ctrl', { ctrlKey: true }],
  ['cmd', { metaKey: true }],
  ['shift', { shiftKey: true }],
  ['alt', { altKey: true }],
  ['middle', { button: 1 }],
])('a %s click is left to the browser', async (_name, init) => {
  const pill = await pillOf();
  let prevented = true;
  pill.addEventListener('click', (e) => (prevented = e.defaultPrevented), {
    once: true,
  });
  pill.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, ...init }),
  );
  expect(prevented).toBe(false);
  expect(opened).not.toHaveBeenCalled();
});

test('it stays an anchor to the release, a popup opener with a title that says what a click does', async () => {
  const pill = await pillOf();
  expect(pill.tagName).toBe('A');
  expect(pill.getAttribute('href')).toBe(model?.first.href);
  expect(pill.getAttribute('target')).toBe('_blank');
  expect(pill.getAttribute('aria-haspopup')).toBe('dialog');
  expect(pill.title).toContain('Opens the release notes here');
  expect(pill.title).toContain('Ctrl or Cmd click');
});

test('Enter on the focused pill opens the dialog', async () => {
  const pill = await pillOf();
  pill.focus();
  await userEvent.keyboard('{Enter}');
  expect(opened).toHaveBeenCalledTimes(1);
});

test('each release in a dialog opens its own', async () => {
  const screen = await render(ShippedPill, {
    model,
    all: true,
    idBase: 'shipped-demo',
  });
  const pills = [...screen.container.querySelectorAll('a.shipped-pill')];
  expect(pills.map((p) => p.id)).toEqual(['shipped-demo-0', 'shipped-demo-1']);
  (pills[1] as HTMLElement).click();
  expect(opened.mock.calls[0]?.[0]).toMatchObject({ tag: 'v1.3.2' });
});

test('a pill with no repository to read from stays a plain link', async () => {
  const pill = await pillOf({ model: shippedModel([release('v1.4.0')]) });
  expect(pill.hasAttribute('aria-haspopup')).toBe(false);
  pill.click();
  expect(opened).not.toHaveBeenCalled();
});

test('inside a dialog, the dialog gets to close itself first and gives focus back to its own trigger', async () => {
  const pill = await pillOf();
  const host = pill.parentElement as HTMLElement;
  host.addEventListener(SHIPPED_OPEN, (event) => {
    const request = (event as CustomEvent).detail;
    request.leave = (then: (back: string) => void) => then('row-trigger');
  });
  pill.click();
  expect(opened.mock.calls[0]?.[0]).toMatchObject({ openerId: 'row-trigger' });
});

test('has no axe violations', async () => {
  const pill = await pillOf();
  const { violations } = await axe.run(pill.parentElement as HTMLElement);
  expect(violations).toEqual([]);
});
