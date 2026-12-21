import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import {
  NeedsYou,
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

function draw(
  alerts: SecretAlert[],
  reports: VulnerabilityReport[] = [],
  mirrors: PushMirror[] = [],
  onSync?: (fullName: string) => Promise<PushMirrorSyncResult>,
) {
  const el = document.body.appendChild(document.createElement('main'));
  mounted.push(
    mount(NeedsYou, {
      target: el,
      props: {
        alerts,
        reports,
        mirrors,
        onSync,
        ago: () => '2h ago',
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

for (const theme of ['light', 'dark'])
  test(`passes axe in the ${theme} theme`, async () => {
    document.documentElement.setAttribute('data-theme', theme);
    draw(
      [1, 2].map((n) => alert(n)),
      [report('a'), report('b', { severity: undefined })],
    );

    const found = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });

    expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

const flat = (el: Element) => el.textContent?.replace(/\s+/g, ' ').trim();

test('a failing mirror names the repository, the host, the error and how long', () => {
  const el = draw([], [], [mirror()]);

  expect(titles(el)).toEqual([
    'Push mirror of demo-lab/infra to mirror.example.net is failing.',
  ]);
  expect(flat(el.querySelector('li') as Element)).toContain(
    'Authentication failed. Failing for 2h.',
  );
  expect(el.querySelector('a')).toBeNull();
});

test('mirror lines come after secrets and reports', () => {
  const el = draw([alert(1)], [report('GHSA-1')], [mirror()]);

  expect(titles(el).map((t) => t?.split(' ')[0])).toEqual([
    'Leaked',
    'New',
    'Push',
  ]);
});

test('a repository with several mirrors gets one button for all of them', () => {
  const el = draw([], [], [mirror({ mirrors: 3 })]);

  expect(el.querySelector('button')?.textContent).toContain('Sync all 3 now');
});

test('Sync now says Syncing while it waits, then what came of it', async () => {
  let settle: (r: PushMirrorSyncResult) => void = () => {};
  const asked: string[] = [];
  const el = draw([], [], [mirror()], (name) => {
    asked.push(name);
    return new Promise((resolve) => {
      settle = resolve;
    });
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
  const el = draw([], [], [mirror()], async () => result);

  await page.getByRole('button', { name: /Sync now/ }).click();

  await expect.element(page.getByText(words, { exact: false })).toBeVisible();
  expect(el.querySelectorAll('li')).toHaveLength(1);
});

test('a mirror that works again leaves the card and is told of in a note', async () => {
  const el = draw([], [], [mirror()], async () => ({ result: 'worksAgain' }));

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
  const el = draw(
    [],
    [],
    [
      mirror({ failingSince: at, mirrors: 2 }),
      mirror({ failingSince: at, mirrors: 2 }),
    ],
  );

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
  const el = draw([], [], [mirror({ mirrors: 2 })]);

  for (const target of el.querySelectorAll('button')) {
    expect(target.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
});

for (const theme of ['light', 'dark'])
  test(`mirror lines and notes pass axe in the ${theme} theme`, async () => {
    document.documentElement.setAttribute('data-theme', theme);
    draw(
      [],
      [],
      [mirror(), mirror({ fullName: 'demo-lab/web', mirrors: 2 })],
      async () => ({
        result: 'worksAgain',
      }),
    );
    await page.getByRole('button', { name: /Sync now/ }).click();
    await expect.element(page.getByRole('status')).toBeVisible();

    const found = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });

    expect(found.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
