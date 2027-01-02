import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  allowedActionsFixture,
  outputFor,
  type StandInPR,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { rateLimit } from '../../../../tests/rate-limit-mock';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The pills for checks, merge state, behind and auto-merge say what the forge
// reported, so while the forge can't be asked they say it is an earlier answer,
// with since-when. They ask the one rule a row's actions ask, and never the
// forge's name: both forges get the same words (#3994). The real Dashboard is
// mounted over a stand-in answer from /api/v1/dashboard, with the app's styles.
// Moved whole from tests/row-claim-state-pills.spec.ts (#5931): the page only
// reads the dashboard, so the component proves the same things.

type Row = Record<string, unknown>;
type Forge = 'forgejo' | 'github';

const table = generated as { forges: Record<Forge, object> };

// forge-health-helper imports Playwright, which a browser test can't load.
const forgeHealth = (forge: Forge, over: Row = {}): Row => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
});

function pr(forge: string): Row {
  return {
    forge,
    repo: 'example/app',
    number: 1,
    title: 'Pills',
    url: 'https://example.com/pull/1',
    author: 'someone',
    draft: false,
    ci: 'failure',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'conflicting',
    conflictConfirmed: true,
    behind: false,
    autoMergeEnabled: true,
    kind: 'regular',
    allowedActions: [{ action: 'close' }],
  };
}

// Out of date, with nothing else to say about the merge: a confirmed conflict
// would keep the chip off the row.
function behind(forge: string): Row {
  return {
    ...pr(forge),
    number: 2,
    title: 'Behind',
    updatedAt: new Date(Date.now() - 1000).toISOString(),
    ci: 'success',
    mergeStatus: 'mergeable',
    autoMergeEnabled: false,
    behind: true,
  };
}

const tenMinutesAgo = () => new Date(Date.now() - 10 * 60_000).toISOString();
const down = (forge: Forge) =>
  forgeHealth(forge, {
    reachable: false,
    errorKind: 'unreachable',
    error: 'timeout',
    staleSince: tenMinutesAgo(),
  });
const up = (forge: Forge) => forgeHealth(forge);
// Rows from the last run, shown before the forge has been asked this start.
const starting = (forge: Forge) =>
  forgeHealth(forge, {
    reachable: false,
    starting: true,
    staleSince: tenMinutesAgo(),
  });
// Only GitHub is asked for a spent budget; the help link is the server's.
const limited = () =>
  forgeHealth('github', {
    rateLimits: [
      {
        name: 'rest',
        ...rateLimit(5000, 0, new Date(Date.now() + 20 * 60_000).toISOString()),
        helpUrl:
          'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api',
      },
    ],
  });

// What the server adds to a pull request that does not state it, from the same
// table the e2e stand-in read. The row's own fields win, but for outOfDate,
// which follows from behind alone.
function served(row: Row): Row {
  const raw = row as unknown as StandInPR;
  const answer = outputFor(allowedActionsFixture, raw);
  return {
    status: structuredClone(answer.status),
    ...row,
    outOfDate: outputFor(allowedActionsFixture, {
      forge: 'github',
      behind: raw.behind,
    }).outOfDate,
  };
}

const realFetch = window.fetch;
let answer: unknown = {};
let unstubbed: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () => answer,
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
};

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

beforeEach(async () => {
  clearState();
  teachShippedForges();
  // No stream: the board only has what it read.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 900);
});

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const rows = () =>
  Array.from(document.querySelectorAll<HTMLElement>('#pr-rows > .row'));
const all = (selector: string) =>
  rows().flatMap((row) => Array.from(row.querySelectorAll(selector)));
const first = (selector: string) => {
  const found = all(selector)[0];
  if (!found) throw new Error(`no ${selector} on a row`);
  return page.elementLocator(found);
};
const textOf = (el: Element) => el.textContent?.replace(/\s+/g, ' ').trim();

async function openWith(forges: Row[], pullRequests: Row[]) {
  answer = dashboardBody({
    generatedAt: new Date().toISOString(),
    forges,
    pullRequests: pullRequests.map(served),
    issues: [],
    repos: [],
    hiddenDrafts: 0,
    readIntervalSeconds: 30,
  });
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(() => rows().length).toBe(pullRequests.length);
}

const PILLS = [
  '.ci-pill',
  // A confirmed conflict is the Conflict chip; out of date has no pill.
  '.merge-pill.conflicting',
  '.attr-chip.auto-merge',
];

const EARLIER = /earlier answer from \d+m ago/;

test.for(['forgejo', 'github'] as const)(
  "%s: while the forge can't be asked every state pill says it is an earlier answer, since when",
  async (forge) => {
    await openWith([down(forge)], [pr(forge), behind(forge)]);
    for (const selector of PILLS) {
      await expect
        .poll(() => all(selector).length, { message: selector })
        .toBeGreaterThan(0);
      const pill = first(selector);
      await expect
        .element(pill, { message: selector })
        .toHaveAttribute('data-claim', 'carried_over');
      // The pipeline pill is a button with a name of its own, so the words
      // belong in that name and it has no tooltip (WCAG 1.4.13); the others
      // keep the tooltip and say them in hidden text.
      if (selector === '.ci-pill') {
        expect(pill.element().getAttribute('title') ?? '').toBe('');
        await expect.element(pill).toHaveAccessibleName(EARLIER);
        await expect
          .element(pill)
          .not.toHaveAccessibleName(/no action can run/);
      } else {
        await expect.element(pill).toHaveAttribute('title');
        expect(pill.element().getAttribute('title'), selector).toMatch(EARLIER);
        // The long reason is said once, above the list and on the marker.
        expect(pill.element().getAttribute('title'), selector).not.toMatch(
          /no action can run/,
        );
        const hidden = Array.from(pill.element().querySelectorAll('.sr-only'));
        const said = hidden.filter((el) =>
          el.textContent?.includes('earlier answer'),
        );
        expect(said, selector).toHaveLength(1);
        expect(textOf(said[0]), selector).toMatch(EARLIER);
        for (const el of hidden)
          expect(el.textContent, selector).not.toContain('no action can run');
      }
    }
    const results = await axe.run(document.body, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      },
    });
    expect(results.violations).toEqual([]);
  },
);

test.for(['forgejo', 'github'] as const)(
  '%s: while the forge answers no pill claims anything is old',
  async (forge) => {
    await openWith([up(forge)], [pr(forge), behind(forge)]);
    for (const selector of PILLS) {
      await expect
        .poll(() => all(selector).length, { message: selector })
        .toBeGreaterThan(0);
      await expect
        .element(first(selector), { message: selector })
        .toBeVisible();
    }
    expect(all('[data-claim]')).toHaveLength(0);
  },
);

// Each pill says it is an earlier answer, with since-when, in its data-claim
// and title (the pipeline pill, which says it in its name). The starting-host
// test also checks the hidden text.
async function expectEarlier() {
  for (const selector of PILLS) {
    await expect
      .poll(() => all(selector).length, { message: selector })
      .toBeGreaterThan(0);
    const pill = first(selector);
    await expect
      .element(pill, { message: selector })
      .toHaveAttribute('data-claim', 'carried_over');
    if (selector === '.ci-pill')
      await expect.element(pill).toHaveAccessibleName(EARLIER);
    else
      expect(pill.element().getAttribute('title'), selector).toMatch(EARLIER);
  }
}

test.for(['forgejo', 'github'] as const)(
  '%s: a host that has not been asked since the app started is an earlier answer too',
  async (forge) => {
    await openWith([starting(forge)], [pr(forge), behind(forge)]);
    await expectEarlier();
    // The reason is the claim rule's, not the unreachable banner's wording.
    await expect
      .poll(() => {
        const said = all('.status-cell > .sr-only').find((el) =>
          el.textContent?.includes('Behind'),
        );
        return said ? textOf(said) : '';
      })
      .toMatch(EARLIER);
  },
);

// A row names its forge kind, not its host, so while any host of the kind
// can't be asked the row may be one of that host's earlier answers. The order
// of the hosts changes nothing.
const MIXED = (['forgejo', 'github'] as const).flatMap((forge) => [
  { forge, name: 'down first', forges: () => [down(forge), up(forge)] },
  { forge, name: 'down last', forges: () => [up(forge), down(forge)] },
]);

test.for(MIXED)(
  '$forge: with one host down and one up ($name) the pills are still an earlier answer',
  async ({ forge, forges }) => {
    await openWith(forges(), [pr(forge), behind(forge)]);
    await expectEarlier();
  },
);

test.for(['forgejo', 'github'] as const)(
  "%s: another kind's host being down says nothing about these rows",
  async (forge) => {
    const other = forge === 'github' ? 'forgejo' : 'github';
    await openWith([up(forge), down(other)], [pr(forge), behind(forge)]);
    await expect.poll(() => all('.ci-pill').length).toBeGreaterThan(0);
    await expect.element(first('.ci-pill')).toBeVisible();
    expect(all('[data-claim]')).toHaveLength(0);
  },
);

// The queue cell offers an action for the rate limit's reset, so it is only
// there while the row is a fresh answer. It reads the same claim the pills do.
const queueable = (): Row => ({
  ...behind('github'),
  allowedActions: [{ action: 'close' }, { action: 'update_branch' }],
});
const queueButtons = () =>
  rows().flatMap((row) =>
    page
      .elementLocator(row)
      .getByRole('button', { name: /^Queue / })
      .elements(),
  );

test('the queue cell is offered on a limited host that answers, with no pill called old', async () => {
  await openWith([limited()], [queueable()]);
  await expect.poll(() => queueButtons().length).toBe(1);
  expect(all('[data-claim]')).toHaveLength(0);
});

test.for([
  { name: 'unreachable', other: () => down('github') },
  { name: 'starting', other: () => starting('github') },
])(
  'the queue cell is not offered while another host of the kind is $name, and the pills say why',
  async ({ other }) => {
    await openWith([limited(), other()], [queueable()]);
    await expect.poll(() => all('.ci-pill').length).toBeGreaterThan(0);
    await expect
      .element(first('.ci-pill'))
      .toHaveAttribute('data-claim', 'carried_over');
    expect(queueButtons()).toHaveLength(0);
  },
);
