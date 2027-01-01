import axe from 'axe-core';
import { createRawSnippet } from 'svelte';
import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../style.css';
import NavPills from './shell/NavPills.svelte';
import { viewTabName } from './shell/nav-labels.js';
import Tabs from './Tabs.svelte';

// A tab's failed, running and queued counts, drawn with the menu pills' own
// glyphs (#9375).

const panel = createRawSnippet(() => ({ render: () => '<p>panel</p>' }));

const TABS = [
  {
    id: 'branches',
    label: 'Branches',
    count: { total: 6, failed: 2, running: 3, queued: 1 },
  },
  {
    id: 'scheduled',
    label: 'Scheduled runs',
    count: { total: 2, failed: 0, missed: 1, turnedOff: 1 },
  },
  { id: 'deployments', label: 'Deployments', count: null },
];

// What the app's layout hands down.
const context = new Map([['tab-counts', { Pills: NavPills, viewTabName }]]);

const mount = () =>
  render(Tabs, {
    props: {
      label: 'Branches',
      tabs: TABS,
      selected: 'branches',
      onselect: () => {},
      panel,
    },
    context,
  });

const tab = (name: string) => page.getByRole('tab', { name, exact: true });

test('a tab draws each count with its glyph and no total', async () => {
  mount();
  const branches = await tab(
    'Branches 2 3 1, 2 failing, 3 running, 1 queued',
  ).element();

  expect(branches.querySelector('.nav-total')).toBeNull();
  for (const [kind, n] of [
    ['failed', '2'],
    ['running', '3'],
    ['queued', '1'],
  ]) {
    const count = branches.querySelector(`.nav-${kind}`);
    expect(count?.textContent?.trim()).toBe(n);
    expect(count?.querySelector('svg')).not.toBeNull();
  }
});

test('missed and turned off runs have the glyphs their rows show', async () => {
  mount();
  const scheduled = await tab(
    'Scheduled runs 1 1, 1 missed, 1 turned off',
  ).element();

  expect(scheduled.querySelector('.nav-missed svg')).not.toBeNull();
  expect(scheduled.querySelector('.nav-turnedOff svg')).not.toBeNull();
});

test('a tab with nothing to count is its name alone', async () => {
  mount();
  const deployments = await tab('Deployments').element();

  expect(deployments.querySelector('.nav-pills')).toBeNull();
  expect(deployments.hasAttribute('aria-label')).toBe(false);
});

test('the row of tabs fits 390px without scrolling and passes axe', async () => {
  await page.viewport(390, 800);
  mount();
  const list = await page.getByRole('tablist').element();

  expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
  const found = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  });
  expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  await page.viewport(1280, 720);
});
