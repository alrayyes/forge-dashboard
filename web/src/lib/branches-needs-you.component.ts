import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import { resetForgeCapabilities } from './forges.js';
import { teachShippedForges } from './forges-fixture.js';

// The Main branches page puts "Needs you" above the branches: read with the
// page, and read again whenever the stream may have missed a change. No server
// behind it.

const realFetch = window.fetch;

const branch = {
  forge: 'github',
  fullName: 'acme/target',
  url: 'https://example.test/acme/target',
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'somebody',
    committedAt: new Date().toISOString(),
  },
  failingJobs: [],
  finishedAt: null,
  durationSeconds: null,
  runUrl: '',
  staleSince: null,
};

const alert = {
  forge: 'github',
  fullName: 'acme/target',
  number: 7,
  secretType: 'Example API Token',
  validity: 'active',
  createdAt: new Date().toISOString(),
  url: 'https://example.test/acme/target/alerts/7',
};

const vulnerabilityReport = {
  forge: 'github',
  fullName: 'acme/target',
  id: 'GHSA-aaaa-bbbb-cccc',
  title: 'A title only the dialog may show',
  severity: 'high',
  createdAt: new Date().toISOString(),
  url: 'https://example.test/acme/target/security/advisories/1',
};

const offlineRunner = {
  forge: 'github',
  fullName: 'acme/target',
  name: 'demo-runner-1',
  noRunnerOnline: true,
  offlineSince: new Date().toISOString(),
  url: 'https://example.test/acme/target/settings/actions/runners',
};

const accessToken = {
  forge: 'github',
  organization: 'demo-org',
  name: 'release-bot',
  owner: 'demo-user',
  expiresAt: new Date(Date.now() + 3 * 86_400_000 - 3600_000).toISOString(),
  expired: false,
  url: 'https://forge.example.test/organizations/demo-org/tokens',
};

let tokens: (typeof accessToken)[] = [];
let runners: (typeof offlineRunner)[] = [];
let asked: [string, unknown][] = [];
let rows: (typeof branch)[] = [branch];
let alerts: (typeof alert & { hideId?: string; hidden?: boolean })[] = [];
let reports: (typeof vulnerabilityReport)[] = [];
let mirrors: unknown[] = [];
let notices: Record<string, unknown>[] = [];
let noticeStatus = 200;

const notice = (over: Record<string, unknown> = {}) => ({
  forge: 'forgejo',
  fullName: 'demo-org/infra',
  number: 97,
  title: 'Update terraform to v1.12.3',
  url: 'https://forge.example.test/demo-org/infra/pulls/97',
  kind: 'mention',
  isPullRequest: true,
  at: new Date().toISOString(),
  ...over,
});

// Hiding or restoring, as the server answers it.
function answerHide(url: string, init?: RequestInit) {
  asked.push([url, JSON.parse(String(init?.body))]);
  const hidden = url.endsWith('/hide');
  alerts = alerts.map((a) => ({ ...a, hidden }));
  notices = notices.map((n) => ({ ...n, hidden }));
  return new Response(null, { status: 204 });
}

// What each read of the page answers with, as things stand.
const reads: Record<string, () => Response> = {
  '/api/v1/secret-alerts': () => Response.json({ alerts }),
  '/api/v1/push-mirrors': () => Response.json({ mirrors }),
  '/api/v1/forge-notifications': () =>
    Response.json(
      { forgejo: 'on', notifications: notices },
      { status: noticeStatus },
    ),
  '/api/v1/offline-runners': () => Response.json({ runners }),
  '/api/v1/expiring-access-tokens': () => Response.json({ tokens }),
  '/api/v1/vulnerability-reports': () => Response.json({ reports }),
  '/api/v1/main-branches': () =>
    Response.json({
      generatedAt: new Date().toISOString(),
      forges: [],
      branches: rows,
    }),
};

beforeEach(async () => {
  teachShippedForges();
  await page.viewport(1280, 844);
  alerts = [alert];
  reports = [];
  mirrors = [];
  notices = [];
  noticeStatus = 200;
  runners = [];
  tokens = [];
  rows = [branch];
  asked = [];
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/api/v1/needs-you/'))
      return Promise.resolve(answerHide(url, init));
    const found = Object.entries(reads).find(([path]) => url.includes(path));
    if (found) return Promise.resolve(found[1]());
    return Promise.resolve(new Response('{}', { status: 404 }));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  localStorage.clear();
});

test('a leaked secret is above the branches, and nothing says all is well', async () => {
  await render(Branches);

  await expect
    .element(page.getByRole('heading', { name: /Needs you/ }))
    .toBeVisible();
  await expect
    .element(page.getByText('Leaked secret in acme/target.'))
    .toBeVisible();
  await expect
    .poll(() => page.getByTestId('main-branch-row').query())
    .not.toBeNull();
  expect(page.getByTestId('all-green').query()).toBeNull();
});

test('an alert closed while the tab was away is gone when it is shown again', async () => {
  await render(Branches);
  await expect
    .element(page.getByRole('heading', { name: /Needs you/ }))
    .toBeVisible();

  alerts = [];
  document.dispatchEvent(new Event('visibilitychange'));

  await expect.element(page.getByTestId('all-green')).toBeVisible();
  expect(page.getByRole('heading', { name: /Needs you/ }).query()).toBeNull();
});

test('a report alone is above the branches, and nothing says all is well', async () => {
  alerts = [];
  reports = [vulnerabilityReport];
  await render(Branches);

  await expect
    .element(page.getByText('New vulnerability report for acme/target.'))
    .toBeVisible();
  expect(page.getByText('only the dialog').query()).toBeNull();
  await expect
    .poll(() => page.getByTestId('main-branch-row').query())
    .not.toBeNull();
  expect(page.getByTestId('all-green').query()).toBeNull();
});

test('an offline runner alone is above the branches, and nothing says all is well', async () => {
  alerts = [];
  runners = [offlineRunner];
  await render(Branches);

  await expect
    .element(page.getByText('Runner “demo-runner-1” is offline.'))
    .toBeVisible();
  await expect
    .poll(() => page.getByTestId('main-branch-row').query())
    .not.toBeNull();
  expect(page.getByTestId('all-green').query()).toBeNull();
});

test('a token running out alone is above the branches, and goes when renewed', async () => {
  alerts = [];
  tokens = [accessToken];
  await render(Branches);

  await expect
    .element(page.getByText('Access token “release-bot” expires in 3 days.'))
    .toBeVisible();
  await expect
    .poll(() => page.getByTestId('main-branch-row').query())
    .not.toBeNull();
  expect(page.getByTestId('all-green').query()).toBeNull();

  tokens = [];
  document.dispatchEvent(new Event('visibilitychange'));

  await expect.element(page.getByTestId('all-green')).toBeVisible();
});

test('a token coming into its window shows up on a page left open', async () => {
  alerts = [];
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  try {
    await render(Branches);
    await expect
      .poll(() => page.getByTestId('main-branch-row').query())
      .not.toBeNull();

    tokens = [accessToken];
    await vi.advanceTimersByTimeAsync(600_000);
    await expect
      .element(page.getByText('Access token “release-bot”', { exact: false }))
      .toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

test('a queued run says it waits when no runner is online, in the line and the row', async () => {
  alerts = [];
  runners = [offlineRunner];
  rows = [
    {
      ...branch,
      status: 'running',
      queuedOnly: true,
      checks: { passed: 0, running: 0, waiting: 2, failed: 0 },
    } as typeof branch,
  ];
  await render(Branches);

  await expect
    .poll(() => document.body.textContent?.replace(/\s+/g, ' '))
    .toContain('is offline. 1 run is waiting for it. Seen offline');
  await expect
    .element(
      page.getByText('No runner is online to take this run.', { exact: false }),
    )
    .toBeVisible();
  const row = page.getByTestId('main-branch-row');
  await expect
    .poll(() => row.element().textContent?.replace(/\s+/g, ' '))
    .toContain('committed just now');
  expect(row.element().textContent).not.toContain('Running');
});

test('a running branch is not said to wait while a runner is online', async () => {
  alerts = [];
  runners = [{ ...offlineRunner, noRunnerOnline: false }];
  rows = [
    {
      ...branch,
      status: 'running',
      queuedOnly: true,
      checks: { passed: 0, running: 0, waiting: 2, failed: 0 },
    } as typeof branch,
  ];
  await render(Branches);

  await expect
    .element(page.getByText('Runner “demo-runner-1” is offline.'))
    .toBeVisible();
  expect(page.getByText('waiting for it').query()).toBeNull();
  expect(
    page.getByText('No runner is online to take this run.').query(),
  ).toBeNull();
});

test('an offline runner shows up on a page left open, and goes when it returns', async () => {
  alerts = [];
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  try {
    await render(Branches);
    await expect
      .poll(() => page.getByTestId('main-branch-row').query())
      .not.toBeNull();
    expect(
      page.getByText('Runner “demo-runner-1” is offline.').query(),
    ).toBeNull();

    runners = [offlineRunner];
    await vi.advanceTimersByTimeAsync(60_000);
    await expect
      .element(page.getByText('Runner “demo-runner-1” is offline.'))
      .toBeVisible();

    runners = [];
    await vi.advanceTimersByTimeAsync(60_000);
    await expect
      .poll(() => page.getByText('Runner “demo-runner-1” is offline.').query())
      .toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test('a failing push mirror alone is above the branches, and nothing says all is well', async () => {
  alerts = [];
  mirrors = [
    {
      forge: 'forgejo',
      fullName: 'demo-lab/infra',
      host: 'mirror.example.net',
      error: 'Authentication failed.',
      failingSince: new Date().toISOString(),
      mirrors: 1,
    },
  ];
  await render(Branches);

  await expect
    .element(
      page.getByText(
        'Push mirror of demo-lab/infra to mirror.example.net is failing.',
      ),
    )
    .toBeVisible();
  await expect
    .poll(() => page.getByTestId('main-branch-row').query())
    .not.toBeNull();
  expect(page.getByTestId('all-green').query()).toBeNull();
});

test('a repository with a leaked secret gets one pill that opens the security alerts', async () => {
  await render(Branches);

  const pill = page.getByTestId('main-branch-secrets');
  await expect.element(pill).toBeVisible();
  await expect
    .poll(() => pill.element().textContent?.trim())
    .toBe('1 leaked secret');
  // A boxed pill that acts carries no underline (#8613).
  expect(getComputedStyle(pill.element()).textDecorationLine).toBe('none');

  await pill.click();
  await expect
    .element(page.getByRole('heading', { name: 'Security alerts' }))
    .toBeVisible();
  await expect.element(page.getByTestId('secret-alert-row')).toBeVisible();
});

test('hiding a leaked secret changes the card alone: the row keeps its pill', async () => {
  alerts = [{ ...alert, hideId: '7' }];
  await render(Branches);

  await page
    .getByRole('button', {
      name: 'More actions for leaked secret in acme/target',
    })
    .click();
  await page.getByRole('menuitem', { name: 'Hide this' }).click();

  await expect
    .element(page.getByRole('button', { name: '1 hidden' }))
    .toBeVisible();
  expect(asked).toEqual([
    [
      '/api/v1/needs-you/hide',
      {
        items: [
          {
            kind: 'secretAlert',
            forge: 'github',
            fullName: 'acme/target',
            id: '7',
          },
        ],
      },
    ],
  ]);
  await expect
    .element(page.getByTestId('main-branch-secrets'))
    .toHaveTextContent('1 leaked secret');
  expect(page.getByTestId('all-green').query()).toBeNull();
});

test('a failed scheduled run alone is above the branches, and nothing says all is well', async () => {
  alerts = [];
  rows = [
    {
      ...branch,
      scheduledFailures: [
        {
          workflow: 'nightly.yml',
          url: 'https://example.test/acme/target/actions/runs/9',
          commit: 'd98f3c2',
          finishedAt: new Date().toISOString(),
          hideId: 'nightly-1',
        },
      ],
    } as typeof branch,
  ];
  await render(Branches);

  await expect
    .element(
      page.getByText('Scheduled run of nightly.yml failed for acme/target.'),
    )
    .toBeVisible();
  expect(page.getByTestId('all-green').query()).toBeNull();
});

// Forge notifications that need the account (#8763).

const PEOPLE = [
  notice(),
  notice({
    fullName: 'demo-org/docs',
    number: 64,
    title: 'The backup page names the old server',
    kind: 'assigned',
    isPullRequest: false,
    url: 'https://forge.example.test/demo-org/docs/issues/64',
  }),
  notice({
    fullName: 'demo-org/docs',
    number: 66,
    title: 'Describe how to restore a backup',
    kind: 'reviewRequest',
    url: 'https://forge.example.test/demo-org/docs/pulls/66',
  }),
];
const section = () => document.querySelector('.needs-you') as HTMLElement;
const lineTexts = () =>
  [...section().querySelectorAll('li')].map((li) =>
    li.textContent?.replace(/\s+/g, ' ').trim(),
  );

test('each notification says why it needs you, links to it and keeps the board from all green', async () => {
  alerts = [];
  notices = PEOPLE;
  await render(Branches);

  await expect
    .element(page.getByRole('heading', { name: /Needs you 3/ }))
    .toBeVisible();
  expect(lineTexts()).toEqual([
    expect.stringContaining(
      'You were mentioned in demo-org/infra#97. Update terraform to v1.12.3',
    ),
    expect.stringContaining(
      'You’re assigned to demo-org/docs#64. The backup page names the old server',
    ),
    expect.stringContaining(
      'Your review is requested on demo-org/docs#66. Describe how to restore a backup',
    ),
  ]);
  const open = page.getByRole('link', { name: 'Open demo-org/infra#97' });
  await expect
    .element(open)
    .toHaveAttribute(
      'href',
      'https://forge.example.test/demo-org/infra/pulls/97',
    );
  expect(page.getByTestId('all-green').query()).toBeNull();
  expect(section().classList.contains('needs-you-people')).toBe(true);
});

test('a notification comes after every other line, and the card stays red', async () => {
  notices = [notice()];
  await render(Branches);

  await expect
    .element(page.getByRole('heading', { name: /Needs you 2/ }))
    .toBeVisible();
  expect(lineTexts()[0]).toContain('Leaked secret');
  expect(lineTexts()[1]).toContain('You were mentioned');
  expect(section().classList.contains('needs-you-people')).toBe(false);
});

test('a notification can be hidden', async () => {
  alerts = [];
  notices = [notice({ hideId: 'n-1' })];
  await render(Branches);

  await page
    .getByRole('button', { name: /More actions for .*demo-org\/infra#97/ })
    .click();
  await page.getByRole('menuitem', { name: 'Hide this', exact: true }).click();

  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]?.[0]).toContain('/api/v1/needs-you/hide');
  expect(asked[0]?.[1]).toMatchObject({
    items: [
      {
        kind: 'notification',
        forge: 'forgejo',
        fullName: 'demo-org/infra',
        id: 'n-1',
      },
    ],
  });
});

test('a notification read on the forge is gone when the page is shown again', async () => {
  alerts = [];
  notices = [notice()];
  await render(Branches);
  await expect
    .element(page.getByText('You were mentioned in demo-org/infra#97.'))
    .toBeVisible();

  notices = [];
  document.dispatchEvent(new Event('visibilitychange'));

  await expect.element(page.getByTestId('all-green')).toBeVisible();
});
