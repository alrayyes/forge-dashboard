import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { Schema } from '#lib/data/api.js';
import type { SecretAlert } from '#lib/data/secret-alerts.js';
import type { VulnerabilityReport } from '#lib/data/vulnerability-reports.js';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../forges.js';
import type { MainBranch } from '../../main-branches.js';
import type { FailedDeployment } from '../../main-branches-deployed.js';
import {
  DEFAULT_SCHEDULE_FILTER,
  ScheduledRuns,
} from '../../scheduled-runs/index.js';
import { resetScheduledHandRuns } from '../../scheduled-runs/scheduled-hand-run.svelte.js';
import {
  noteScheduledRuns,
  resetScheduledReruns,
} from '../../scheduled-runs/scheduled-rerun.svelte.js';
import {
  type AccessChange,
  type ExpiringAccessToken,
  type ForgeNotification,
  type HideItem,
  NeedsYou,
  type NeedsYouList,
  type OfflineRunner,
  type PushMirror,
  type PushMirrorSyncResult,
} from './index.js';
import type {
  FailedScheduledRun,
  InactiveSchedule,
  MissedRun,
} from './main-branches-scheduled.js';
import { missedScheduledRuns } from './main-branches-scheduled.js';

type PullRequest = Schema<'PullRequest'>;

// The Needs you card: every line that needs the person.

const mounted: ReturnType<typeof mount>[] = [];

const alert = (
  number: number,
  over: Partial<SecretAlert> = {},
): SecretAlert => ({
  forge: 'github',
  fullName: `acme/repo-${number}`,
  hideId: `secret-${number}`,
  number,
  secretType: 'Example API Token',
  validity: 'active',
  createdAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
  url: `https://forge.example/acme/repo-${number}/alerts/1`,
  ...over,
});

const report = (
  id: string,
  over: Partial<VulnerabilityReport> = {},
): VulnerabilityReport => ({
  forge: 'github',
  fullName: 'acme/widgets',
  hideId: `report-${id}`,
  id,
  title: 'A title only the dialog may show',
  severity: 'high',
  createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  url: `https://forge.example/acme/widgets/advisories/${id}`,
  ...over,
});

const mirror = (over: Partial<PushMirror> = {}): PushMirror => ({
  forge: 'forgejo',
  fullName: 'demo-lab/infra',
  host: 'mirror.example.net',
  hideId: 'mirror-1',
  error: 'Authentication failed.',
  failingSince: new Date(Date.now() - 6 * 3600_000).toISOString(),
  mirrors: 1,
  ...over,
});

const runner = (
  name: string,
  over: Partial<OfflineRunner> = {},
): OfflineRunner => ({
  forge: 'github',
  fullName: 'acme/widgets',
  hideId: `runner-${name}`,
  name,
  offlineSince: new Date(Date.now() - 3 * 3600_000).toISOString(),
  url: 'https://forge.example/acme/widgets/settings/actions/runners',
  noRunnerOnline: true,
  ...over,
});

const access = (
  kind: AccessChange['kind'],
  over: Partial<AccessChange> = {},
): AccessChange => ({
  id: `${kind}-1`,
  hideId: `${over.id ?? `${kind}-1`}`,
  forge: 'github',
  fullName: 'demo-lab/portal',
  kind,
  at: new Date(Date.now() - 3600_000).toISOString(),
  url: `https://forge.example/demo-lab/portal/settings/${kind}`,
  ...over,
});

function draw(
  alerts: SecretAlert[],
  reports: VulnerabilityReport[] = [],
  changes: AccessChange[] = [],
  answer: {
    runners?: OfflineRunner[];
    deployments?: FailedDeployment[];
    scheduled?: FailedScheduledRun[];
    missed?: MissedRun[];
    inactive?: InactiveSchedule[];
    waitingRuns?: (runner: OfflineRunner) => number;
    mirrors?: PushMirror[];
    onSync?: (fullName: string) => Promise<PushMirrorSyncResult>;
    onhide?: (items: HideItem[], days?: number) => Promise<boolean>;
    onrestore?: (items: HideItem[]) => Promise<boolean>;
    notifications?: ForgeNotification[];
    asked?:
      | { forge: string; fullName: string; number: number }
      | { accessId: string };
    onasked?: () => void;
    accessTokens?: ExpiringAccessToken[];
    unread?: NeedsYouList[];
    onretry?: () => void;
    pulls?: PullRequest[];
    branches?: MainBranch[];
    onchecks?: (
      of: { pull: PullRequest } | { branch: MainBranch },
      opener?: HTMLElement,
    ) => void;
  } = {},
) {
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, {
      target: el,
      props: {
        alerts,
        reports,
        runners: [],
        deployments: [],
        scheduled: [],
        access: changes,
        ago: () => '2h ago',
        onhide: async () => true,
        onrestore: async () => true,
        ...answer,
      },
    }),
  );
  flushSync();
  return el;
}

const titles = (el: Element) =>
  [...el.querySelectorAll('li strong')].map((n) => n.textContent);

afterEach(async () => {
  vi.restoreAllMocks();
  resetScheduledHandRuns();
  resetForgeCapabilities();
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
  await page.viewport(1280, 800);
});

test('says so where nothing needs the person, under the heading', () => {
  const el = draw([]);

  expect(flat(el.querySelector('h1'))).toBe('Needs you 0');
  expect(flat(el.querySelector('.needs-you-none'))).toBe(
    'Nothing needs you right now. Problems in your repositories, and issues and pull requests where someone waits for you, show up here.',
  );
  expect(el.querySelector('[role="search"]')).toBeNull();
});

test('a line names the repository, the secret, what to do and its age', () => {
  const el = draw([alert(1)]);

  const line = el.querySelector('li')?.textContent?.replace(/\s+/g, ' ');
  expect(titles(el)).toEqual(['Leaked secret in acme/repo-1.']);
  expect(line).toContain(
    'Example API Token. It still works. Revoke it where it was issued, then close the alert.',
  );
  expect(line).toContain('2h ago');
  const show = el.querySelector('a');
  expect(show?.getAttribute('href')).toBe(
    'https://forge.example/acme/repo-1/alerts/1',
  );
  expect(show?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Show the leaked secret in acme/repo-1',
  );
});

for (const [validity, words] of [
  ['inactive', 'It no longer works.'],
  ['unknown', "We couldn't check if it still works."],
] as const)
  test(`says so when the secret is ${validity}`, () => {
    const el = draw([alert(1, { validity })]);

    expect(el.textContent).toContain(words);
  });

test('lists every line, on a phone too, with targets a finger can hit', async () => {
  await page.viewport(390, 800);
  const el = draw([1, 2, 3, 4, 5].map((n) => alert(n)));

  expect(titles(el)).toHaveLength(5);
  for (const target of el.querySelectorAll('a, button')) {
    expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});

test('a report line names the repository and severity, never the title', () => {
  const el = draw([], [report('GHSA-1')]);

  const line = el.querySelector('li')?.textContent?.replace(/\s+/g, ' ');
  expect(titles(el)).toEqual(['New vulnerability report for acme/widgets.']);
  expect(line).toContain('High, waiting for your answer.');
  expect(line).toContain('2h ago');
  expect(el.textContent).not.toContain('only the dialog');
  const show = el.querySelector('a');
  expect(show?.getAttribute('href')).toBe(
    'https://forge.example/acme/widgets/advisories/GHSA-1',
  );
  expect(show?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Show the vulnerability report in acme/widgets',
  );
});

test('a report without a severity says it was reported to you', () => {
  const el = draw([], [report('GHSA-1', { severity: undefined })]);

  const line = el.querySelector('li')?.textContent?.replace(/\s+/g, ' ');
  expect(line).toContain('Reported to you, waiting for your answer.');
  expect(line).not.toMatch(/critical|high|medium|low/i);
});

test('a leaked secret comes before a report, and both are counted', () => {
  const el = draw([alert(1)], [report('GHSA-1')]);

  expect(titles(el)).toEqual([
    'Leaked secret in acme/repo-1.',
    'New vulnerability report for acme/widgets.',
  ]);
  expect(el.querySelector('h1')?.textContent?.replace(/\s+/g, ' ')).toContain(
    'Needs you 2',
  );
});

test('an offline runner line names it, where, and how long it has been seen offline', () => {
  const el = draw([], [], [], { runners: [runner('demo-runner-1')] });

  const line = el.querySelector('li')?.textContent?.replace(/\s+/g, ' ');
  expect(titles(el)).toEqual(['Runner “demo-runner-1” is offline.']);
  expect(line).toContain('acme/widgets');
  expect(line).toContain('Seen offline for 3h.');
  const open = el.querySelector('a');
  expect(open?.getAttribute('href')).toBe(
    'https://forge.example/acme/widgets/settings/actions/runners',
  );
  expect(open?.getAttribute('target')).toBe('_blank');
  expect(open?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Open the runners of acme/widgets',
  );
});

test.each([
  [1, 'Runner “demo-runner-1” is offline. 1 run is waiting for it.'],
  [3, 'Runner “demo-runner-1” is offline. 3 runs are waiting for it.'],
])('an offline runner says how many runs wait for it (%i)', (n, said) => {
  const el = draw([], [], [], {
    runners: [runner('demo-runner-1')],
    waitingRuns: () => n,
  });

  const line = el.querySelector('li')?.textContent?.replace(/\s+/g, ' ');
  expect(line).toContain(said);
  expect(line).toContain('Seen offline for 3h.');
  expect(line).not.toContain('In acme/widgets');
});

test('an offline runner nothing waits for still names its repository', () => {
  const el = draw([], [], [], { runners: [runner('demo-runner-1')] });

  expect(el.querySelector('li')?.textContent).toContain('In acme/widgets.');
});

test('an offline runner comes after leaked secrets and reports, and is counted', () => {
  const el = draw([alert(1)], [report('GHSA-1')], [], {
    runners: [runner('r1')],
  });

  expect(titles(el)).toEqual([
    'Leaked secret in acme/repo-1.',
    'New vulnerability report for acme/widgets.',
    'Runner “r1” is offline.',
  ]);
  expect(el.querySelector('h1')?.textContent?.replace(/\s+/g, ' ')).toContain(
    'Needs you 3',
  );
});

test('a repository made public is named, with what that means', () => {
  const el = draw([], [], [access('public')]);

  const line = el.querySelector('li')?.textContent?.replace(/\s+/g, ' ');
  expect(titles(el)).toEqual(['demo-lab/portal is now public.']);
  expect(line).toContain('Anyone can read its code and history.');
  expect(line).toContain('2h ago');
});

test('a deploy key shows its title and whether it can write, nothing of the key', () => {
  const el = draw(
    [],
    [],
    [
      access('deployKey', { subject: 'build-server', canWrite: true }),
      access('deployKey', { id: 'k2', subject: 'ci', canWrite: false }),
    ],
  );

  const lines = [...el.querySelectorAll('li')].map((li) =>
    li.textContent?.replace(/\s+/g, ' '),
  );
  expect(titles(el)[0]).toBe(
    'New deploy key on demo-lab/portal: "build-server".',
  );
  expect(lines[0]).toContain('It can write to the repository.');
  expect(lines[1]).toContain('It can only read the repository.');
});

test('a collaborator is named with the repository', () => {
  const el = draw([], [], [access('collaborator', { subject: 'demo-friend' })]);

  const line = el.querySelector('li')?.textContent?.replace(/\s+/g, ' ');
  expect(titles(el)).toEqual(['demo-friend can now access demo-lab/portal.']);
  expect(line).toContain('Added as a collaborator.');
});

test('Open goes to the forge page, in a way a screen reader can tell apart', () => {
  const el = draw([], [], [access('deployKey', { subject: 'build-server' })]);

  const open = el.querySelector('a');
  expect(open?.getAttribute('href')).toBe(
    'https://forge.example/demo-lab/portal/settings/deployKey',
  );
  expect(open?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Open the deploy key page of demo-lab/portal',
  );
});

test('access lines come after secrets and reports, and are counted', () => {
  const el = draw([alert(1)], [report('GHSA-1')], [access('public')]);

  expect(titles(el).map((t) => t?.split(' ')[0])).toEqual([
    'Leaked',
    'New',
    'demo-lab/portal',
  ]);
  expect(el.querySelector('h1')?.textContent?.replace(/\s+/g, ' ')).toContain(
    'Needs you 3',
  );
});

test('offline runners alone draw the card', () => {
  const el = draw([], [], [], { runners: [runner('r1')] });

  expect(el.querySelector('section')).not.toBeNull();
});

test('access changes alone draw the card', () => {
  const el = draw([], [], [access('public')]);

  expect(el.querySelector('section')).not.toBeNull();
});

const flat = (node: Element | null | undefined) =>
  node?.textContent?.replace(/\s+/g, ' ').trim();
const heading = (el: Element) => flat(el.querySelector('h1'));
const said = (el: Element) => flat(el.querySelector('.needs-you-said-hidden'));
const openMenu = (name: string) =>
  page.getByRole('button', { name, exact: true }).click();
const pick = (name: string) =>
  page.getByRole('menuitem', { name, exact: true }).click();
const menuItems = () =>
  [...document.querySelectorAll('[role="menuitem"]')].map((i) => flat(i));

function recording() {
  const hid: [HideItem[], number | undefined][] = [];
  const restored: HideItem[][] = [];
  return {
    hid,
    restored,
    onhide: async (items: HideItem[], days?: number) => {
      hid.push([items, days]);
      return true;
    },
    onrestore: async (items: HideItem[]) => {
      restored.push(items);
      return true;
    },
  };
}

test('a line menu hides that line, for good or for seven days, and all of its kind', async () => {
  draw([alert(1), alert(2)], [report('GHSA-1')]);

  await openMenu('More actions for leaked secret in acme/repo-1');
  expect(menuItems()).toEqual([
    'Hide this',
    'Hide for 7 days',
    'Hide all 2 leaked secrets',
  ]);

  // The open menu covers the line below it.
  await userEvent.keyboard('{Escape}');
  await openMenu('More actions for vulnerability report for acme/widgets');
  expect(menuItems()).toEqual(['Hide this', 'Hide for 7 days']);
});

test('Hide this takes a leaked secret out, says so, and puts focus on Undo', async () => {
  const asked = recording();
  const el = draw([alert(1), alert(2)], [], [], asked);

  await openMenu('More actions for leaked secret in acme/repo-1');
  await pick('Hide this');

  expect(asked.hid).toEqual([
    [
      [
        {
          kind: 'secretAlert',
          forge: 'github',
          fullName: 'acme/repo-1',
          id: 'secret-1',
        },
      ],
      undefined,
    ],
  ]);
  expect(titles(el)).toEqual(['Leaked secret in acme/repo-2.']);
  expect(heading(el)).toContain('Needs you 1');
  await expect.poll(() => said(el)).toBe('Hid leaked secret in acme/repo-1.');
  expect(el.querySelector('.needs-you-said-hidden')?.getAttribute('role')).toBe(
    'status',
  );
  await expect.poll(() => flat(document.activeElement)).toMatch(/^Undo/);
});

test('Hide for 7 days sends the days and says them', async () => {
  const asked = recording();
  const el = draw([], [], [], { ...asked, runners: [runner('r1')] });

  await openMenu('More actions for offline runner “r1”');
  await pick('Hide for 7 days');

  expect(asked.hid[0]?.[1]).toBe(7);
  await expect.poll(() => said(el)).toBe('Hid offline runner “r1” for 7 days.');
});

test('Hide all of a kind takes only that kind', async () => {
  const asked = recording();
  const el = draw([alert(1), alert(2)], [report('GHSA-1')], [], asked);

  await openMenu('More actions for leaked secret in acme/repo-1');
  await pick('Hide all 2 leaked secrets');

  expect(asked.hid[0]?.[0].map((i) => i.id)).toEqual(['secret-1', 'secret-2']);
  expect(titles(el)).toEqual(['New vulnerability report for acme/widgets.']);
  await expect.poll(() => said(el)).toBe('Hid 2 leaked secrets.');
});

for (const [choice, days, sentence] of [
  ['Hide all 3', undefined, 'Hid 3 items.'],
  ['Hide all 3 for 7 days', 7, 'Hid 3 items for 7 days.'],
] as const)
  test(`the heading menu does "${choice}"`, async () => {
    const asked = recording();
    const el = draw(
      [1, 2].map((n) => alert(n)),
      [report('GHSA-1')],
      [],
      asked,
    );

    await openMenu('More actions for Needs you');
    await pick(choice);

    expect(asked.hid[0]?.[0]).toHaveLength(3);
    expect(asked.hid[0]?.[1]).toBe(days);
    expect(heading(el)).toContain('Needs you 0');
    await expect.poll(() => said(el)).toBe(sentence);
  });

test('one open item gets no heading menu', () => {
  draw([alert(1)]);

  expect(
    page
      .getByRole('button', { name: 'More actions for Needs you', exact: true })
      .query(),
  ).toBeNull();
});

test('Undo brings the lines back and moves focus to the heading', async () => {
  const asked = recording();
  const el = draw([alert(1), alert(2)], [], [], asked);
  await openMenu('More actions for Needs you');
  await pick('Hide all 2');

  await page.getByRole('button', { name: /^Undo/ }).click();

  expect(asked.restored[0]?.map((i) => i.id)).toEqual(['secret-1', 'secret-2']);
  expect(titles(el)).toHaveLength(2);
  expect(said(el)).toBe('');
  await expect.poll(() => document.activeElement).toBe(el.querySelector('h1'));
});

test('a refused hide puts the line back and says so', async () => {
  const el = draw([alert(1)], [], [], { onhide: async () => false });

  await openMenu('More actions for leaked secret in acme/repo-1');
  await pick('Hide this');

  await expect.poll(() => titles(el)).toHaveLength(1);
  await expect.poll(() => said(el)).toBe("Couldn't hide. Try again.");
});

test('a refused restore leaves the line hidden and says so', async () => {
  const el = draw([alert(1, { hidden: true }), alert(2)], [], [], {
    onrestore: async () => false,
  });
  await page.getByRole('button', { name: '1 hidden' }).click();

  await page.getByRole('button', { name: /^Restore/ }).click();

  await expect.poll(() => said(el)).toBe("Couldn't restore. Try again.");
  expect(heading(el)).toContain('Needs you 1');
  await expect.element(page.getByText('Hidden (1)')).toBeVisible();
});

test('"N hidden" shows the hidden lines above the open ones, each with its chip', async () => {
  const week = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const el = draw([alert(1, { hidden: true }), alert(2)], [], [], {
    runners: [runner('r1', { hidden: true, hiddenUntil: week })],
  });
  expect(titles(el)).toEqual(['Leaked secret in acme/repo-2.']);
  expect(heading(el)).toContain('Needs you 1');
  const toggle = page.getByRole('button', { name: '2 hidden' });
  await expect.element(toggle).toHaveAttribute('aria-pressed', 'false');

  await toggle.click();

  await expect.element(toggle).toHaveAttribute('aria-pressed', 'true');
  expect([...el.querySelectorAll('h2')].map((h) => flat(h))).toEqual([
    'Hidden (2)',
    'Open (1)',
  ]);
  expect(titles(el)).toEqual([
    'Leaked secret in acme/repo-1.',
    'Runner “r1” is offline.',
    'Leaked secret in acme/repo-2.',
  ]);
  expect(
    [...el.querySelectorAll('.needs-you-chip')].map((c) => flat(c)),
  ).toEqual(['Hidden', 'Hidden · back in 7 days']);
});

test('Restore returns a line to the open ones and moves focus to the heading', async () => {
  const asked = recording();
  const el = draw([alert(1, { hidden: true }), alert(2)], [], [], asked);
  await page.getByRole('button', { name: '1 hidden' }).click();

  await page
    .getByRole('button', { name: 'Restore leaked secret in acme/repo-1' })
    .click();

  expect(asked.restored[0]?.map((i) => i.id)).toEqual(['secret-1']);
  expect(heading(el)).toContain('Needs you 2');
  expect(el.querySelectorAll('h2')).toHaveLength(0);
  await expect.poll(() => document.activeElement).toBe(el.querySelector('h1'));
});

test('with everything hidden the card says nothing needs you, in a neutral border', () => {
  const el = draw([alert(1, { hidden: true })]);

  expect(heading(el)).toContain('Needs you 0');
  expect(el.querySelectorAll('li')).toHaveLength(0);
  expect(flat(el.querySelector('[aria-pressed]'))).toBe('1 hidden');
  const card = el.querySelector('section') as HTMLElement;
  expect(card.classList.contains('needs-you-quiet')).toBe(true);
  expect(el.querySelector('.needs-you-none')).not.toBeNull();
});

test('an item the server cannot name has no menu', () => {
  draw([alert(1, { hideId: undefined })]);

  expect(page.getByRole('button', { name: /More actions/ }).query()).toBeNull();
});

test('an access change is hidden with the menu, with no Dismiss of its own', async () => {
  const asked = recording();
  const el = draw(
    [],
    [],
    [access('deployKey', { subject: 'build-server', canWrite: true })],
    asked,
  );
  expect(page.getByRole('button', { name: /Dismiss/ }).query()).toBeNull();

  await openMenu('More actions for new deploy key on demo-lab/portal');
  await pick('Hide this');

  expect(asked.hid[0]?.[0][0]).toMatchObject({
    kind: 'accessChange',
    id: 'deployKey-1',
  });
  await expect
    .poll(() => said(el))
    .toBe('Hid new deploy key on demo-lab/portal.');
});

test('on a phone the buttons go under the text, at a size a finger can hit', async () => {
  await page.viewport(390, 800);
  const el = draw([alert(1), alert(2, { hidden: true })], [report('GHSA-1')]);
  await page.getByRole('button', { name: '1 hidden' }).click();

  for (const line of el.querySelectorAll('li')) {
    const text = line.querySelector('p') as HTMLElement;
    const buttons = line.querySelector('.needs-you-actions') as HTMLElement;
    expect(buttons.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      text.getBoundingClientRect().bottom,
    );
    expect(buttons.getBoundingClientRect().right).toBeCloseTo(
      line.getBoundingClientRect().right - 12,
      0,
    );
  }
  // The toggle's 44px target is the shared pill's, a ::after around it.
  for (const target of el.querySelectorAll('a, button:not(.filter-toggle)')) {
    expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});

for (const theme of ['light', 'dark'])
  test(`hidden lines and the status line pass axe in the ${theme} theme`, async () => {
    document.documentElement.setAttribute('data-theme', theme);
    draw(
      [alert(1, { hidden: true }), alert(2), alert(3)],
      [],
      [access('public')],
    );
    await openMenu('More actions for leaked secret in acme/repo-2');
    await pick('Hide this');
    await page.getByRole('button', { name: '2 hidden' }).click();

    const found = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });

    expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

for (const theme of ['light', 'dark'])
  test(`passes axe in the ${theme} theme`, async () => {
    document.documentElement.setAttribute('data-theme', theme);
    draw(
      [1, 2].map((n) => alert(n)),
      [report('a'), report('b', { severity: undefined })],
      [],
      { runners: [runner('r1')], unread: ['push-mirrors'] },
    );

    const found = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });

    expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

test('a failing mirror names the repository, the host, the error and how long', () => {
  const el = draw([], [], [], { mirrors: [mirror()] });

  expect(titles(el)).toEqual([
    'Push mirror of demo-lab/infra to mirror.example.net is failing.',
  ]);
  expect(flat(el.querySelector('li') as Element)).toContain(
    'Authentication failed. Failing for 6h.',
  );
  expect(el.querySelector('a')).toBeNull();
});

test('a mirror that has failed for months still says how long, not a date', () => {
  const failingSince = new Date(Date.now() - 45 * 86_400_000).toISOString();
  const el = draw([], [], [], { mirrors: [mirror({ failingSince })] });

  expect(flat(el.querySelector('li') as Element)).toContain('Failing for 45d.');
});

test('mirror lines come after secrets and reports', () => {
  const el = draw([alert(1)], [report('GHSA-1')], [], { mirrors: [mirror()] });

  expect(titles(el).map((t) => t?.split(' ')[0])).toEqual([
    'Leaked',
    'New',
    'Push',
  ]);
});

test('a repository with several mirrors gets one button for all of them', () => {
  const el = draw([], [], [], { mirrors: [mirror({ mirrors: 3 })] });

  expect(el.querySelector('button')?.textContent).toContain('Sync all 3 now');
});

test('Sync now says Syncing while it waits, then what came of it', async () => {
  let settle: (r: PushMirrorSyncResult) => void = () => {};
  const asked: string[] = [];
  const el = draw([], [], [], {
    mirrors: [mirror()],
    onSync: (name) => {
      asked.push(name);
      return new Promise((resolve) => {
        settle = resolve;
      });
    },
  });

  await page.getByRole('button', { name: /Sync now/ }).click();
  expect(el.querySelector('button')?.textContent).toContain('Syncing…');
  expect(el.querySelector('button')?.disabled).toBe(true);

  settle({ result: 'stillFailing', error: 'Authentication failed.' });
  await expect
    .element(
      page.getByText('Tried just now, failed again: authentication failed.'),
    )
    .toBeVisible();
  expect(asked).toEqual(['demo-lab/infra']);
  expect(el.querySelector('button')?.textContent).toContain('Sync now');
});

test.each([
  [{ result: 'notAllowed' }, "Syncing wasn't allowed."],
  [{ result: 'pending' }, "Sync requested. It hasn't finished yet."],
  [{ result: 'failed' }, "Couldn't ask for a sync."],
] as const)('%j is said on the line', async (result, words) => {
  const el = draw([], [], [], {
    mirrors: [mirror()],
    onSync: async () => result,
  });

  await page.getByRole('button', { name: /Sync now/ }).click();

  await expect.element(page.getByText(words, { exact: false })).toBeVisible();
  expect(el.querySelectorAll('li')).toHaveLength(1);
});

test('a mirror that works again leaves the card and is told of in a note', async () => {
  const el = draw([], [], [], {
    mirrors: [mirror()],
    onSync: async () => ({ result: 'worksAgain' }),
  });

  await page.getByRole('button', { name: /Sync now/ }).click();

  await expect
    .element(
      page.getByText(
        'Push mirror of demo-lab/infra to mirror.example.net works again.',
      ),
    )
    .toBeVisible();
  expect(el.querySelectorAll('li')).toHaveLength(0);
  expect(el.querySelector('.needs-you-note')?.textContent).toContain(
    'Synced just now.',
  );
});

test('two failing mirrors of one repository to one host both draw', async () => {
  const at = new Date(Date.now() - 6 * 3600_000).toISOString();
  const el = draw([], [], [], {
    mirrors: [
      mirror({ failingSince: at, mirrors: 2 }),
      mirror({ failingSince: at, mirrors: 2 }),
    ],
  });

  expect(el.querySelectorAll('li')).toHaveLength(2);
});

test('a mirror that fails again after it worked is not hidden by the note', async () => {
  const before = new Date(Date.now() - 6 * 3600_000).toISOString();
  const again = new Date().toISOString();
  const read = new SvelteMap<string, PushMirror[]>([
    ['now', [mirror({ failingSince: before })]],
  ]);
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, {
      target: el,
      props: {
        alerts: [],
        get mirrors() {
          return read.get('now') ?? [];
        },
        onSync: async () => ({ result: 'worksAgain' as const }),
        ago: () => '2h ago',
      },
    }),
  );
  flushSync();
  await page.getByRole('button', { name: /Sync now/ }).click();
  await expect.poll(() => el.querySelector('.needs-you-note')).toBeTruthy();

  read.set('now', [mirror({ failingSince: again })]);
  flushSync();

  expect(el.querySelectorAll('li')).toHaveLength(1);
  expect(el.querySelector('.needs-you-note')).toBeNull();
});

test('a mirror target is a finger wide on a phone, without sideways scroll', async () => {
  await page.viewport(390, 800);
  const el = draw([], [], [], { mirrors: [mirror({ mirrors: 2 })] });

  for (const target of el.querySelectorAll('button')) {
    expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});

for (const theme of ['light', 'dark'])
  test(`mirror lines and notes pass axe in the ${theme} theme`, async () => {
    document.documentElement.setAttribute('data-theme', theme);
    const el = draw([], [], [], {
      mirrors: [mirror(), mirror({ fullName: 'demo-lab/web', mirrors: 2 })],
      onSync: async () => ({ result: 'worksAgain' }),
    });
    await page.getByRole('button', { name: /Sync now/ }).click();
    await expect.poll(() => el.querySelector('.needs-you-note')).toBeTruthy();

    const found = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });

    expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

const deployment = (
  over: Partial<FailedDeployment> = {},
): FailedDeployment => ({
  forge: 'github',
  fullName: 'octo-demo/gadgets',
  environment: 'production',
  version: 'v1.12.1',
  stillOn: 'v1.12.0',
  at: new Date(Date.now() - 20 * 60_000).toISOString(),
  url: 'https://forge.example/octo-demo/gadgets/actions/runs/9',
  ...over,
});

test('a failed deployment says where, what is still live and links the run', () => {
  const el = draw([], [], [], { deployments: [deployment()] });

  expect(titles(el)).toEqual([
    'Deployment to production failed for octo-demo/gadgets.',
  ]);
  expect(el.querySelector('li')?.textContent?.replace(/\s+/g, ' ')).toContain(
    'Still on v1.12.0. 2h ago',
  );
  const open = el.querySelector('a');
  expect(open?.getAttribute('href')).toBe(
    'https://forge.example/octo-demo/gadgets/actions/runs/9',
  );
  expect(open?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Open run the failed deployment to production of octo-demo/gadgets',
  );
});

test('a failed deployment with nothing earlier live or no log draws neither', () => {
  const el = draw([], [], [], {
    deployments: [deployment({ stillOn: null, url: null, at: null })],
  });

  expect(el.querySelector('li')?.textContent).not.toContain('Still on');
  expect(el.querySelector('a')).toBeNull();
});

test('a failed deployment alone draws the card, after the runners', () => {
  const el = draw([], [], [], {
    runners: [runner('r1')],
    deployments: [deployment()],
  });

  expect(titles(el)).toEqual([
    'Runner “r1” is offline.',
    'Deployment to production failed for octo-demo/gadgets.',
  ]);
  expect(el.querySelector('.needs-you-count')?.textContent).toBe('2');
});

const scheduledRun = (
  workflow: string,
  over: Partial<FailedScheduledRun> = {},
): FailedScheduledRun => ({
  forge: 'github',
  fullName: 'octo-demo/gadgets',
  workflow,
  name: workflow,
  hideId: `scheduled-${workflow}`,
  at: new Date(Date.now() - 2 * 3600_000).toISOString(),
  url: 'https://forge.example/octo-demo/gadgets/actions/runs/9',
  commit: '0123456789abcdef0123456789abcdef01234567',
  ...over,
});

test('a failed scheduled run names the workflow and repository and links the run', () => {
  const el = draw([], [], [], { scheduled: [scheduledRun('nightly.yml')] });

  expect(titles(el)).toEqual([
    'Scheduled run of “nightly.yml” failed for octo-demo/gadgets.',
  ]);
  expect(flat(el.querySelector('li'))).toContain('2h ago');
  const open = el.querySelector('a');
  expect(open?.getAttribute('href')).toBe(
    'https://forge.example/octo-demo/gadgets/actions/runs/9',
  );
  expect(flat(open)).toBe(
    'Open run the failed scheduled run of nightly.yml in octo-demo/gadgets',
  );
  expect(el.querySelector('.needs-you-count')?.textContent).toBe('1');
});

test('a failed scheduled run says a later run by hand passed, and stays', () => {
  const el = draw([], [], [], {
    scheduled: [
      scheduledRun('nightly.yml', {
        lastRunByHand: {
          id: 12,
          status: 'success',
          url: 'https://forge.example/octo-demo/gadgets/actions/runs/12',
          commit: 'abc',
          startedAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
          branch: 'main',
        },
      }),
    ],
  });

  expect(titles(el)).toEqual([
    'Scheduled run of “nightly.yml” failed for octo-demo/gadgets.',
  ]);
  const passed = [...el.querySelectorAll('a')].find((a) =>
    flat(a)?.startsWith('A run by hand on main passed at '),
  );
  expect(passed?.getAttribute('href')).toBe(
    'https://forge.example/octo-demo/gadgets/actions/runs/12',
  );
  expect(el.querySelector('.needs-you-count')?.textContent).toBe('1');
});

test('a failed scheduled run with no time or page draws neither', () => {
  const el = draw([], [], [], {
    scheduled: [scheduledRun('nightly.yml', { at: null, url: null })],
  });

  expect(el.querySelector('.needs-you-age')).toBeNull();
  expect(el.querySelector('a')).toBeNull();
});

test('failed scheduled runs follow the deployments and come before access changes', () => {
  const el = draw([], [], [access('public')], {
    deployments: [deployment()],
    scheduled: [scheduledRun('nightly.yml')],
  });

  expect(titles(el)).toEqual([
    'Deployment to production failed for octo-demo/gadgets.',
    'Scheduled run of “nightly.yml” failed for octo-demo/gadgets.',
    expect.stringContaining('demo-lab/portal'),
  ]);
});

test('failed scheduled runs are hidden together, and only them', async () => {
  const hidden: HideItem[][] = [];
  const el = draw([alert(1)], [], [], {
    scheduled: [scheduledRun('nightly.yml'), scheduledRun('weekly.yml')],
    onhide: async (items) => {
      hidden.push(items);
      return true;
    },
  });

  await page
    .getByRole('button', {
      name: 'More actions for failed scheduled run of nightly.yml in octo-demo/gadgets',
    })
    .click();
  await pick('Hide all 2 failed scheduled runs');

  expect(hidden[0]?.map((i) => [i.kind, i.id])).toEqual([
    ['scheduledFailure', 'scheduled-nightly.yml'],
    ['scheduledFailure', 'scheduled-weekly.yml'],
  ]);
  expect(titles(el)).toEqual(['Leaked secret in acme/repo-1.']);
  expect(said(el)).toContain('Hid 2 failed scheduled runs.');
});

for (const theme of ['light', 'dark']) {
  test(`a failed scheduled run fits 390px with no axe findings in ${theme}`, async () => {
    await page.viewport(390, 800);
    document.documentElement.setAttribute('data-theme', theme);
    draw([], [], [], {
      scheduled: [
        scheduledRun('nightly-integration-and-mirroring.yml', {
          fullName: 'octo-demo/a-repository-with-a-rather-long-name',
        }),
      ],
    });

    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    const found = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}

test('the failed line calls the workflow by its name, not its file', () => {
  const el = draw([], [], [], {
    scheduled: [scheduledRun('nightly.yml', { name: 'Nightly tests' })],
  });

  expect(titles(el)).toEqual([
    'Scheduled run of “Nightly tests” failed for octo-demo/gadgets.',
  ]);
});

const missedRun = (over: Partial<MissedRun> = {}): MissedRun => ({
  forge: 'forgejo',
  fullName: 'octo-demo/web',
  branch: 'main',
  workflow: 'backups.yml',
  name: 'Check the backups',
  state: 'unknown',
  firstDueAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
  dueCount: 1,
  url: 'https://forge.example/octo-demo/web/actions?workflow=backups.yml',
  lastRunAt: null,
  lastRunUrl: null,
  runByHand: { available: true },
  lastRunByHand: null,
  hideId: 'missed-backups',
  ...over,
});

function answerWorkflows(canRun: boolean, files = ['backups.yml']) {
  return vi.spyOn(window, 'fetch').mockImplementation(async () =>
    Response.json({
      canRun,
      workflows: files.map((file) => ({
        file,
        name: 'Check the backups',
        inputs: [],
      })),
    }),
  );
}

const runButton = () => page.getByRole('button', { name: /^Run workflow/ });
const links = (el: Element) =>
  [...el.querySelectorAll('li a')].map((a) => flat(a));

test('a missed run says what was due and links the workflow', () => {
  answerWorkflows(false);
  const el = draw([], [], [], { missed: [missedRun()] });

  expect(titles(el)).toEqual([
    'Scheduled run of “Check the backups” missed for octo-demo/web.',
  ]);
  expect(flat(el.querySelector('li p'))).toMatch(
    /It was due (today )?at .*\d\d:\d\d.*\. It has never had a scheduled run\. It may be turned off in forgejo\.$/i,
  );
  expect(el.querySelector('li')?.classList).toContain('needs-you-warned');
  expect(el.querySelector('.needs-you-age')).toBeNull();
  expect(links(el)).toEqual([
    'Open workflow Check the backups in octo-demo/web',
  ]);
});

const lastRun = {
  lastRunAt: new Date(Date.now() - 27 * 3600_000).toISOString(),
  lastRunUrl: 'https://forge.example/octo-demo/web/actions/runs/7',
};

test('a missed run says when the last run was and links it', () => {
  answerWorkflows(false);
  const el = draw([], [], [], { missed: [missedRun(lastRun)] });

  expect(flat(el.querySelector('li p'))).toContain(
    'The last scheduled run was 2h ago.',
  );
  expect(flat(el.querySelector('li p'))).not.toContain('never');
  expect(links(el)).toEqual([
    'Last run of Check the backups in octo-demo/web',
    'Open workflow Check the backups in octo-demo/web',
  ]);
  expect(el.querySelector('li a')?.getAttribute('href')).toBe(
    lastRun.lastRunUrl,
  );
});

test('a last run with no link is still said to have been', () => {
  answerWorkflows(false);
  const el = draw([], [], [], {
    missed: [missedRun({ ...lastRun, lastRunUrl: null })],
  });

  expect(flat(el.querySelector('li p'))).toContain(
    'The last scheduled run was 2h ago.',
  );
  expect(links(el)).toEqual([
    'Open workflow Check the backups in octo-demo/web',
  ]);
});

test('a missed run on a forge that says the state has no turned off note', () => {
  answerWorkflows(false);
  const el = draw([], [], [], {
    missed: [missedRun({ forge: 'github', state: 'active', dueCount: 3 })],
  });

  expect(flat(el.querySelector('li p'))).toContain('3 runs were due');
  expect(flat(el.querySelector('li p'))).not.toContain('turned off');
});

test('offers to run a missed workflow where the connection may', async () => {
  const fetched = answerWorkflows(true);
  draw([], [], [], { missed: [missedRun()] });

  await expect.element(runButton()).toBeInTheDocument();
  expect(String(fetched.mock.calls[0]?.[0])).toBe(
    '/api/v1/workflows?forge=forgejo&fullName=octo-demo%2Fweb&ref=main',
  );
});

test.each([
  ['the connection may not', false, ['backups.yml'], true],
  ['the branch declares no such workflow', true, ['other.yml'], true],
  ['the workflow has no run by hand', true, ['backups.yml'], false],
] as const)('offers no run where %s', async (_, canRun, files, available) => {
  const fetched = answerWorkflows(canRun, [...files]);
  draw([], [], [], {
    missed: [missedRun({ runByHand: { available } })],
  });
  await new Promise((done) => setTimeout(done, 50));

  expect(fetched).toHaveBeenCalledTimes(available ? 1 : 0);
  expect(runButton().query()).toBeNull();
});

test('Run workflow opens the run form for that workflow', async () => {
  answerWorkflows(true);
  draw([], [], [], { missed: [missedRun()] });

  await runButton().click();

  await expect
    .element(page.getByRole('dialog', { name: 'Run a workflow' }))
    .toBeVisible();
});

// One start by hand, seen from both pages. Each is built from what its own read
// answers, so the line carries only what the server puts on it (#9147).
// Not a passing one: the server lists no missed line once a run by hand passed.
const earlier = {
  id: 9,
  status: 'failure' as const,
  url: 'https://forge.example/octo-demo/web/actions/runs/9',
  commit: 'd98f3c2',
  startedAt: new Date(Date.now() - 3600_000).toISOString(),
  finishedAt: new Date(Date.now() - 3600_000).toISOString(),
};
const schedule = {
  forge: 'forgejo' as const,
  fullName: 'octo-demo/web',
  workflow: 'backups.yml',
  name: 'Check the backups',
};
const overdue = new Date(Date.now() - 3 * 3600_000).toISOString();

const lineOf = (lastRunByHand: typeof earlier) =>
  missedScheduledRuns([
    {
      forge: schedule.forge,
      fullName: schedule.fullName,
      branch: 'main',
      missedSchedules: [
        {
          workflow: schedule.workflow,
          name: schedule.name,
          url: 'https://forge.example/octo-demo/web/actions',
          state: 'unknown',
          lastRunAt: null,
          lastRunUrl: null,
          firstDueAt: overdue,
          dueCount: 1,
          hideId: 'missed-backups',
          runByHand: { available: true },
          lastRunByHand,
        },
      ],
    } as unknown as MainBranch,
  ]);

function answerBothPages() {
  const workflows = {
    canRun: true,
    workflows: [
      { file: schedule.workflow, name: schedule.name, url: '', inputs: [] },
    ],
  };
  const row = {
    ...schedule,
    url: 'https://forge.example/octo-demo/web/actions',
    schedules: [{ cron: '0 3 * * *' }],
    state: 'unknown',
    dispatchable: true,
    since: overdue,
    nextRunAt: null,
    lastRunStatus: 'none',
    lastRunReadAt: overdue,
    lastRun: null,
    failingSince: null,
    missed: { lastRunAt: null, firstDueAt: overdue, dueCount: 1 },
    rerun: null,
    runByHand: { available: true },
    lastRunByHand: earlier,
  };
  vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
    if (init?.method === 'POST') return new Response(null, { status: 204 });
    return Response.json(
      String(input).includes('scheduled-workflows')
        ? { workflows: [row], unread: [] }
        : workflows,
    );
  });
}

const drawLine = (lastRunByHand = earlier) =>
  draw([], [], [], { missed: lineOf(lastRunByHand) });

function drawTab() {
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(ScheduledRuns, {
      target: el,
      props: {
        saved: DEFAULT_SCHEDULE_FILTER,
        onfilter: () => {},
        forges: [],
        branchOf: () => 'main',
      },
    }),
  );
}

async function leave() {
  for (const app of mounted.splice(0)) await unmount(app);
  document.body.replaceChildren();
}

async function start() {
  await runButton().click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Run workflow' })
    .click();
  await expect.element(startedButton()).toBeInTheDocument();
}

const startedButton = () => page.getByRole('button', { name: /^Run started/ });

for (const [from, to, first, second] of [
  ['its line', 'the tab', drawLine, drawTab],
  ['the tab', 'its line', drawTab, drawLine],
] as const) {
  test(`a run started from ${from} shows as started on ${to}`, async () => {
    answerBothPages();
    first();
    await start();
    await leave();

    second();

    await expect.element(startedButton()).toBeInTheDocument();
    expect(runButton().query()).toBeNull();
  });
}

test('the line offers the run again once it shows the one started', async () => {
  answerBothPages();
  drawTab();
  await start();
  await leave();

  drawLine({ ...earlier, id: 10 });

  await expect.element(runButton()).toBeInTheDocument();
});

test('missed runs follow the failed ones, are counted and hide', async () => {
  answerWorkflows(false);
  const asked = recording();
  const el = draw([], [], [access('public')], {
    scheduled: [scheduledRun('nightly.yml')],
    missed: [missedRun()],
    ...asked,
  });

  expect(titles(el)[1]).toContain('missed for octo-demo/web');
  expect(el.querySelector('.needs-you-count')?.textContent).toBe('3');

  await openMenu(
    'More actions for missed scheduled run of Check the backups in octo-demo/web',
  );
  await pick('Hide this');

  expect(asked.hid[0]?.[0].map((i) => [i.kind, i.id])).toEqual([
    ['missedSchedule', 'missed-backups'],
  ]);
});

for (const theme of ['light', 'dark']) {
  test(`a missed run fits 390px with no axe findings in ${theme}`, async () => {
    await page.viewport(390, 800);
    document.documentElement.setAttribute('data-theme', theme);
    answerWorkflows(true);
    draw([], [], [], {
      missed: [
        missedRun({
          fullName: 'octo-demo/a-repository-with-a-rather-long-name',
        }),
      ],
    });
    await expect.element(runButton()).toBeInTheDocument();

    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    const found = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}

const inactiveSchedule = (
  over: Partial<InactiveSchedule> = {},
): InactiveSchedule => ({
  forge: 'github',
  fullName: 'octo-demo/website',
  workflow: 'links.yml',
  name: 'Check for broken links',
  url: 'https://forge.example/octo-demo/website/actions/workflows/links.yml',
  hideId: 'inactive-links',
  ...over,
});

test('a turned-off schedule says why and links the workflow', () => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
  ]);
  const el = draw([], [], [], { inactive: [inactiveSchedule()] });

  expect(flat(el.querySelector('li p'))).toBe(
    'Scheduled run of “Check for broken links” turned off by GitHub for octo-demo/website. No activity for 60 days. Turn it on again on GitHub.',
  );
  expect(el.querySelector('li')?.classList).toContain('needs-you-warned');
  expect(links(el)).toEqual([
    'Open workflow Check for broken links in octo-demo/website',
  ]);
  expect(runButton().query()).toBeNull();
});

test('turned-off schedules follow the missed ones, are counted and hide', async () => {
  answerWorkflows(false);
  const asked = recording();
  const el = draw([], [], [access('public')], {
    missed: [missedRun()],
    inactive: [inactiveSchedule()],
    ...asked,
  });

  expect(titles(el)[1]).toContain('turned off by github');
  expect(el.querySelector('.needs-you-count')?.textContent).toBe('3');

  await openMenu(
    'More actions for turned-off schedule of Check for broken links in octo-demo/website',
  );
  await pick('Hide this');

  expect(asked.hid[0]).toEqual([
    [
      expect.objectContaining({
        kind: 'inactiveSchedule',
        id: 'inactive-links',
      }),
    ],
    undefined,
  ]);
});

for (const theme of ['light', 'dark']) {
  test(`a turned-off schedule fits 390px with no axe findings in ${theme}`, async () => {
    await page.viewport(390, 800);
    document.documentElement.setAttribute('data-theme', theme);
    draw([], [], [], {
      inactive: [
        inactiveSchedule({
          fullName: 'octo-demo/a-repository-with-a-rather-long-name',
        }),
      ],
    });

    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    const found = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}

// The server's two answers behind the copy button.
function answerWithOutput() {
  vi.spyOn(window, 'fetch').mockImplementation(async (input) =>
    Response.json(
      String(input).startsWith('/api/v1/checks/log')
        ? { text: 'boom', truncated: false }
        : { jobs: [{ jobId: 7, name: 'test' }] },
    ),
  );
}

const copyButton = () =>
  page.getByRole('button', {
    name: 'Copy error details: scheduled run of nightly.yml in octo-demo/gadgets',
  });

const copyStatusOf = (el: Element) =>
  flat(el.querySelector('.needs-you-said[role="status"]'));

function refuseTheClipboard() {
  vi.spyOn(navigator.clipboard, 'write').mockRejectedValue(new Error('no'));
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('no'));
  vi.spyOn(document, 'execCommand').mockReturnValue(false);
}

test('one press copies the failed run with its job output and says Copied', async () => {
  answerWithOutput();
  const written: Promise<string>[] = [];
  vi.spyOn(navigator.clipboard, 'write').mockImplementation(async ([item]) => {
    written.push((await item.getType('text/plain')).text());
  });
  const el = draw([], [], [], { scheduled: [scheduledRun('nightly.yml')] });

  await copyButton().click();

  await expect.poll(() => copyStatusOf(el)).toBe('Copied');
  const text = await written[0];
  expect(text).toContain('Repository: octo-demo/gadgets');
  expect(text).toContain('Job: test\nboom');
});

test('a refused clipboard shows the details selected, on their own line', async () => {
  answerWithOutput();
  refuseTheClipboard();
  const el = draw([], [], [], { scheduled: [scheduledRun('nightly.yml')] });

  await copyButton().click();

  const field = page.getByRole('textbox', {
    name: 'Details to copy: scheduled run of nightly.yml in octo-demo/gadgets',
  });
  await expect.element(field).toHaveFocus();
  const box = el.querySelector('textarea') as HTMLTextAreaElement;
  expect(box.value.slice(box.selectionStart, box.selectionEnd)).toContain(
    'Job: test\nboom',
  );
  expect(copyStatusOf(el)).toContain("Couldn't copy automatically.");
  expect(box.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    (el.querySelector('.needs-you-actions') as Element).getBoundingClientRect()
      .bottom,
  );
});

test('a later failed run of the workflow drops what was copied for the last one', async () => {
  answerWithOutput();
  refuseTheClipboard();
  const runs = new SvelteMap([['now', [scheduledRun('nightly.yml')]]]);
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, {
      target: el,
      props: {
        alerts: [],
        get scheduled() {
          return runs.get('now');
        },
        ago: () => '2h ago',
      },
    }),
  );
  flushSync();
  await copyButton().click();
  await expect.poll(() => el.querySelector('textarea')).not.toBeNull();

  runs.set('now', [
    scheduledRun('nightly.yml', { at: '2030-01-01T00:00:00Z' }),
  ]);
  flushSync();

  expect(el.querySelector('textarea')).toBeNull();
  expect(copyStatusOf(el)).toBe('');
});

for (const width of [390, 768, 1280])
  for (const theme of ['light', 'dark'])
    test(`the details to copy by hand fit ${width}px with no axe findings in ${theme}`, async () => {
      await page.viewport(width, 800);
      document.documentElement.setAttribute('data-theme', theme);
      answerWithOutput();
      refuseTheClipboard();
      const el = draw([], [], [], {
        scheduled: [
          scheduledRun('nightly.yml'),
          scheduledRun('nightly-integration-and-mirroring.yml', {
            fullName: 'octo-demo/a-repository-with-a-rather-long-name',
          }),
        ],
      });
      await copyButton().click();
      await expect.poll(() => el.querySelector('textarea')).not.toBeNull();

      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      const found = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      });
      expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    });

const mention = (number: number, hidden = false): ForgeNotification => ({
  forge: 'forgejo',
  fullName: 'demo-lab/portal',
  number,
  title: `Title ${number}`,
  url: `https://forge.example/demo-lab/portal/issues/${number}`,
  kind: 'mention',
  kinds: ['mention'],
  isPullRequest: false,
  at: new Date(Date.now() - 3600_000).toISOString(),
  hideId: `event-${number}`,
  hidden,
});

test('the line a tapped access notice asked for is shown and focused', async () => {
  let done = 0;
  draw(
    [],
    [],
    [
      access('public'),
      access('deployKey', { subject: 'demo-ci' }),
      access('collaborator', { subject: 'demo-user' }),
      access('public', { id: 'public-9', fullName: 'demo-lab/asked' }),
    ],
    { asked: { accessId: 'public-9' }, onasked: () => done++ },
  );

  await expect
    .poll(() => document.activeElement?.textContent ?? '')
    .toContain('demo-lab/asked');
  expect(document.activeElement?.tagName).toBe('LI');
  expect(done).toBe(1);
});

test.each([
  ['far down the list', false],
  ['among the hidden ones', true],
])(
  'the line a tapped mention asked for, %s, is shown and focused',
  async (_, hidden) => {
    let done = 0;
    draw([], [], [], {
      notifications: [1, 2, 3, 4]
        .map((n) => mention(n))
        .concat(mention(9, hidden)),
      asked: { forge: 'forgejo', fullName: 'demo-lab/portal', number: 9 },
      onasked: () => done++,
    });

    await expect
      .poll(() => document.activeElement?.textContent ?? '')
      .toContain('demo-lab/portal#9');
    expect(document.activeElement?.tagName).toBe('LI');
    expect(done).toBe(1);
  },
);

// Organization access tokens about to expire (#8767).

const DAY_MS = 86_400_000;
const accessToken = (
  id: string,
  days: number,
  over: Partial<ExpiringAccessToken> = {},
): ExpiringAccessToken => ({
  forge: 'github',
  organization: 'demo-org',
  hideId: `${id}:2026-12-29`,
  name: id,
  owner: 'demo-user',
  expiresAt: new Date(Date.now() + days * DAY_MS - 3600_000).toISOString(),
  expired: days <= 0,
  url: 'https://forge.example/organizations/demo-org/tokens',
  ...over,
});

test('a token line names the token, its owner, the organization and the date', () => {
  const el = draw([], [], [], {
    accessTokens: [
      accessToken('release-bot', 3, { expiresAt: '2099-01-02T12:00:00Z' }),
      accessToken('nightly-sync', -1),
    ],
  });

  expect(titles(el)[0]).toContain('Access token “release-bot” expires in');
  expect(titles(el)[1]).toBe('Access token “nightly-sync” has expired.');
  const line = el.querySelector('li')?.textContent?.replace(/\s+/g, ' ');
  expect(line).toContain('demo-user in demo-org');
  expect(line).toContain('2 Jan');
  const open = el.querySelector('a');
  expect(open?.getAttribute('href')).toBe(
    'https://forge.example/organizations/demo-org/tokens',
  );
  expect(open?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Open the access tokens of demo-org',
  );
});

test('a token name is shown as text, never as markup', () => {
  const name = '<img src=x onerror=alert(1)>';
  const el = draw([], [], [], { accessTokens: [accessToken(name, 3)] });

  expect(el.querySelector('img')).toBeNull();
  expect(el.textContent).toContain(name);
});

test('token lines come last, and the card is amber when only they are open', () => {
  const el = draw([], [], [], { accessTokens: [accessToken('a', 3)] });
  expect(
    el.querySelector('section')?.classList.contains('needs-you-people'),
  ).toBe(true);

  const mixed = draw([alert(1)], [], [], {
    accessTokens: [accessToken('a', 3)],
  });
  expect(titles(mixed)[1]).toContain('Access token');
  expect(
    mixed.querySelector('section')?.classList.contains('needs-you-people'),
  ).toBe(false);
});

const card = (el: Element) => el.querySelector('section')?.classList;

test.each([
  ['a missed run', () => draw([], [], [], { missed: [missedRun()] })],
  [
    'an inactive schedule',
    () => draw([], [], [], { inactive: [inactiveSchedule()] }),
  ],
  ['a waiting approval', () => draw([], [], [], { pulls: [pull(128)] })],
])('the card is amber when only %s is open', (_, render) => {
  answerWorkflows(false);

  expect(card(render())).toContain('needs-you-people');
});

test('a hidden red line leaves a card of amber lines amber', () => {
  const el = draw([alert(1, { hidden: true })], [], [], {
    missed: [missedRun()],
  });

  expect(card(el)).toContain('needs-you-people');
});

test('a long token name wraps on a phone', async () => {
  await page.viewport(390, 800);
  draw([], [], [], { accessTokens: [accessToken('x'.repeat(200), 3)] });

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});

test('a token line is hidden by organization, token and expiry, and with its kind', async () => {
  const asked = recording();
  draw([], [], [], {
    ...asked,
    accessTokens: [accessToken('11', 3), accessToken('12', 5)],
  });

  await openMenu('More actions for access token “11” in demo-org');
  expect(menuItems()).toEqual([
    'Hide this',
    'Hide for 7 days',
    'Hide all 2 expiring access tokens',
  ]);
  await pick('Hide this');

  expect(asked.hid[0]?.[0]).toEqual([
    {
      kind: 'expiringToken',
      forge: 'github',
      fullName: 'demo-org',
      id: '11:2026-12-29',
    },
  ]);
});

const warning = (el: Element) =>
  flat(el.querySelector('.needs-you-missing [role="status"]'));

test.each([
  {
    unread: ['push-mirrors'],
    says: 'Couldn’t check for push mirrors. The rest is shown.',
  },
  {
    unread: ['leaked-secrets'],
    says: 'Couldn’t check for leaked secrets. The ones shown may be out of date.',
  },
  {
    unread: ['leaked-secrets', 'main-branches'],
    says: 'Couldn’t check for leaked secrets or failed deployments. Some of those shown may be out of date.',
  },
  {
    unread: ['offline-runners', 'push-mirrors', 'access-changes'],
    says: 'Couldn’t check for offline runners, push mirrors or access changes. The rest is shown.',
  },
] as const)(
  'says what could not be read: $unread',
  async ({ unread, says }) => {
    const el = draw([alert(1)], [], [], { unread: [...unread] });

    await expect.poll(() => warning(el)).toBe(says);
  },
);

test('with a list unread and no line known, claims no more than that', async () => {
  const el = draw([], [], [], { unread: ['leaked-secrets'] });

  await expect
    .poll(() => warning(el))
    .toBe('Couldn’t check for leaked secrets.');
  expect(flat(el.querySelector('h1'))).toBe('Needs you');
  expect(flat(el.querySelector('.needs-you-none'))).toBe(
    'Nothing else needs you right now.',
  );
});

test('the warning fills a region that was there, with Retry outside it', async () => {
  const onretry = vi.fn();
  const el = draw([alert(1)]);
  expect(el.querySelector('.needs-you-missing [role="status"]')).not.toBeNull();
  expect(warning(el)).toBe('');
  expect(el.querySelector('.needs-you-missing button')).toBeNull();

  document.body.replaceChildren();
  draw([alert(1)], [], [], { unread: ['push-mirrors'], onretry });
  await page.getByRole('button', { name: 'Retry' }).click();

  expect(onretry).toHaveBeenCalledOnce();
});

type Extra = Parameters<typeof draw>[3];
const held = (name: string, runId: number, deployment = false) => ({
  runId,
  name,
  url: `https://forge.example/demo-org/gadget-api/actions/runs/${runId}`,
  headSha: 'abc1234def5678',
  headOwner: 'demo-org',
  deployment,
  since: new Date(Date.now() - 2 * 3600_000).toISOString(),
});
const pull = (
  number: number,
  runs: ReturnType<typeof held>[] = [held('CI', number * 10)],
  over: Record<string, unknown> = {},
) =>
  ({
    forge: 'github',
    repo: 'demo-org/gadget-api',
    number,
    url: `https://forge.example/demo-org/gadget-api/pull/${number}`,
    headBranch: 'topic',
    baseBranch: 'main',
    ci: 'success',
    checks: { passed: 3, running: 0, waiting: 0, failed: 0 },
    approval: runs.length
      ? { hideId: `pr:${number}@abc1234def5678`, runs }
      : undefined,
    ...over,
  }) as unknown as NonNullable<NonNullable<Extra>['pulls']>[number];
const waitingBranch = (runs = [held('Deploy', 900, true)]) =>
  ({
    forge: 'github',
    fullName: 'demo-org/widget-ui',
    branch: 'main',
    url: 'https://forge.example/demo-org/widget-ui',
    approval: { hideId: 'branch:main@abc1234def5678', runs },
  }) as unknown as NonNullable<NonNullable<Extra>['branches']>[number];

const answering = (...answers: Response[]) => {
  const sent: unknown[] = [];
  vi.spyOn(window, 'fetch').mockImplementation(async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return answers.shift() ?? new Response(null, { status: 204 });
  });
  return sent;
};
const button = (name: string | RegExp) => page.getByRole('button', { name });
// A "Yes" pressed as the question appears doesn't count.
const sayYes = async (name: RegExp) => {
  await expect.element(button(name)).toBeVisible();
  await new Promise((done) => setTimeout(done, 600));
  await button(name).click();
};
const line = (el: Element, n = 0) => flat(el.querySelectorAll('li p')[n]);

test('a waiting run or deployment is a line that names its pull request or branch', () => {
  const el = draw([], [], [], {
    pulls: [
      pull(128),
      pull(135, [held('CI', 1), held('Lint', 2)]),
      pull(140, [held('CI', 3), held('Deploy preview', 4, true)]),
      pull(9, []),
    ],
    branches: [waitingBranch()],
  });

  expect(titles(el)).toEqual([
    'Run waiting for approval on demo-org/gadget-api#128.',
    '2 runs waiting for approval on demo-org/gadget-api#135.',
    '1 run and 1 deployment waiting for approval on demo-org/gadget-api#140.',
    'Deployment waiting for approval on main of demo-org/widget-ui.',
  ]);
  expect(line(el, 1)).toContain('CI and Lint. 2h ago');
  expect(flat(el.querySelector('h1'))).toBe('Needs you 4');
});

test('Approve asks first, and only a yes starts the run', async () => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
  ]);
  const sent = answering();
  const el = draw([], [], [], { pulls: [pull(128)] });

  await button(/^Approve CI on demo-org\/gadget-api#128/).click();
  expect(line(el)).toContain('2h ago');
  expect(flat(el.querySelector('.needs-you-ask'))).toContain(
    'Approve CI? It runs the code from this pull request at abc1234. Check the changes first',
  );
  expect(el.querySelector<HTMLAnchorElement>('.needs-you-ask a')?.href).toBe(
    'https://forge.example/demo-org/gadget-api/compare/main...demo-org:abc1234def5678',
  );
  expect(sent).toEqual([]);

  await button('Not now').click();
  expect(el.querySelector('.needs-you-ask')).toBeNull();
  expect(sent).toEqual([]);

  await button(/^Approve CI on/).click();
  await sayYes(/^Yes, approve run/);

  await expect.poll(() => titles(el)).toEqual([]);
  expect(sent).toEqual([
    {
      forge: 'github',
      fullName: 'demo-org/gadget-api',
      number: 128,
      runId: 1280,
      expectedHeadSha: 'abc1234def5678',
    },
  ]);
  expect(flat(el.querySelector('.needs-you-told [role="status"]'))).toBe(
    'CI was approved on demo-org/gadget-api#128. Waiting for GitHub to start it.',
  );
  expect(el.querySelector('.needs-you-told button')).toBeNull();
  expect(flat(el.querySelector('h1'))).toBe('Needs you 0');
});

test('several runs are approved together, one after the other', async () => {
  const sent = answering();
  const el = draw([], [], [], {
    pulls: [pull(135, [held('CI', 1), held('Lint', 2)])],
  });

  await button(/^Approve all 2 runs/).click();
  expect(flat(el.querySelector('.needs-you-ask'))).toContain(
    'Approve 2 runs: CI and Lint? They run the code',
  );
  await sayYes(/^Yes, approve 2 runs/);

  await expect.poll(() => titles(el)).toEqual([]);
  expect(sent).toMatchObject([{ runId: 1 }, { runId: 2 }]);
});

test('a single deployment says where to see what it deploys to', async () => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
  ]);
  const el = draw([], [], [], { branches: [waitingBranch()] });

  await button(/^Approve Deploy on main of demo-org\/widget-ui/).click();

  expect(flat(el.querySelector('.needs-you-ask'))).toContain(
    'Approve Deploy? It deploys to every environment that’s waiting for you. See which on GitHub',
  );
});

test('a refused approval keeps the line and says why', async () => {
  answering(
    Response.json(
      {
        message: 'GitHub refused: you are not a reviewer.',
        code: 'permission',
      },
      { status: 403 },
    ),
  );
  const el = draw([], [], [], {
    pulls: [pull(135, [held('CI', 1), held('Lint', 2)])],
  });

  await button(/^Approve all 2 runs/).click();
  await sayYes(/^Yes, approve 2 runs/);

  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent(
      'Couldn’t approve CI on demo-org/gadget-api#135: GitHub refused: you are not a reviewer. Lint wasn’t sent.',
    );
  expect(titles(el)).toHaveLength(1);
  await expect.element(button(/^Approve all 2 runs/)).toBeVisible();
});

test('a run that changes while asked about is not approved', async () => {
  const sent = answering();
  const listed = new SvelteMap([[128, pull(128)]]);
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, {
      target: el,
      props: {
        alerts: [],
        ago: () => '2h ago',
        get pulls() {
          return [...listed.values()];
        },
      },
    }),
  );
  flushSync();
  await button(/^Approve CI on/).click();

  listed.set(128, pull(128, [held('Lint', 2)]));
  flushSync();

  await expect
    .poll(() => flat(el.querySelector('li')))
    .toContain('CI changed while you were asked, so nothing was approved.');
  expect(el.querySelector('.needs-you-ask')).toBeNull();
  expect(sent).toEqual([]);
});

// Draws one pull request's wait, and lets the test change what is listed.
const drawListed = (first = pull(128)) => {
  const listed = new SvelteMap([[128, first]]);
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, {
      target: el,
      props: {
        alerts: [],
        ago: () => '2h ago',
        get pulls() {
          return [...listed.values()];
        },
      },
    }),
  );
  flushSync();
  const lists = (next: ReturnType<typeof pull>) => {
    listed.set(128, next);
    flushSync();
  };
  return { el, lists };
};
const announced = (el: Element) =>
  flat(el.querySelector('.needs-you-announced[role="status"]'));
const lost = (el: Element) => flat(el.querySelector('.needs-you-said-hidden'));

test('a withdrawn question is announced and takes the focus', async () => {
  const { el, lists } = drawListed();
  await button(/^Approve CI on/).click();

  lists(pull(128, [held('Lint', 2)]));

  const words = 'CI changed while you were asked, so nothing was approved.';
  await expect.poll(() => announced(el)).toBe(words);
  await expect
    .poll(() => document.activeElement?.className)
    .toContain('needs-you-withdrawn');
});

test('with runs still asked about, the focus goes to Yes', async () => {
  const { el, lists } = drawListed(pull(128, [held('CI', 1), held('Lint', 2)]));
  await button(/^Approve all 2 runs/).click();
  (document.activeElement as HTMLElement).blur();

  lists(pull(128, [held('Lint', 2)]));

  await expect
    .poll(() => announced(el))
    .toBe('CI changed while you were asked, so nothing was approved.');
  await expect
    .poll(() => document.activeElement?.className)
    .toContain('needs-you-yes');
});

test('a line that goes while asked about still says nothing was approved', async () => {
  const sent = answering();
  const { el, lists } = drawListed();
  await button(/^Approve CI on/).click();

  lists(pull(128, []));

  await expect
    .poll(() => lost(el))
    .toBe(
      'demo-org/gadget-api#128: CI changed while you were asked, so nothing was approved.',
    );
  expect(titles(el)).toEqual([]);
  await expect.poll(() => document.activeElement?.tagName).toBe('H1');
  expect(sent).toEqual([]);
});

test('a refusal stays said when its line goes', async () => {
  answering(Response.json({ message: 'The head moved.' }, { status: 409 }));
  const { el, lists } = drawListed();
  await button(/^Approve CI on/).click();
  await sayYes(/^Yes, approve run/);
  await expect.element(page.getByRole('alert')).toBeVisible();

  lists(pull(128, []));

  await expect
    .poll(() => lost(el))
    .toBe('Couldn’t approve CI on demo-org/gadget-api#128: The head moved.');
});

test('a refusal that arrives after its line went is still said', async () => {
  let answer: (res: Response) => void = () => {};
  vi.spyOn(window, 'fetch').mockImplementation(
    () => new Promise<Response>((done) => (answer = done)),
  );
  const { el, lists } = drawListed();
  await button(/^Approve CI on/).click();
  await sayYes(/^Yes, approve run/);

  lists(pull(128, []));
  answer(Response.json({ message: 'The head moved.' }, { status: 409 }));

  await expect
    .poll(() => lost(el))
    .toBe('Couldn’t approve CI on demo-org/gadget-api#128: The head moved.');
});

test('an approval is not talked over by an earlier withdrawal', async () => {
  answering();
  const { el, lists } = drawListed(pull(128, [held('CI', 1), held('Lint', 2)]));
  await button(/^Approve all 2 runs/).click();
  lists(pull(128, [held('Lint', 2)]));
  await sayYes(/^Yes, approve run/);

  await expect.poll(() => titles(el)).toEqual([]);
  await expect.poll(() => lost(el)).toContain('Lint was approved');
  lists(pull(128, []));
  await new Promise((done) => setTimeout(done, 100));

  expect(lost(el)).toContain('Lint was approved');
});

test('an old refusal is not said again when its line goes later', async () => {
  answering(Response.json({ message: 'The head moved.' }, { status: 409 }));
  const { el, lists } = drawListed();
  await button(/^Approve CI on/).click();
  await sayYes(/^Yes, approve run/);
  await expect.element(page.getByRole('alert')).toBeVisible();

  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000);
  lists(pull(128, []));

  await expect.poll(() => titles(el)).toEqual([]);
  expect(lost(el)).toBe('');
});

test('a line hidden while asked about keeps no Yes to press', async () => {
  const el = draw([], [], [], { ...recording(), pulls: [pull(128)] });
  await button(/^Approve CI on/).click();

  await openMenu(
    'More actions for waiting approval on demo-org/gadget-api#128',
  );
  await pick('Hide this');
  await page.getByRole('button', { name: '1 hidden' }).click();

  expect(el.querySelectorAll('li')).toHaveLength(1);
  expect(el.querySelector('.needs-you-ask')).toBeNull();
});

test('Review approvals opens the checks, and nothing is sent', async () => {
  const sent = answering();
  const onchecks = vi.fn();
  const waiting = pull(140, [held('CI', 3), held('Deploy preview', 4, true)]);
  draw([], [], [], { pulls: [waiting], onchecks });

  await button(/^Review approvals/).click();

  expect(onchecks).toHaveBeenCalledWith(
    { pull: waiting },
    expect.any(HTMLElement),
  );
  expect(sent).toEqual([]);
});

test('a waiting approval is hidden by its head, under pull requests or branches', async () => {
  const asked = recording();
  draw([], [], [], {
    ...asked,
    pulls: [pull(128)],
    branches: [waitingBranch()],
  });

  await openMenu(
    'More actions for waiting approval on demo-org/gadget-api#128',
  );
  expect(menuItems()).toContain('Hide all 2 waiting approvals');
  await pick('Hide this');

  expect(asked.hid[0]?.[0]).toEqual([
    {
      kind: 'approval',
      forge: 'github',
      fullName: 'demo-org/gadget-api',
      id: 'pr:128@abc1234def5678',
    },
  ]);
});

test('a line about a pull request shows its CI pill, and opens its checks', async () => {
  const onchecks = vi.fn();
  const asked = pull(128);
  const mentioned = pull(7, [], { ci: 'failure' });
  const el = draw([], [], [], {
    pulls: [asked, mentioned],
    branches: [waitingBranch()],
    onchecks,
    notifications: [
      {
        forge: 'github',
        fullName: 'demo-org/gadget-api',
        number: 7,
        kind: 'mention',
        isPullRequest: true,
        title: 'Tidy up',
        hideId: 'n7',
        at: new Date().toISOString(),
        url: 'https://forge.example/demo-org/gadget-api/pull/7',
      },
      {
        forge: 'github',
        fullName: 'demo-org/unknown',
        number: 1,
        kind: 'mention',
        isPullRequest: true,
        title: 'Elsewhere',
        hideId: 'n1',
        at: new Date().toISOString(),
        url: 'https://forge.example/demo-org/unknown/pull/1',
      },
    ] as ForgeNotification[],
  });

  const pills = [...el.querySelectorAll('li')].map(
    (li) => flat(li.querySelector('.ci-pill .ci-word')) ?? '',
  );
  expect(pills).toEqual(['Passed', '', 'Failed', '']);

  expect(el.querySelector('.needs-you-ci-branch')).toBeNull();
  const mention = el.querySelectorAll('li .ci-pill')[1] as HTMLElement;
  expect(flat(mention)).not.toContain('CI status');

  await userEvent.click(mention);
  expect(onchecks).toHaveBeenCalledWith(
    { pull: mentioned },
    expect.any(HTMLElement),
  );
});

const deploying = (
  runId = 77,
  over: Record<string, unknown> = {},
  hideId = `deployment:${runId}@abc1234def5678`,
) => ({
  hideId,
  runs: [
    {
      ...held('Release', runId, true),
      environments: ['production'],
      tag: 'v1.4.0',
      ...over,
    },
  ],
});
const released = (deploymentApprovals = [deploying()]) =>
  ({
    forge: 'github',
    fullName: 'demo-org/widget-ui',
    branch: 'main',
    url: 'https://forge.example/demo-org/widget-ui',
    deploymentApprovals,
  }) as unknown as NonNullable<NonNullable<Extra>['branches']>[number];

test('a waiting deployment is a line naming its environment and repository', () => {
  const el = draw([], [], [], { branches: [released()] });

  expect(titles(el)).toEqual([
    'Deployment waiting for approval on production of demo-org/widget-ui (v1.4.0).',
  ]);
  expect(line(el)).toContain('Release. 2h ago');
  expect(flat(el.querySelector('h1'))).toBe('Needs you 1');
});

test('approving a waiting deployment sends its run without a number', async () => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
  ]);
  const sent = answering();
  const el = draw([], [], [], { branches: [released()] });

  await button(/^Approve Release on production of demo-org\/widget-ui/).click();
  expect(flat(el.querySelector('.needs-you-ask'))).toContain(
    'Approve Release? It deploys to every environment that’s waiting for you.',
  );
  await sayYes(/^Yes, approve run/);

  await expect.poll(() => titles(el)).toEqual([]);
  expect(sent).toEqual([
    {
      forge: 'github',
      fullName: 'demo-org/widget-ui',
      runId: 77,
      expectedHeadSha: 'abc1234def5678',
    },
  ]);
});

test('a waiting deployment is hidden by its run, under branches', async () => {
  const asked = recording();
  draw([], [], [], { ...asked, branches: [released()] });

  await openMenu(
    'More actions for waiting approval on production of demo-org/widget-ui (v1.4.0)',
  );
  await pick('Hide this');

  expect(asked.hid[0]?.[0]).toEqual([
    {
      kind: 'approval',
      forge: 'github',
      fullName: 'demo-org/widget-ui',
      id: 'deployment:77@abc1234def5678',
    },
  ]);
});

test.each([390, 768])(
  'an approval line fits a %ipx screen, with its question open',
  async (width) => {
    await page.viewport(width, 900);
    const el = draw([], [], [], {
      pulls: [
        pull(135, [held('CI', 1), held('Deploy preview', 2, true)]),
        pull(128),
      ],
      branches: [
        waitingBranch(),
        released([
          deploying(77, {
            environments: ['staging-europe-west', 'production-europe-west'],
          }),
        ]),
      ],
    });
    await button(/^Approve CI on/).click();

    expect(el.scrollWidth).toBeLessThanOrEqual(width);
    const results = await axe.run(el, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(results.violations).toEqual([]);
  },
);

test('a failed scheduled run that can be rerun is rerun from its line', async () => {
  resetScheduledReruns();
  const post = vi
    .spyOn(window, 'fetch')
    .mockResolvedValue(new Response(null, { status: 204 }));
  const el = draw([], [], [], {
    scheduled: [
      scheduledRun('nightly.yml', { rerun: { runId: 9, available: true } }),
    ],
  });
  const button = el.querySelector<HTMLButtonElement>('.needs-you-rerun');
  expect(flat(button)).toBe('Rerun failed checks');
  expect(button?.getAttribute('aria-label')).toBe(
    'Rerun failed checks: scheduled run of nightly.yml in octo-demo/gadgets',
  );

  button?.click();
  await expect.poll(() => flat(button)).toBe('Rerun queued');
  expect(button?.getAttribute('aria-disabled')).toBe('true');
  button?.click();
  expect(post).toHaveBeenCalledTimes(1);
});

// The line of a run whose rerun the Scheduled runs tab last read as going.
const goingRow = {
  forge: 'github',
  fullName: 'octo-demo/gadgets',
  workflow: 'nightly.yml',
  rerun: { runId: 9, available: true },
  lastRun: { id: 9, status: 'running' },
} as Parameters<typeof noteScheduledRuns>[0][number];

test('a rerun the Scheduled runs tab reads as going reads queued here too', () => {
  resetScheduledReruns();
  noteScheduledRuns([goingRow]);
  const run = scheduledRun('nightly.yml', {
    rerun: { runId: 9, available: true },
  });
  const el = draw([], [], [], { scheduled: [run] });
  const button = el.querySelector('.needs-you-rerun');
  expect(flat(button)).toBe('Rerun queued');
  expect(button?.getAttribute('aria-disabled')).toBe('true');
});

test('a failure newer than that reading can be rerun', () => {
  resetScheduledReruns();
  noteScheduledRuns([goingRow]);
  const run = scheduledRun('nightly.yml', {
    rerun: { runId: 9, available: true },
    at: new Date(Date.now() + 1000).toISOString(),
  });
  const el = draw([], [], [], { scheduled: [run] });
  expect(flat(el.querySelector('.needs-you-rerun'))).toBe(
    'Rerun failed checks',
  );
});

test('a refused rerun says why on the line', async () => {
  resetScheduledReruns();
  vi.spyOn(window, 'fetch').mockResolvedValue(
    Response.json(
      { code: 'permission', message: 'No permission.' },
      { status: 403 },
    ),
  );
  const el = draw([], [], [], {
    scheduled: [
      scheduledRun('nightly.yml', { rerun: { runId: 9, available: true } }),
    ],
  });
  el.querySelector<HTMLButtonElement>('.needs-you-rerun')?.click();

  await expect
    .poll(() => flat(el.querySelector('li')))
    .toContain('refused the rerun. No permission.');
  expect(el.querySelector('.needs-you-rerun')).toBeNull();
});

test('a run that can’t be rerun has no button and says why', () => {
  const el = draw([], [], [], {
    scheduled: [
      scheduledRun('nightly.yml', {
        rerun: {
          runId: 9,
          available: false,
          reason: 'The workflow is turned off.',
        },
      }),
    ],
  });
  expect(el.querySelector('.needs-you-rerun')).toBeNull();
  expect(flat(el.querySelector('li'))).toContain('The workflow is turned off.');
});

// A default branch as the page holds it, with the pipeline it stands at.
const branchAt = (
  name: string,
  status: MainBranch['status'],
  over: Record<string, unknown> = {},
) =>
  ({
    forge: 'github',
    fullName: `demo-org/${name}`,
    branch: 'main',
    url: `https://forge.example/demo-org/${name}`,
    status,
    checks: {
      passed: status === 'passed' ? 3 : 1,
      running: status === 'running' ? 2 : 0,
      waiting: 0,
      failed: status === 'failed' ? 1 : 0,
    },
    failingJobs: [],
    ...over,
  }) as unknown as MainBranch;
const failedDeploy = (name: string): FailedDeployment => ({
  forge: 'github',
  fullName: `demo-org/${name}`,
  environment: 'production',
  version: 'v1.4.0',
  stillOn: null,
  at: null,
  url: null,
});
const pillWords = (el: Element) =>
  [...el.querySelectorAll('li')].map(
    (li) => flat(li.querySelector('.ci-pill .ci-word')) ?? '',
  );

test("a line about a default branch shows that branch's CI pill, and opens its checks", async () => {
  const onchecks = vi.fn();
  const waiting = {
    ...waitingBranch(),
    ...branchAt('widget-ui', 'awaiting_approval'),
  };
  const deploying = branchAt('going', 'running');
  const el = draw([], [], [], {
    branches: [
      waiting,
      deploying,
      branchAt('passing', 'passed'),
      branchAt('broken', 'failed'),
      branchAt('stopped', 'cancelled'),
    ],
    deployments: ['going', 'passing', 'broken', 'stopped'].map(failedDeploy),
    onchecks,
  });

  expect(pillWords(el)).toEqual([
    'Running',
    'Passed',
    'Failed',
    'Cancelled',
    'Approval',
  ]);

  await userEvent.click(el.querySelectorAll('li .ci-pill')[0] as HTMLElement);
  expect(onchecks).toHaveBeenCalledWith(
    { branch: deploying },
    expect.any(HTMLElement),
  );
});

test("a default branch's pill says whose state it is", async () => {
  const el = draw([], [], [], {
    branches: [branchAt('passing', 'passed', { branch: 'trunk' })],
    deployments: [failedDeploy('passing')],
    onchecks: vi.fn(),
  });

  await expect
    .element(el.querySelector('.needs-you-ci-branch') as HTMLElement)
    .toBeVisible();
  expect(flat(el.querySelector('.needs-you-ci-branch'))).toBe('trunk');
  await expect
    .element(button(/^Passed .*CI status of the trunk branch/))
    .toBeVisible();
});

test('scheduled and turned-off schedule lines show the branch pill too', () => {
  answerWorkflows(false);
  const el = draw([], [], [], {
    branches: [
      branchAt('nightly', 'running'),
      branchAt('backups', 'passed'),
      branchAt('quiet', 'failed'),
    ],
    scheduled: [scheduledRun('nightly.yml', { fullName: 'demo-org/nightly' })],
    missed: [missedRun({ forge: 'github', fullName: 'demo-org/backups' })],
    inactive: [inactiveSchedule({ fullName: 'demo-org/quiet' })],
  });

  expect(pillWords(el)).toEqual(['Running', 'Passed', 'Failed']);
});

test('a line with no pipeline behind it has no CI pill', () => {
  const el = draw([alert(1, { fullName: 'demo-org/busy' })], [], [], {
    runners: [runner('box', { fullName: 'demo-org/busy' })],
    branches: [branchAt('busy', 'running'), branchAt('bare', 'none')],
    deployments: [failedDeploy('bare'), failedDeploy('unlisted')],
  });

  expect(el.querySelectorAll('li')).toHaveLength(4);
  expect(el.querySelector('.ci-pill')).toBeNull();
});

test('a branch line with its pill fits a phone, with no axe findings', async () => {
  await page.viewport(390, 800);
  const el = draw([], [], [], {
    branches: [
      branchAt('a-repository-with-a-long-name', 'running', {
        branch: 'release/a-very-long-branch-name-that-has-no-end-in-sight',
      }),
    ],
    deployments: [failedDeploy('a-repository-with-a-long-name')],
    onchecks: vi.fn(),
  });

  await expect.element(button(/Running/)).toBeVisible();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  expect((await axe.run(el)).violations).toEqual([]);
});

test('a short branch name stays on one line on a 320px phone', async () => {
  await page.viewport(320, 800);
  const el = draw([], [], [], {
    branches: [branchAt('widget-ui', 'running', { branch: 'develop' })],
    deployments: [failedDeploy('widget-ui')],
    onchecks: vi.fn(),
  });

  await expect.element(button(/Running/)).toBeVisible();
  const name = el.querySelector('.needs-you-ci-branch') as HTMLElement;
  expect(name.getClientRects()).toHaveLength(1);
  expect(name.getBoundingClientRect().height).toBeLessThan(30);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
});

// The lines with the most buttons: each must leave its words room beside them.
test.each([390, 481, 600, 735, 768, 900, 1023, 1024])(
  'failed and missed scheduled run lines with a pill keep their words readable at %ipx',
  async (width) => {
    answerWorkflows(true);
    await page.viewport(width, 900);
    const el = draw([], [], [], {
      branches: [
        branchAt('nightly-reconciliation', 'running', {
          branch: 'release/next-major-version-long',
        }),
        branchAt('backups', 'passed'),
      ],
      scheduled: [
        scheduledRun('nightly.yml', {
          fullName: 'demo-org/nightly-reconciliation',
          rerun: { runId: 9, available: true },
          hideId: 'scheduled-nightly',
        }),
      ],
      missed: [
        missedRun({
          forge: 'github',
          fullName: 'demo-org/backups',
          lastRunUrl: 'https://forge.example/demo-org/backups/actions/runs/1',
        }),
      ],
      onhide: async () => true,
      onchecks: vi.fn(),
    });

    await expect.element(runButton()).toBeVisible();
    const lines = [...el.querySelectorAll('li')];
    expect(lines).toHaveLength(2);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    for (const li of lines) {
      const words = li.querySelector('p') as HTMLElement;
      expect(words.getBoundingClientRect().width).toBeGreaterThanOrEqual(200);
      expect(words.scrollWidth).toBeLessThanOrEqual(words.clientWidth);
    }
  },
);
