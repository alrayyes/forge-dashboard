import axe from 'axe-core';
import { type ComponentProps, flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import '../../../.storybook/app-styles.ts';
import { AXE_TAGS } from '../dialogs/dialog-axe';
import AccountMenu from './AccountMenu.svelte';

// The header's account button and the panel it discloses (#8450): a
// disclosure, not a menu. Escape, focus leaving and a press outside are the
// browser's own events, so this needs one.

type Props = ComponentProps<typeof AccountMenu>;

const parts: ReturnType<typeof mount>[] = [];
const root = document.createElement('div');

function show(props: Partial<Props> = {}) {
  const base: Props = {
    identity: { name: 'Demo Owner', login: 'demo-owner', kind: 'passkey' },
    onsignout: () => {},
  };
  const outside = document.createElement('button');
  outside.textContent = 'Outside';
  root.style.cssText = 'display: flex; justify-content: flex-end; gap: 16px';
  document.body.append(root, outside);
  parts.push(
    mount(AccountMenu, { target: root, props: { ...base, ...props } }),
  );
  flushSync();
}

// A desktop width: at 760px and below the header has no account button.
beforeEach(() => page.viewport(1280, 800));

afterEach(() => {
  for (const p of parts.splice(0)) void unmount(p);
  root.replaceChildren();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

const button = () =>
  root.querySelector('button[aria-expanded]') as HTMLButtonElement;
const panel = () =>
  document.querySelector('.account-panel') as HTMLElement | null;
const outside = () =>
  [...document.querySelectorAll('button')].find(
    (b) => b.textContent === 'Outside',
  ) as HTMLButtonElement;
const text = (el: Element | null) =>
  el?.textContent?.replace(/\s+/g, ' ').trim();

async function openPanel() {
  await userEvent.click(button());
}

test('the button is named for the person and shows their initial', () => {
  show();
  expect(button().getAttribute('aria-label')).toBe('Account: Demo Owner');
  expect(text(button())).toBe('D');
  expect(button().getAttribute('aria-expanded')).toBe('false');
  expect(panel()).toBeNull();
});

// Dummy picture; each test its own address, since a failed one is skipped for
// a while.
const pictured = (name: string) => ({
  name: 'Demo Owner',
  login: 'demo-owner',
  kind: 'forge' as const,
  picture: {
    forge: 'github' as const,
    url: `https://avatars.example.test/${name}.png`,
  },
});
const images = (el: Element | null) => [...(el?.querySelectorAll('img') ?? [])];

test('the button and the panel show the forge picture through the image proxy', () => {
  show({ identity: pictured('shown') });
  button().click();
  flushSync();
  const shown = [...images(button()), ...images(panel())];
  const src =
    '/api/v1/images?forge=github&url=https%3A%2F%2Favatars.example.test%2Fshown.png&kind=avatar';
  expect(shown.map((img) => img.getAttribute('src'))).toEqual([src, src]);
  expect(shown.map((img) => img.alt)).toEqual(['', '']);
  expect(text(button())).toBe('');
});

test('a picture that fails to load leaves the initial', async () => {
  show({ identity: pictured('broken') });
  images(button())[0]?.dispatchEvent(new Event('error'));
  flushSync();
  expect(images(button())).toEqual([]);
  expect(text(button())).toBe('D');
});

test('it opens a panel with who is signed in, the account rows and Sign out', async () => {
  show();
  await openPanel();
  expect(button().getAttribute('aria-expanded')).toBe('true');
  expect(button().getAttribute('aria-controls')).toBe(panel()?.id);
  expect(document.querySelector('[role="menu"]')).toBeNull();
  const shown = text(panel());
  expect(shown).toContain('Demo Owner');
  expect(shown).toContain('demo-owner');
  expect(shown).toContain('Signed in with a passkey');
  const link = panel()?.querySelector('a') as HTMLAnchorElement;
  expect(text(link)).toBe('Account');
  expect(link.getAttribute('href')).toBe('/account.html');
  expect(text(panel()?.querySelector('button') ?? null)).toBe('Sign out');
});

// Settings, the audit log and Help left the header bar for these rows (#8491).
const rows = () => [
  ...(panel()?.querySelectorAll<HTMLElement>('.account-row') ?? []),
];

test('the rows are Account, Needs you, Settings, Audit log, Help and Sign out, each with an icon', async () => {
  show();
  await openPanel();
  expect(rows().map((row) => text(row))).toEqual([
    'Account',
    'Needs you',
    'Settings',
    'Audit log',
    'Help',
    'Sign out',
  ]);
  expect(rows().map((row) => row.getAttribute('href'))).toEqual([
    '/account.html',
    '/needs-you.html',
    '/settings.html',
    '/audit-log.html',
    '/help',
    null,
  ]);
  for (const row of rows()) {
    expect(row.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  }
});

const ring = () => {
  const style = getComputedStyle(button());
  return [style.borderTopWidth, style.borderTopColor];
};

for (const [current, name] of [
  ['account', 'Account'],
  ['needs-you', 'Needs you'],
  ['settings', 'Settings'],
  ['audit-log', 'Audit log'],
  ['help', 'Help'],
] as const) {
  test(`on the ${name} page its row is current and the button is ringed`, async () => {
    show();
    const plain = ring();
    for (const p of parts.splice(0)) void unmount(p);
    root.replaceChildren();
    document.body.replaceChildren();

    show({ current });
    expect(ring()).not.toEqual(plain);
    expect(ring()[0]).toBe('2px');
    await openPanel();
    expect(
      rows()
        .filter((row) => row.getAttribute('aria-current') === 'page')
        .map((row) => text(row)),
    ).toEqual([name]);
  });
}

test('on any other page no row is current and the button has no ring', async () => {
  show({ current: null });
  expect(ring()[0]).toBe('1px');
  await openPanel();
  expect(panel()?.querySelector('[aria-current]')).toBeNull();
});

test('a forge session says so', async () => {
  show({
    identity: { name: 'Demo Owner', login: 'demo-owner', kind: 'forge' },
  });
  await openPanel();
  expect(text(panel())).toContain('Signed in with a forge account');
});

test('before the session has answered, it still offers every row', async () => {
  show({ identity: null });
  expect(button().getAttribute('aria-label')).toBe('Account');
  await openPanel();
  expect(text(panel())).toBe(
    'Account Needs you Settings Audit log Help Sign out',
  );
});

test('the button closes it again', async () => {
  show();
  await openPanel();
  await openPanel();
  expect(panel()).toBeNull();
});

test('Escape closes it and returns focus to the button', async () => {
  show();
  await openPanel();
  await userEvent.tab();
  expect(document.activeElement).toBe(panel()?.querySelector('a'));
  await userEvent.keyboard('{Escape}');
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(button());
});

test('tabbing through it and out closes it', async () => {
  show();
  await openPanel();
  // Six rows to tab through, then one more to leave.
  for (let row = 0; row < 6; row++) await userEvent.tab();
  expect(panel()).not.toBeNull();
  await userEvent.tab();
  await vi.waitFor(() => expect(panel()).toBeNull());
});

test('a press outside closes it, and one inside does not', async () => {
  show();
  await openPanel();
  await userEvent.click(panel()?.querySelector('.account-who') as HTMLElement);
  expect(panel()).not.toBeNull();
  await userEvent.click(outside());
  await vi.waitFor(() => expect(panel()).toBeNull());
});

test('following Account closes it', async () => {
  show();
  await openPanel();
  const link = panel()?.querySelector('a') as HTMLAnchorElement;
  link.addEventListener('click', (e) => e.preventDefault());
  await userEvent.click(link);
  expect(panel()).toBeNull();
});

test('Sign out signs out', async () => {
  const onsignout = vi.fn();
  show({ onsignout });
  await openPanel();
  await userEvent.click(panel()?.querySelector('button') as HTMLButtonElement);
  expect(onsignout).toHaveBeenCalledOnce();
});

for (const theme of ['light', 'dark']) {
  test(`the open panel has 44px rows and no axe violations, ${theme}`, async () => {
    document.documentElement.dataset.theme = theme;
    show({ current: 'settings' });
    await openPanel();
    for (const row of panel()?.querySelectorAll('.account-row') ?? []) {
      expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    }
    const results = await axe.run(document.body, {
      runOnly: AXE_TAGS,
      rules: { region: { enabled: false } },
    });
    expect(results.violations).toEqual([]);
  });
}
