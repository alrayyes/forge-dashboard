import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import type { SecretAlert } from '#lib/data/secret-alerts.js';
import { KindFilter } from './features/filters/index.js';
import {
  type ForgeNotification,
  NeedsYou,
} from './features/needs-you/index.js';

// The Needs you list with the type filter the page gives it. It lives here,
// outside both features, because it needs both.

const mounted: ReturnType<typeof mount>[] = [];
const hourAgo = () => new Date(Date.now() - 3600_000).toISOString();

const alert = (number: number): SecretAlert => ({
  forge: 'github',
  fullName: `acme/repo-${number}`,
  hideId: `secret-${number}`,
  number,
  secretType: 'Example API Token',
  validity: 'active',
  createdAt: hourAgo(),
  url: `https://forge.example/acme/repo-${number}/alerts/1`,
});

const mention = (
  number: number,
  over: Partial<ForgeNotification> = {},
): ForgeNotification => ({
  forge: 'forgejo',
  fullName: 'demo-lab/portal',
  number,
  title: `Title ${number}`,
  url: `https://forge.example/demo-lab/portal/issues/${number}`,
  kind: 'mention',
  kinds: ['mention'],
  isPullRequest: false,
  at: hourAgo(),
  hideId: `event-${number}`,
  hidden: false,
  ...over,
});

function draw(
  alerts: SecretAlert[],
  notifications: ForgeNotification[] = [],
  failedDeploy = false,
) {
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, {
      target: el,
      props: {
        typeBar: KindFilter,
        alerts,
        notifications,
        deployments: failedDeploy
          ? [
              {
                forge: 'github',
                fullName: 'octo-demo/gadgets',
                environment: 'production',
                version: 'v1.12.1',
                stillOn: 'v1.12.0',
                at: hourAgo(),
                url: 'https://forge.example/octo-demo/gadgets/actions/runs/9',
              },
            ]
          : [],
        ago: () => '2h ago',
      },
    }),
  );
  flushSync();
  return el;
}

const flat = (node: Element | null) =>
  node?.textContent?.replace(/\s+/g, ' ').trim();
const titles = (el: Element) =>
  [...el.querySelectorAll('li strong')].map((n) => n.textContent);
const types = () =>
  [...document.querySelectorAll('[role="radiogroup"] [role="radio"]')].map(
    (pill) => flat(pill)?.replace(/ \d+.*$/, ''),
  );
const radio = (name: RegExp) => page.getByRole('radio', { name });

// Narrower, and the pills sit behind the phone's Filters button.
beforeEach(() => page.viewport(1280, 800));

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('filters by type, counting a failed deployment as a branch', async () => {
  const el = draw(
    [alert(1), alert(2)],
    [mention(7), mention(8, { isPullRequest: true, kind: 'reviewRequest' })],
    true,
  );
  expect(types()).toEqual([
    'All',
    'Pull requests',
    'Issues',
    'Branches',
    'Repositories',
  ]);

  await radio(/^Branches/).click();
  expect(titles(el)).toHaveLength(1);
  expect(flat(el.querySelector('h1'))).toBe('Needs you 1 of 5');

  await radio(/^Repositories/).click();
  expect(titles(el)).toHaveLength(2);

  await radio(/^All/).click();
  expect(titles(el)).toHaveLength(5);
  expect(flat(el.querySelector('h1'))).toBe('Needs you 5');
});

test('offers only the types with a line, and no filter for one type', () => {
  draw([alert(1)], [mention(7)]);
  expect(types()).toEqual(['All', 'Issues', 'Repositories']);

  document.body.replaceChildren();
  const one = draw([alert(1), alert(2)]);
  expect(one.querySelector('[role="search"]')).toBeNull();
});

test('a picked type whose last line is hidden goes back to all', async () => {
  const el = draw([alert(1), alert(2)], [mention(7)]);
  await radio(/^Issues/).click();

  await page
    .getByRole('button', {
      name: 'More actions for notification about demo-lab/portal#7',
      exact: true,
    })
    .click();
  await page.getByRole('menuitem', { name: 'Hide this', exact: true }).click();

  await expect.poll(() => titles(el)).toHaveLength(2);
});

test('counts a turned-off schedule as a branch', async () => {
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, {
      target: el,
      props: {
        typeBar: KindFilter,
        alerts: [alert(1)],
        inactive: [
          {
            forge: 'github',
            fullName: 'octo-demo/web',
            workflow: 'links.yml',
            name: 'Check for broken links',
            url: null,
            hideId: 'inactive-1',
          },
        ],
        ago: () => '2h ago',
      },
    }),
  );
  flushSync();

  await radio(/^Branches/).click();

  expect(titles(el)).toEqual([
    'Scheduled run of “Check for broken links” turned off by github for octo-demo/web.',
  ]);
});

test('counts a missed scheduled run as a branch', async () => {
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, {
      target: el,
      props: {
        typeBar: KindFilter,
        alerts: [alert(1)],
        missed: [
          {
            forge: 'forgejo',
            fullName: 'octo-demo/web',
            branch: 'main',
            workflow: 'backups.yml',
            name: 'Check the backups',
            state: 'unknown',
            firstDueAt: hourAgo(),
            dueCount: 1,
            url: null,
            lastRunAt: null,
            lastRunUrl: null,
            runByHand: { available: false },
            lastRunByHand: null,
            hideId: 'missed-1',
          },
        ],
        ago: () => '2h ago',
      },
    }),
  );
  flushSync();

  await radio(/^Branches/).click();

  expect(titles(el)).toEqual([
    'Scheduled run of “Check the backups” missed for octo-demo/web.',
  ]);
});
