import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { forgeNotices } from '#lib/forge-notices.svelte.js';
import NeedsYouPage from '../routes/(app)/needs-you/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from './data/forges.js';
import { teachShippedForges } from './data/forges-fixture.js';
import {
  clearNavCounts,
  type ServerCounts,
  setNavCounts,
} from './nav-counts.svelte.js';

// The "Needs you" page reads the lists itself, and says so when one of them
// could not be read. No server behind it.

const realFetch = window.fetch;
const realEventSource = window.EventSource;
const realAddress = location.href;

const alert = {
  forge: 'github',
  fullName: 'acme/target',
  number: 7,
  secretType: 'Example API Token',
  validity: 'active',
  createdAt: new Date().toISOString(),
  url: 'https://example.test/acme/target/alerts/7',
};

const notice = {
  forge: 'forgejo',
  fullName: 'demo-org/infra',
  number: 97,
  title: 'Update the pinned version',
  url: 'https://forge.example.test/demo-org/infra/pulls/97',
  kind: 'mention',
  kinds: ['mention'],
  isPullRequest: true,
  at: new Date().toISOString(),
  hideId: 'n-1',
};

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

let rows: unknown[] = [];
let alerts: unknown[] = [];
let notices: unknown[] = [];
let runners: unknown[] = [];
let mirrors: unknown[] = [];
let tokens: unknown[] = [];
let changes: unknown[] = [];
let pulls: unknown[] = [];
let failing: string[] = [];
let held: Promise<void> | null = null;
let posted: string[] = [];
// The forges answer again once they are asked again.
let mends = false;

const reads: Record<string, () => unknown> = {
  '/api/v1/secret-alerts': () => ({ alerts }),
  '/api/v1/vulnerability-reports': () => ({ reports: [] }),
  '/api/v1/offline-runners': () => ({ runners }),
  '/api/v1/access-changes': () => ({ changes }),
  '/api/v1/push-mirrors': () => ({ mirrors }),
  '/api/v1/forge-notifications': () => ({ notifications: notices }),
  '/api/v1/expiring-access-tokens': () => ({ tokens }),
  '/api/v1/main-branches': () => ({
    generatedAt: new Date().toISOString(),
    forges: [],
    branches: rows,
  }),
  '/api/v1/dashboard?includeDrafts=true': () => ({ pullRequests: pulls }),
};

const part = {
  total: 0,
  failed: 0,
  running: 0,
  queued: 0,
  passed: 0,
  cancelled: 0,
  noChecks: 0,
  awaitingApproval: 0,
  behindBase: 0,
  inConflict: 0,
};

/** What the server says it counted, and which lists it couldn't read. */
function counted(total: number, unread: string[] = []) {
  setNavCounts(
    {
      regular: part,
      issues: { total: 0 },
      release: part,
      dependency: part,
      leakedSecrets: 0,
      needsYou: { total, urgent: total, unread },
    } as ServerCounts,
    true,
    [],
  );
}

beforeEach(async () => {
  teachShippedForges();
  await page.viewport(1280, 844);
  clearNavCounts();
  rows = [branch];
  alerts = [alert];
  notices = [];
  runners = [];
  mirrors = [];
  tokens = [];
  changes = [];
  pulls = [];
  failing = [];
  held = null;
  posted = [];
  mends = false;
  counted(1);
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (init?.method === 'POST') {
      posted.push(url);
      if (mends) failing = [];
      return new Response(null, { status: 204 });
    }
    const found = Object.entries(reads).find(([path]) => url.includes(path));
    if (!found) return new Response('{}', { status: 404 });
    await held;
    if (failing.includes(found[0])) return new Response('', { status: 500 });
    return Response.json(found[1]());
  }) as typeof fetch;
});

afterEach(() => forgeNotices.reset());
afterEach(() => {
  window.fetch = realFetch;
  window.EventSource = realEventSource;
  history.replaceState(history.state, '', realAddress);
  clearNavCounts();
  resetDashboardRead();
  resetForgeCapabilities();
  localStorage.clear();
});

const heading = () => page.getByRole('heading', { level: 1 });
const secretLine = () => page.getByText('Leaked secret in acme/target.');

test('the lines are listed under the one heading of the page', async () => {
  notices = [notice];
  counted(2);
  await render(NeedsYouPage);

  await expect.element(secretLine()).toBeVisible();
  await expect.element(heading()).toHaveTextContent('Needs you 2');
  await expect
    .element(page.getByText('You were mentioned in demo-org/infra#97.'))
    .toBeVisible();
});

test("a draft's waiting approval is a line here", async () => {
  alerts = [];
  pulls = [
    {
      forge: 'github',
      repo: 'acme/target',
      number: 12,
      title: 'Try the new runner',
      url: 'https://example.test/acme/target/pull/12',
      draft: true,
      approval: {
        hideId: 'a-1',
        runs: [
          {
            runId: 31,
            name: 'ci',
            url: 'https://example.test/acme/target/actions/runs/31',
            headSha: 'd98f3c2',
            headOwner: 'somebody',
            deployment: false,
          },
        ],
      },
    },
  ];
  await render(NeedsYouPage);

  await expect
    .element(page.getByRole('button', { name: /^Approve/ }))
    .toBeVisible();
});

test('a waiting deployment alone is a line here', async () => {
  alerts = [];
  rows = [
    {
      ...branch,
      deploymentApprovals: [
        {
          hideId: 'deployment:31@d98f3c2',
          runs: [
            {
              runId: 31,
              name: 'Release',
              url: 'https://example.test/acme/target/actions/runs/31',
              headSha: 'd98f3c2',
              headOwner: 'acme',
              deployment: true,
              environments: ['production'],
            },
          ],
        },
      ],
    },
  ];
  await render(NeedsYouPage);

  await expect
    .element(
      page.getByText(
        'Deployment waiting for approval on production of acme/target.',
      ),
    )
    .toBeVisible();
});

test('a failed scheduled run of a default branch is a line here', async () => {
  alerts = [];
  rows = [
    {
      ...branch,
      scheduledFailures: [
        {
          workflow: 'nightly.yml',
          name: 'Nightly tests',
          url: 'https://example.test/acme/target/actions/runs/9',
          commit: 'd98f3c2',
          finishedAt: new Date().toISOString(),
          hideId: 'nightly-1',
        },
      ],
    },
  ];
  await render(NeedsYouPage);

  await expect
    .element(
      page.getByText(
        'Scheduled run of “Nightly tests” failed for acme/target.',
      ),
    )
    .toBeVisible();
});

test('a missed scheduled run of a default branch is a line here', async () => {
  alerts = [];
  rows = [
    {
      ...branch,
      missedSchedules: [
        {
          workflow: 'backups.yml',
          name: 'Check the backups',
          url: 'https://example.test/acme/target/actions?workflow=backups.yml',
          state: 'unknown',
          lastRunAt: null,
          firstDueAt: new Date().toISOString(),
          dueCount: 1,
          hideId: 'missed-1',
          runByHand: { available: false },
        },
      ],
    },
  ];
  await render(NeedsYouPage);

  await expect
    .element(
      page.getByText(
        'Scheduled run of “Check the backups” missed for acme/target.',
      ),
    )
    .toBeVisible();
});

test('a schedule turned off on a default branch is a line here', async () => {
  alerts = [];
  rows = [
    {
      ...branch,
      inactiveSchedules: [
        {
          workflow: 'links.yml',
          name: 'Check for broken links',
          url: 'https://example.test/acme/target/actions/workflows/links.yml',
          hideId: 'inactive-1',
        },
      ],
    },
  ];
  await render(NeedsYouPage);

  await expect
    .element(
      page.getByText(
        /“Check for broken links” turned off by github for acme\/target\./i,
      ),
    )
    .toBeVisible();
});

test('while the lists are read there is a heading and nothing claims all is well', async () => {
  let release = () => {};
  held = new Promise((done) => (release = done));
  alerts = [];
  await render(NeedsYouPage);

  await expect.element(heading()).toHaveTextContent('Needs you');
  await expect
    .element(page.getByText('Loading what needs you'))
    .toBeInTheDocument();
  expect(
    page.getByText('Nothing needs you', { exact: false }).query(),
  ).toBeNull();

  release();
  await expect
    .element(page.getByText('Nothing needs you right now.', { exact: false }))
    .toBeVisible();
});

test('a list the server could not read is named', async () => {
  counted(1, ['offline-runners']);
  await render(NeedsYouPage);

  await expect
    .element(
      page.getByText('Couldn’t check for offline runners.', { exact: false }),
    )
    .toBeVisible();
});

test('a list this page could not read is named, and is not taken for empty', async () => {
  alerts = [];
  failing = ['/api/v1/secret-alerts'];
  await render(NeedsYouPage);

  await expect
    .element(page.getByText('Couldn’t check for leaked secrets.'))
    .toBeVisible();
  expect(
    page.getByText('Nothing needs you', { exact: false }).query(),
  ).toBeNull();
});

test('with no count and a failed dashboard read, empty lists are not "nothing"', async () => {
  alerts = [];
  rows = [];
  clearNavCounts();
  settleDashboardRead(null, 500, 'The backend answered with an error (500).');
  await render(NeedsYouPage);

  await expect
    .element(page.getByRole('button', { name: 'Retry' }))
    .toBeVisible();
  expect(
    page.getByText('Nothing needs you', { exact: false }).query(),
  ).toBeNull();
});

test('nothing read at all is a failure with a Retry that asks the forges again', async () => {
  failing = Object.keys(reads);
  await render(NeedsYouPage);

  await expect
    .element(page.getByText('The backend answered with an error (500).'))
    .toBeVisible();
  await expect.element(heading()).toHaveTextContent('Needs you');

  mends = true;
  await page.getByRole('button', { name: 'Retry' }).click();

  await expect.element(secretLine()).toBeVisible();
  expect(posted).toEqual(['/api/v1/needs-you/refresh']);
});

test('Retry beside an unread list asks again, and the warning goes', async () => {
  failing = ['/api/v1/push-mirrors'];
  await render(NeedsYouPage);
  await expect
    .element(
      page.getByText('Couldn’t check for push mirrors.', { exact: false }),
    )
    .toBeVisible();

  mends = true;
  await page.getByRole('button', { name: 'Retry' }).click();

  await expect
    .poll(() => page.getByText('Couldn’t check', { exact: false }).query())
    .toBeNull();
  expect(posted).toEqual(['/api/v1/needs-you/refresh']);
});

test('a tapped notification takes the focus to its line, once', async () => {
  notices = [notice];
  history.replaceState(
    history.state,
    '',
    '?notice=forgejo%3Ademo-org%2Finfra%2397',
  );
  await render(NeedsYouPage);

  await expect
    .poll(() => document.activeElement?.textContent)
    .toContain('demo-org/infra#97');
  expect(new URLSearchParams(location.search).get('notice')).toBeNull();
});

test('a tapped access notice takes the focus to its line, once', async () => {
  changes = [
    {
      id: 'public-9',
      hideId: 'public-9',
      forge: 'github',
      fullName: 'demo-lab/asked',
      kind: 'public',
      at: new Date().toISOString(),
      url: 'https://forge.example.test/demo-lab/asked/settings',
    },
  ];
  history.replaceState(history.state, '', '?access=public-9');
  await render(NeedsYouPage);

  await expect
    .poll(() => document.activeElement?.textContent)
    .toContain('demo-lab/asked');
  expect(document.activeElement?.tagName).toBe('LI');
  expect(new URLSearchParams(location.search).get('access')).toBeNull();
});

test('a line can be hidden, and the lists are read again', async () => {
  alerts = [];
  notices = [notice];
  await render(NeedsYouPage);

  await page
    .getByRole('button', { name: /More actions for .*demo-org\/infra#97/ })
    .click();
  notices = [];
  await page.getByRole('menuitem', { name: 'Hide this', exact: true }).click();

  await expect
    .element(page.getByText('Nothing needs you right now.', { exact: false }))
    .toBeVisible();
  expect(posted).toEqual(['/api/v1/needs-you/hide']);
});

test('an offline runner shows up on a page left open', async () => {
  alerts = [];
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  try {
    await render(NeedsYouPage);
    await expect
      .element(page.getByText('Nothing needs you right now.', { exact: false }))
      .toBeVisible();

    runners = [
      {
        forge: 'github',
        fullName: 'acme/target',
        name: 'demo-runner-1',
        noRunnerOnline: true,
        offlineSince: new Date().toISOString(),
        url: 'https://example.test/acme/target/settings/actions/runners',
      },
    ];
    await vi.advanceTimersByTimeAsync(60_000);
    await expect
      .element(page.getByText('Runner “demo-runner-1” is offline.'))
      .toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

const accessToken = {
  forge: 'github',
  organization: 'demo-org',
  hideId: '1:2026-12-29',
  name: 'release-bot',
  owner: 'demo-user',
  expiresAt: new Date(Date.now() + 3 * 86_400_000 - 3600_000).toISOString(),
  expired: false,
  url: 'https://forge.example.test/organizations/demo-org/tokens',
};

test('a token coming into its window shows up on a page left open', async () => {
  alerts = [];
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  try {
    await render(NeedsYouPage);
    await expect
      .element(page.getByText('Nothing needs you right now.', { exact: false }))
      .toBeVisible();

    tokens = [accessToken];
    await vi.advanceTimersByTimeAsync(600_000);
    await expect
      .element(page.getByText('Access token “release-bot”', { exact: false }))
      .toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

test('a token list this page could not read is named', async () => {
  failing = ['/api/v1/expiring-access-tokens'];
  await render(NeedsYouPage);

  await expect
    .element(
      page.getByText('Couldn’t check for expiring access tokens.', {
        exact: false,
      }),
    )
    .toBeVisible();
});

test('an alert closed while the tab was away is gone when it is shown again', async () => {
  await render(NeedsYouPage);
  await expect.element(secretLine()).toBeVisible();

  alerts = [];
  document.dispatchEvent(new Event('visibilitychange'));

  await expect.poll(() => secretLine().query()).toBeNull();
});

test.each([
  [
    'notification',
    '?notice=forgejo%3Ademo-org%2Finfra%2397',
    () => (notices = [notice]),
    'demo-org/infra#97',
  ],
  [
    'access change',
    '?access=public-9',
    () =>
      (changes = [
        {
          id: 'public-9',
          hideId: 'public-9',
          forge: 'github',
          fullName: 'demo-lab/asked',
          kind: 'public',
          at: new Date().toISOString(),
          url: 'https://forge.example.test/demo-lab/asked/settings',
        },
      ]),
    'demo-lab/asked',
  ],
])(
  'a tapped %s that has gone takes the focus at no later read',
  async (_, search, comesBack, named) => {
    history.replaceState(history.state, '', search);
    await render(NeedsYouPage);
    await expect.element(secretLine()).toBeVisible();

    comesBack();
    document.dispatchEvent(new Event('visibilitychange'));
    await expect
      .element(page.getByText(named, { exact: false }).first())
      .toBeVisible();
    await new Promise((done) => setTimeout(done, 100));

    expect(document.activeElement?.tagName).not.toBe('LI');
  },
);

// A live region that arrives already filled is not announced.
test('a list unread from the start is said into a region already on the page', async () => {
  counted(1, ['offline-runners']);
  const filled: string[] = [];
  const watch = new MutationObserver((changes) => {
    for (const { target } of changes) {
      const element = target instanceof Element ? target : target.parentElement;
      const region = element?.closest('.needs-you-missing [role="status"]');
      if (region?.textContent) filled.push(region.textContent);
    }
  });
  watch.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  try {
    await render(NeedsYouPage);

    await expect
      .poll(() => filled[0])
      .toContain('Couldn’t check for offline runners.');
  } finally {
    watch.disconnect();
  }
});

// A stream that stays up, so only its events bring a new read.
class FakeStream {
  static latest: FakeStream | undefined;
  readyState = 1;
  onopen = null;
  onmessage = null;
  onerror = null;
  listeners = new Map<string, ((event: { data: string }) => void)[]>();
  constructor() {
    FakeStream.latest = this;
  }
  addEventListener(name: string, listener: (event: { data: string }) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
  close() {}
  say(name: string) {
    for (const listener of this.listeners.get(name) ?? []) {
      listener({ data: '{}' });
    }
  }
}

// The open page reads its lists again on the stream's event (#9142). That the
// server sends the event is a Go stream test.
test('a push mirror failure comes and goes on the stream event', async () => {
  window.EventSource = FakeStream as unknown as typeof EventSource;
  alerts = [];
  rows = [];
  await render(NeedsYouPage);
  const line = () =>
    page
      .getByRole('region', { name: /Needs you/ })
      .getByText(
        'Push mirror of demo-org/infra to mirror.example.net is failing.',
      );
  await expect
    .element(page.getByText('Nothing needs you right now.', { exact: false }))
    .toBeVisible();
  expect(line().query()).toBeNull();

  mirrors = [
    {
      forge: 'forgejo',
      fullName: 'demo-org/infra',
      host: 'mirror.example.net',
      error: 'Authentication failed.',
      failingSince: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      mirrors: 1,
      url: 'https://forge.example.test/demo-org/infra/settings',
      hideId: 'mirror-1',
      hidden: false,
    },
  ];
  FakeStream.latest?.say('needsYou');
  await expect.element(line()).toBeVisible();
  const checked = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  });
  expect(checked.violations).toEqual([]);

  mirrors = [];
  FakeStream.latest?.say('needsYou');
  await expect.poll(() => line().query()).toBeNull();
});
