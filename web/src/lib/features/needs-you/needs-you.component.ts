import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import type { FailedDeployment } from '../../main-branches-deployed.js';
import {
  type AccessChange,
  NeedsYou,
  type OfflineRunner,
  type PushMirror,
  type PushMirrorSyncResult,
  type SecretAlert,
  type VulnerabilityReport,
} from './index.js';

// The card above the default branches that lists what needs the person.

const mounted: ReturnType<typeof mount>[] = [];

const alert = (
  number: number,
  over: Partial<SecretAlert> = {},
): SecretAlert => ({
  forge: 'github',
  fullName: `acme/repo-${number}`,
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
    waitingRuns?: (runner: OfflineRunner) => number;
    mirrors?: PushMirror[];
    onSync?: (fullName: string) => Promise<PushMirrorSyncResult>;
    ondismiss?: (id: string) => Promise<boolean>;
    onundo?: (id: string) => Promise<boolean>;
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
        access: changes,
        ago: () => '2h ago',
        ondismiss: async () => true,
        onundo: async () => true,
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
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
  await page.viewport(1280, 800);
});

test('draws nothing where nothing needs the person', () => {
  const el = draw([]);

  expect(el.textContent?.trim()).toBe('');
  expect(el.querySelector('section')).toBeNull();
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

test('keeps three lines, then shows the rest and hides them again', async () => {
  const el = draw([1, 2, 3, 4, 5].map((n) => alert(n)));
  expect(titles(el)).toHaveLength(3);

  await page.getByRole('button', { name: 'Show 2 more' }).click();
  expect(titles(el)).toHaveLength(5);

  await page.getByRole('button', { name: 'Show fewer' }).click();
  expect(titles(el)).toHaveLength(3);
});

test('keeps two lines on a phone, with a target a finger can hit', async () => {
  await page.viewport(390, 800);
  const el = draw([1, 2, 3].map((n) => alert(n)));

  expect(titles(el)).toHaveLength(2);
  await expect
    .element(page.getByRole('button', { name: 'Show 1 more' }))
    .toBeVisible();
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
  expect(el.querySelector('h2')?.textContent?.replace(/\s+/g, ' ')).toContain(
    'Needs you 2',
  );
});

test('reports alone draw the card, and fold past three lines', async () => {
  const el = draw(
    [],
    [1, 2, 3, 4].map((n) => report(`GHSA-${n}`)),
  );
  expect(titles(el)).toHaveLength(3);

  await page.getByRole('button', { name: 'Show 1 more' }).click();
  expect(titles(el)).toHaveLength(4);
});

test('an offline runner line names it, where, and how long it has been seen offline', () => {
  const el = draw([], [], [], { runners: [runner('demo-runner-1')] });

  const line = el.querySelector('li')?.textContent?.replace(/\s+/g, ' ');
  expect(titles(el)).toEqual(['Runner “demo-runner-1” is offline.']);
  expect(line).toContain('acme/widgets');
  expect(line).toContain('Seen offline for 2h.');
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
  expect(line).toContain('Seen offline for 2h.');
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
  expect(el.querySelector('h2')?.textContent?.replace(/\s+/g, ' ')).toContain(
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
  expect(el.querySelector('h2')?.textContent?.replace(/\s+/g, ' ')).toContain(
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

test('Dismiss swaps the line for a Dismissed note with Undo, and the count drops', async () => {
  const dismissed: string[] = [];
  const el = draw(
    [],
    [],
    [
      access('deployKey', { subject: 'build-server', canWrite: true }),
      access('public', { id: 'p' }),
    ],
    {
      ondismiss: async (id) => {
        dismissed.push(id);
        return true;
      },
    },
  );

  await page
    .getByRole('button', { name: /Dismiss.*deploy key.*demo-lab\/portal/ })
    .click();

  expect(dismissed).toEqual(['deployKey-1']);
  expect(el.textContent?.replace(/\s+/g, ' ')).toContain(
    'Dismissed: new deploy key on demo-lab/portal.',
  );
  expect(el.querySelector('h2')?.textContent?.replace(/\s+/g, ' ')).toContain(
    'Needs you 1',
  );
  await expect
    .element(page.getByRole('button', { name: /Undo/ }))
    .toBeVisible();
});

test('Undo brings the line back', async () => {
  const undone: string[] = [];
  const el = draw([], [], [access('public')], {
    onundo: async (id) => {
      undone.push(id);
      return true;
    },
  });
  await page.getByRole('button', { name: /Dismiss/ }).click();

  await page.getByRole('button', { name: /Undo/ }).click();

  expect(undone).toEqual(['public-1']);
  expect(titles(el)).toEqual(['demo-lab/portal is now public.']);
});

test('a dismissal the server refused puts the line back', async () => {
  const el = draw([], [], [access('public')], { ondismiss: async () => false });

  await page.getByRole('button', { name: /Dismiss/ }).click();

  await expect
    .poll(() => titles(el))
    .toEqual(['demo-lab/portal is now public.']);
});

test('the access buttons are a finger-sized target on a phone', async () => {
  await page.viewport(390, 800);
  const el = draw([], [], [access('public')]);

  for (const target of el.querySelectorAll('a, button')) {
    expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});

for (const theme of ['light', 'dark'])
  test(`access lines and the dismissed note pass axe in the ${theme} theme`, async () => {
    document.documentElement.setAttribute('data-theme', theme);
    draw(
      [],
      [],
      [
        access('public'),
        access('deployKey', { subject: 'build-server', canWrite: true }),
        access('collaborator', { subject: 'demo-friend' }),
      ],
    );
    await page.getByRole('button', { name: /Dismiss.*deploy key/ }).click();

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
      { runners: [runner('r1')] },
    );

    const found = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });

    expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

const flat = (el: Element) => el.textContent?.replace(/\s+/g, ' ').trim();

test('a failing mirror names the repository, the host, the error and how long', () => {
  const el = draw([], [], [], { mirrors: [mirror()] });

  expect(titles(el)).toEqual([
    'Push mirror of demo-lab/infra to mirror.example.net is failing.',
  ]);
  expect(flat(el.querySelector('li') as Element)).toContain(
    'Authentication failed. Failing for 2h.',
  );
  expect(el.querySelector('a')).toBeNull();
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
  expect(el.querySelector('section')).toBeNull();
  expect(el.querySelector('[role="status"]')?.textContent).toContain(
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
  await expect.element(page.getByRole('status')).toBeVisible();

  read.set('now', [mirror({ failingSince: again })]);
  flushSync();

  expect(el.querySelectorAll('li')).toHaveLength(1);
  expect(el.querySelector('[role="status"]')).toBeNull();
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
    draw([], [], [], {
      mirrors: [mirror(), mirror({ fullName: 'demo-lab/web', mirrors: 2 })],
      onSync: async () => ({ result: 'worksAgain' }),
    });
    await page.getByRole('button', { name: /Sync now/ }).click();
    await expect.element(page.getByRole('status')).toBeVisible();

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
