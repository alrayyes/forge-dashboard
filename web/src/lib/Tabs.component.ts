import { createRawSnippet } from 'svelte';
import { expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Tabs from './Tabs.svelte';

const TABS = [
  { id: 'forge', label: 'Forge actions' },
  { id: 'api', label: 'API requests' },
];

const panel = createRawSnippet<[string]>((id) => ({
  render: () => `<p>panel for ${id()}</p>`,
}));

function mount(selected = 'forge') {
  const seen: string[] = [];
  render(Tabs, {
    label: 'Show',
    tabs: TABS,
    selected,
    onselect: (id: string) => seen.push(id),
    panel,
  });
  return { seen };
}

test('the selected tab says so without colour and the others are skipped by Tab', async () => {
  mount('api');
  const forge = page.getByRole('tab', { name: 'Forge actions' });
  const api = page.getByRole('tab', { name: 'API requests' });
  await expect.element(api).toHaveAttribute('aria-selected', 'true');
  await expect.element(api).toHaveAttribute('tabindex', '0');
  await expect.element(forge).toHaveAttribute('aria-selected', 'false');
  await expect.element(forge).toHaveAttribute('tabindex', '-1');
});

test('the panel is the one the selected tab controls and Tab can reach it', async () => {
  mount('forge');
  const tab = page.getByRole('tab', { name: 'Forge actions' });
  const region = page.getByRole('tabpanel');
  await expect.element(region).toHaveTextContent('panel for forge');
  await expect
    .element(region)
    .toHaveAttribute('aria-labelledby', (await tab.element()).id);
  await expect.element(region).toHaveAttribute('tabindex', '0');
});

test('a click selects that tab', async () => {
  const { seen } = mount('forge');
  await page.getByRole('tab', { name: 'API requests' }).click();
  expect(seen).toEqual(['api']);
});

test('Left and Right move between tabs, wrap, and move focus with them', async () => {
  const { seen } = mount('forge');
  (await page.getByRole('tab', { name: 'Forge actions' }).element()).focus();
  await userEvent.keyboard('{ArrowRight}');
  await userEvent.keyboard('{ArrowRight}');
  await userEvent.keyboard('{ArrowLeft}');
  expect(seen).toEqual(['api', 'forge', 'api']);
  expect(document.activeElement?.textContent).toContain('API requests');
});

test('Home and End jump to the first and last tab', async () => {
  const { seen } = mount('forge');
  (await page.getByRole('tab', { name: 'Forge actions' }).element()).focus();
  await userEvent.keyboard('{End}');
  await userEvent.keyboard('{Home}');
  expect(seen).toEqual(['api', 'forge']);
});

test('the tabs name their list and the selected one is marked in text-independent ways', async () => {
  mount('forge');
  await expect
    .element(page.getByRole('tablist', { name: 'Show' }))
    .toBeVisible();
  const active = await page
    .getByRole('tab', { name: 'Forge actions' })
    .element();
  const idle = await page.getByRole('tab', { name: 'API requests' }).element();
  // Not colour alone: the selected tab is heavier and carries a bar.
  expect(getComputedStyle(active).fontWeight).not.toBe(
    getComputedStyle(idle).fontWeight,
  );
  expect(getComputedStyle(active).borderBottomWidth).toBe('3px');
});

test('the tabs stay on one line at 390px with no sideways page scroll', async () => {
  await page.viewport(390, 800);
  mount('forge');
  const root = document.documentElement;
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
  const tops = [...document.querySelectorAll('[role="tab"]')].map(
    (t) => (t as HTMLElement).offsetTop,
  );
  expect(new Set(tops).size).toBe(1);
});

test('the tab row has no vertical scrollbar (#7572)', async () => {
  mount('forge');
  const list = (await page.getByRole('tablist').element()) as HTMLElement;
  // overflow-x: auto turns a visible overflow-y into auto, and the tabs' -1px
  // margin then overflows the list by 1px: a scrollbar the list should not have.
  expect(getComputedStyle(list).overflowY).toBe('hidden');
  // No vertical scrollbar gutter takes width from the row.
  expect(list.offsetWidth - list.clientWidth).toBe(0);
});
