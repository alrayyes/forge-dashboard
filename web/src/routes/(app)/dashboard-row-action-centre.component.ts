import axe from 'axe-core';
import type { Component } from 'svelte';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { detailsCache } from '#lib/data/details-cache.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { AXE_TAGS, dialogAxe } from '#lib/dialogs/dialog-axe.js';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { rateLimit } from '../../../../tests/rate-limit-mock';
import Bots from './bots/+page.svelte';
import PullRequests from './pull-requests/+page.svelte';

// Every cell of a pull request row sits on the row's vertical middle: the
// status pill, the comments pill, the author, the dates and the action area
// (the waiting chip, Merge, Cancel auto-merge, Update branch). A row waiting
// on CI had its chip lower than the pills, so it read as two lines (#4945).
// The real Pull requests and Bots pages are mounted over a stand-in server,
// with the app's styles. Moved whole from tests/pr-row-action-centre.spec.ts
// (#5931).
// https://github.com/alrayyes/forge-dashboard/issues/4945

const table = generated as { forges: Record<string, object> };

// `forge-health-helper` imports Playwright, so the entry is built here.
function forgeHealth(
  forge: 'github' | 'forgejo',
  budgets: Record<string, unknown> = {},
) {
  return {
    forge,
    reachable: true,
    repoCount: 1,
    capabilities: { ...table.forges[forge] },
    ...budgets,
  };
}

const TOLERANCE = 1;
const COMMENTS = { reviewComments: 4, unresolvedThreads: 1 };
const LABELS = [
  { name: 'bug', color: 'd73a4a' },
  { name: 'needs-review', color: 'fbca04' },
];
const WAITING = {
  state: 'waiting',
  code: 'checks_pending',
  message: 'Auto-merge is waiting for the checks to finish.',
};

const RUNNING = {
  ci: 'pending',
  checks: { passed: 4, running: 2, waiting: 0, failed: 0 },
};

function pr(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'example-org/api-gateway',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'demo-user',
    draft: false,
    ci: 'success',
    checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
    labels: [],
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
    ...overrides,
  };
}

const BLOCKED = (code: string) => ({
  action: 'merge',
  blocked: { code, message: 'Waiting' },
});

// What the server lists for an armed pull request: Cancel is never primary
// (markPrimary only picks Merge, Update branch, a bot rebase or Close).
const ARMED = {
  ...RUNNING,
  autoMergeEnabled: true,
  autoMergeManager: 'forge',
  autoMerge: WAITING,
  allowedActions: [
    BLOCKED('checks_pending'),
    { action: 'close' },
    { action: 'cancel_auto_merge' },
  ],
};

// A plain wait draws no chip: the pressed toggle and the CI pill say it
// (#5886). The tests that pin a chip's layout use a merge under way, which the
// toggle cannot show, so the chip stays.
const CHIPPED = {
  ...ARMED,
  autoMerge: { state: 'waiting', code: '', message: 'Checks passed.' },
};

const ROWS = [
  pr(1, { title: 'Merge', ...COMMENTS }),
  pr(2, { title: 'Waiting chip', ...COMMENTS, ...CHIPPED }),
  pr(3, { title: 'Armed without comments', ...CHIPPED }),
  pr(4, {
    title: 'Update branch beside Merge',
    ...COMMENTS,
    behind: true,
    allowedActions: [
      { action: 'merge', primary: true },
      { action: 'update_branch' },
      { action: 'close' },
    ],
  }),
  pr(5, {
    title: 'Labels under the title',
    ...COMMENTS,
    labels: LABELS,
    ...CHIPPED,
  }),
  pr(6, { title: 'Labels with Merge', ...COMMENTS, labels: LABELS }),
];

// #4971: an armed row's action column holds Cancel auto-merge and nothing
// else. Merge, Update branch and the bot's rebase and recreate stay in the
// details dialog. These are the action sets the server sends, with the status
// it derives from a locked Merge.
interface Variant {
  name: string;
  path?: string;
  pr: Record<string, unknown>;
  // What the dialog still offers besides Cancel: a button, or (a
  // Merge dropped while CI runs) what it says instead.
  inDialog: { button: RegExp } | { text: string };
  update?: boolean;
  // The bot rebase an armed, behind row draws beside the toggle (#6380).
  rebase?: string;
}

const VARIANTS: Variant[] = [
  {
    name: 'waiting for CI',
    pr: ARMED,
    inDialog: { text: 'Waiting for CI' },
  },
  {
    name: 'a locked Merge waiting for review',
    pr: {
      ...ARMED,
      ci: 'success',
      checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
      autoMerge: {
        state: 'waiting',
        code: 'review_required',
        message: 'Auto-merge is waiting for a review.',
      },
      status: { code: 'review_required', message: 'Waiting' },
      allowedActions: [
        BLOCKED('review_required'),
        { action: 'close' },
        { action: 'cancel_auto_merge' },
      ],
    },
    inDialog: { button: /^Merge/ },
  },
  {
    name: 'a live Merge on an unstable pull request',
    pr: {
      ...ARMED,
      ci: 'success',
      checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
      mergeStatus: 'unstable',
      allowedActions: [
        { action: 'merge', primary: true },
        { action: 'close' },
        { action: 'cancel_auto_merge' },
      ],
    },
    inDialog: { button: /^Merge/ },
  },
  {
    name: 'a branch behind its base',
    pr: {
      ...ARMED,
      behind: true,
      autoMerge: {
        state: 'waiting',
        code: 'behind',
        message: 'Auto-merge is waiting for the branch to be updated.',
      },
      status: {
        code: 'behind',
        message: 'Behind the base branch',
        action: 'update_branch',
      },
      allowedActions: [
        BLOCKED('behind'),
        { action: 'close' },
        { action: 'update_branch', primary: true },
        { action: 'cancel_auto_merge' },
      ],
    },
    inDialog: { button: /^Update branch/ },
    // Behind with Update branch listed: the row has it too (#6370).
    update: true,
  },
  {
    name: 'a behind Dependabot pull request',
    path: '/bots.html',
    pr: {
      ...ARMED,
      author: 'dependabot[bot]',
      kind: 'dependency',
      behind: true,
      status: {
        code: 'behind',
        message: 'Behind the base branch',
        action: 'bot_rebase',
      },
      allowedActions: [
        BLOCKED('behind'),
        { action: 'close' },
        { action: 'bot_rebase', primary: true },
        { action: 'bot_recreate' },
        { action: 'cancel_auto_merge' },
      ],
    },
    rebase: 'Dependabot: Rebase',
    inDialog: { button: /rebase/i },
  },
  {
    name: 'a stopped auto-merge',
    pr: {
      ...ARMED,
      ci: 'success',
      checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
      autoMerge: {
        state: 'stopped',
        code: 'merge_refused',
        message: 'The forge refused the merge.',
      },
      allowedActions: [
        { action: 'merge', primary: true },
        { action: 'close' },
        { action: 'cancel_auto_merge' },
      ],
    },
    inDialog: { button: /^Merge/ },
  },
];
const PULLS = VARIANTS.filter((v) => !v.path);

// Every armed variant, with and without labels and a comment pill, beside a
// Merge row of the same shape: nothing on top of anything else, the title keeps
// its 200px on a one-line list (#4795), and a row with nothing more under its
// title is no taller there (#4945).
const SHAPES = [
  { name: 'bare', extra: {} },
  { name: 'labels', extra: { labels: LABELS } },
  { name: 'comments', extra: COMMENTS },
  { name: 'labels and comments', extra: { labels: LABELS, ...COMMENTS } },
];

// #4971, whatever an armed row waits for: where its chip fits beside the pills
// it and Cancel stay on the CI pill's line, and otherwise they make one line
// under the pills, since the list's columns are shared (#5006). Either way
// the CI pill starts where a Merge row's does and the toggle ends at one right
// edge on every armed row (it is right-anchored, #5886), and the order on screen is the order Tab takes: the CI pill, the pills, the
// chip, Cancel. `label` is the wait in full, which the chip's tooltip has.
const green = {
  ci: 'success',
  checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
};
const waiting = (code: string, extra: Record<string, unknown> = {}) => ({
  ...ARMED,
  ...green,
  autoMerge: {
    state: 'waiting',
    code,
    message: 'Auto-merge is waiting for something to happen first.',
  },
  allowedActions: [
    BLOCKED(code || 'unknown'),
    { action: 'close' },
    { action: 'cancel_auto_merge' },
  ],
  ...extra,
});
const DETAILS = [
  { label: 'Waiting for forge', pr: waiting('something_else') },
  { label: 'Waiting for update', pr: waiting('behind', { behind: true }) },
  { label: 'Waiting for ready', pr: waiting('draft', { draft: true }) },
  { label: 'Waiting for parent', pr: waiting('stacked') },
  {
    label: 'Waiting for review',
    pr: waiting('review_required', { review: { decision: 'review_required' } }),
  },
  {
    label: 'Changes requested',
    pr: waiting('changes_requested', {
      review: { decision: 'changes_requested' },
    }),
  },
  { label: 'Waiting for rule', pr: waiting('blocked_by_protection') },
  { label: 'Rate limited', pr: waiting('rate_limited') },
  { label: 'Merging', pr: waiting('') },
];

// #4971: an armed chip draws one short word, so a pill beside it never
// shrinks, and the rest of what it had to say is in the details dialog. A plain
// wait draws no chip at all (#5886).
const GREEN = {
  ci: 'success',
  checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
};
const SAYS = [
  {
    name: 'waiting for CI',
    pr: ARMED,
    word: 'Auto-merge on',
    says: ['Waiting for CI', WAITING.message],
  },
  {
    name: 'waiting for a review',
    pr: {
      ...ARMED,
      ...GREEN,
      review: { decision: 'review_required' },
      autoMerge: { ...WAITING, code: 'review_required', message: 'Held.' },
    },
    word: 'Auto-merge on',
    says: ['Waiting for review', 'A review is required.', 'Held.'],
  },
  {
    name: 'about to merge',
    pr: {
      ...ARMED,
      ...GREEN,
      autoMerge: { state: 'waiting', code: '', message: 'Checks passed.' },
    },
    word: 'Merging',
    says: ['Merging', 'as soon as it can.', 'Checks passed.'],
  },
  {
    name: 'stopped on failing CI',
    pr: {
      ...ARMED,
      ci: 'failure',
      checks: { passed: 11, running: 0, waiting: 0, failed: 2 },
      autoMerge: {
        state: 'stopped',
        code: 'checks_failing',
        message: 'Auto-merge stopped: a check failed.',
      },
      status: { code: 'checks_failing', message: 'Blocked, CI is failing' },
      allowedActions: [
        {
          action: 'merge',
          blocked: {
            code: 'checks_failing',
            message: 'Blocked, CI is failing',
          },
        },
        { action: 'close' },
        { action: 'cancel_auto_merge' },
      ],
    },
    word: 'Stopped',
    says: ['Blocked, CI is failing', 'Auto-merge stopped: a check failed.'],
    // The Failed pill says the check, so no Stopped chip: the switch keeps the
    // server's sentence (#6482).
    rowSays: ['Auto-merge stopped: a check failed.'],
  },
];

// A conflict the forge has not confirmed prints its reason, a sentence, in
// the pills' slot. It wraps there on an armed row too, and never pushes the
// title or the CI pill out of the row.
const UNCONFIRMED = {
  ...ARMED,
  forge: 'forgejo',
  ci: 'success',
  checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
  mergeStatus: 'conflicting',
  conflictConfirmed: false,
  behind: true,
  outOfDate: true,
  autoMerge: {
    state: 'stopped',
    code: 'conflict',
    message: 'Auto-merge stopped: conflicts with the base branch.',
  },
  status: { code: 'conflict', message: 'Conflicts with the base branch.' },
  allowedActions: [
    BLOCKED('conflict'),
    { action: 'close' },
    { action: 'cancel_auto_merge' },
  ],
};

// #4971: the one action holds while an action is queued. While the forge's
// budgets are spent there is none to hold (#6348). What else there is to press
// is in the dialog.
const BEHIND_ARMED = VARIANTS.find(
  (v) => v.name === 'a branch behind its base',
)!.pr;

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
let deleted: string[] = [];
let stream: { onmessage: ((e: { data: string }) => void) | null } | null = null;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () => answer,
  '/api/v1/dashboard/refresh': () => answer,
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
};

function respond(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input instanceof Request ? input.url : input);
  const path = new URL(url, window.location.origin).pathname;
  // A cancel that is never answered leaves the switch busy.
  if (path === '/api/v1/pull-requests/auto-merge/cancel')
    return new Promise<Response>(() => {});
  if (path.startsWith('/api/v1/queued-actions/')) {
    deleted.push(path.split('/').pop() ?? '');
    return Promise.resolve(new Response(null, { status: 204 }));
  }
  // The dialog's description, which no case here reads.
  if (path === '/api/v1/pull-requests/details')
    return Promise.resolve(json({ error: 'not found' }, 404));
  const body = bodies[path];
  if (body !== undefined) return Promise.resolve(json(body()));
  unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
  return Promise.resolve(json({ error: 'not stubbed' }, 404));
}

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

const colorScheme = (value: string) =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: value ? [{ name: 'prefers-color-scheme', value }] : [],
  });

const modal = () => document.querySelector('dialog[open]') as HTMLDialogElement;
const axeFor = dialogAxe(modal);

beforeEach(() => {
  clearState();
  resetDashboardRead();
  detailsCache.clear();
  teachShippedForges();
  deleted = [];
  stream = null;
  // A stand-in live stream a test can push a message down.
  vi.stubGlobal(
    'EventSource',
    class {
      onmessage = null;
      constructor() {
        stream = this;
      }
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = respond as typeof fetch;
  window.scrollTo(0, 0);
});

afterEach(async () => {
  modal()?.close();
  axeFor.reset();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await colorScheme('');
  clearState();
  resetForgeCapabilities();
  const missed = unstubbed;
  unstubbed = [];
  expect(missed, 'requests with no stubbed answer').toEqual([]);
});

const body = (prs: unknown[], forges: unknown[]) =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    forges,
    pullRequests: prs,
    issues: [],
    openIssueCount: 0,
    repos: [],
    hiddenDrafts: 0,
  });

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('#pr-rows > .row'),
];
const rowTitled = (title: string) => {
  const found = rows().find((r) =>
    r.querySelector('.title-text')?.textContent?.includes(title),
  );
  if (!found) throw new Error(`no row titled ${title}`);
  return found;
};
const one = (selector: string, within: ParentNode = document) => {
  const found = within.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const all = (selector: string, within: ParentNode = document) =>
  within.querySelectorAll(selector).length;
const locate = (element: Element) => page.elementLocator(element);
const autoMerge = (row: Element, checked?: boolean) =>
  locate(row).getByRole('switch', {
    name: 'Auto-merge',
    exact: true,
    ...(checked === undefined ? {} : { checked }),
  });
const frames = () =>
  new Promise((done) =>
    requestAnimationFrame(() => requestAnimationFrame(done)),
  );

async function open(
  width: number,
  prs: unknown[] = ROWS,
  view: Component = PullRequests,
  forges: unknown[] = [forgeHealth('github')],
) {
  await page.viewport(width, 900);
  answer = body(prs, forges);
  // The pages sit in the layout's <main>, whose width the columns share.
  const target = document.body.appendChild(document.createElement('main'));
  await render(view, { target });
  await expect.poll(() => rows().length).toBe(prs.length);
  await document.fonts.ready;
}

async function openDetails() {
  await userEvent.click(one("#pr-rows button[id^='details-trigger-']"));
  await expect.poll(() => modal()).not.toBeNull();
  return page.getByRole('dialog');
}

async function rowsPassAxe() {
  const { violations } = await axe.run(one('#pr-rows'), { runOnly: AXE_TAGS });
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

interface Measure {
  title: string;
  height: number;
  centres: Record<string, number>;
}

function measure(): Measure[] {
  return rows().map((r) => {
    const centres: Record<string, number> = {};
    for (const s of [
      '.ci-pill',
      '.activity',
      '.wait-chip',
      '.merge-pill',
      '.row-action-bar button',
    ]) {
      const b = r.querySelector(s)?.getBoundingClientRect();
      if (b && b.height > 0) centres[s] = b.top + b.height / 2;
    }
    return {
      title: r.querySelector('.title-text')?.textContent ?? '',
      height: r.getBoundingClientRect().height,
      centres,
    };
  });
}

describe.each([1280, 390])('at %ipx', (width) => {
  // A phone card stacks the action under a divider and keeps its own
  // tiers, so these two are a wide row's.
  if (width >= 600) {
    test('the pills and the action area share one vertical centre', async () => {
      await open(width);
      // On the one-line layout a chip beside pills has a line of its own,
      // because every row shares the columns (#5006). The author and dates
      // then centre on both lines.
      await expect
        .poll(() =>
          measure().flatMap((m) => {
            const pill = m.centres['.ci-pill'];
            const chip = m.centres['.wait-chip'] ?? m.centres['.merge-pill'];
            const stacked = chip - pill > TOLERANCE;
            return Object.entries(m.centres)
              .filter(([n]) => !stacked || n === '.row-action-bar button')
              .filter(
                ([n, c]) => n !== '.ci-pill' && Math.abs(c - pill) > TOLERANCE,
              )
              .map(([n, c]) => `${m.title}: ${n} ${c} vs status pill ${pill}`);
          }),
        )
        .toEqual([]);
      // Nothing to compare would pass, so each row has both.
      for (const m of measure()) {
        expect(m.centres['.ci-pill'], m.title).toBeGreaterThan(0);
        expect(m.centres['.row-action-bar button'], m.title).toBeGreaterThan(0);
      }
    });

    test('a chip beside pills adds one line at most', async () => {
      await open(width);
      await expect
        .poll(() => {
          const m = measure();
          const h = (t: string) => m.find((x) => x.title.endsWith(t))!.height;
          return [
            h('Waiting chip') - h('Merge'),
            h('Labels under the title') - h('Labels with Merge'),
          ].every((d) => d <= 36);
        })
        .toBe(true);
    });
  }

  test('the rows have no axe violations', async () => {
    await open(width);
    await rowsPassAxe();
  });
});

test.for(VARIANTS)(
  '$name: the column holds the toggle, the rest is in the dialog',
  async (variant) => {
    await open(1280, [pr(7, variant.pr)], variant.path ? Bots : PullRequests);
    const row = rows()[0];
    const update = variant.update === true;
    const { rebase } = variant;
    // The bar holds the toggle and at most one button (#8472).
    await expect
      .poll(() => all('.row-action-bar button', row))
      .toBe(rebase || update ? 2 : 1);
    await expect
      .element(locate(row).getByRole('switch', { name: 'Auto-merge' }))
      .toHaveTextContent('Auto-merge');
    const updates = (within: Element) =>
      locate(within)
        .getByRole('button', { name: 'Update branch', exact: true })
        .elements().length;
    expect(updates(row)).toBe(update ? 1 : 0);
    if (update) expect(updates(one('.row-action-bar', row))).toBe(1);
    // A bot's rebase is that second button (#6380). Nothing else is on the
    // row: the behind warning keeps its words and no button of its own.
    expect(
      locate(row)
        .getByRole('button', {
          name: /^(Merge|Rebase|Recreate|Dependabot|Renovate)/,
        })
        .elements()
        .map((b) => b.textContent?.trim()),
    ).toEqual(rebase ? [rebase] : []);
    const dialog = await openDetails();
    if ('button' in variant.inDialog) {
      await expect
        .element(
          dialog.getByRole('button', { name: variant.inDialog.button }).first(),
        )
        .toBeVisible();
    } else {
      await expect
        .poll(() => modal().textContent)
        .toContain(variant.inDialog.text);
    }
    await expect
      .element(dialog.getByRole('switch', { name: 'Auto-merge' }))
      .toBeChecked();
  },
);

function geometry() {
  return rows().map((r) => {
    const parts = [
      '.ci-pill',
      '.status-flags',
      '.wait-chip',
      '.row-action-bar button',
    ].flatMap((s) => {
      const b = r.querySelector(s)?.getBoundingClientRect();
      return b && b.width > 0 ? [{ s, b }] : [];
    });
    const overlaps = parts.flatMap((a, i) =>
      parts
        .slice(i + 1)
        .flatMap((c) =>
          a.b.left < c.b.right - 0.5 &&
          c.b.left < a.b.right - 0.5 &&
          a.b.top < c.b.bottom - 0.5 &&
          c.b.top < a.b.bottom - 0.5
            ? [`${a.s} over ${c.s}`]
            : [],
        ),
    );
    return {
      title: r.querySelector('.title-text')?.textContent ?? '',
      height: r.getBoundingClientRect().height,
      titleWidth: r.querySelector('.title-cell')!.clientWidth,
      under:
        r.querySelector(
          '.status-area, .merge-where, .title-cell .attr-chip:not(.label-chip)',
        )?.textContent ?? '',
      overlaps,
    };
  });
}

for (const width of [1000, 1280, 1503]) {
  for (const shape of SHAPES) {
    test(`armed rows fit beside a Merge row, ${shape.name}, at ${width}px`, async () => {
      await open(width, [
        pr(1, { title: 'Merge', ...shape.extra }),
        ...PULLS.map((v, i) =>
          pr(i + 2, { title: v.name, ...v.pr, ...shape.extra }),
        ),
      ]);
      // The pressed toggle says the waits (#5886) and a stopped auto-merge is
      // the merge-state chip (#6482), so no row has a wait chip here. The rows
      // without one are measured all the same.
      await expect.poll(() => all('.wait-chip')).toBe(0);
      const rows = geometry();
      const merge = rows.find((r) => r.title.endsWith('Merge'))!;
      const trace = JSON.stringify(rows);
      for (const r of rows) {
        expect(r.overlaps, `${r.title}: ${trace}`).toEqual([]);
        // The floor is a one-line list's (#4795); a narrower one stacks.
        if (width >= 1280)
          expect(r.titleWidth, `${r.title}: ${trace}`).toBeGreaterThanOrEqual(
            200,
          );
        // From 1280px a row whose chip does not fit beside its pills takes a
        // second line, since every row shares the list's columns (#5006). A
        // narrower list wraps the cell, where Cancel's line costs a few pixels.
        // A row with a reason line (under the title, or in a wrapped cell) is
        // taller by that line.
        // Below 1280px a behind row's Update branch takes a line under the
        // toggle where the pills leave it no room beside it (#8472).
        if (!r.under)
          expect(
            r.height - merge.height,
            `${r.title}: ${trace}`,
          ).toBeLessThanOrEqual(
            width >= 1280 ? 36 : /behind/.test(r.title) ? 40 : 8,
          );
      }
    });
  }
}

for (const width of [1280, 1503, 1920]) {
  for (const shape of SHAPES) {
    test(`every armed wait keeps the columns, ${shape.name}, at ${width}px`, async () => {
      // Comments and a button fill both columns, so this row keeps the
      // list's tracks, as the armed rows do (#5126).
      await open(width, [
        pr(1, { title: 'Merge', ...COMMENTS, ...shape.extra }),
        ...DETAILS.map((v, i) =>
          pr(i + 2, { title: v.label, ...v.pr, ...shape.extra }),
        ),
      ]);
      // Only a merge under way keeps its chip; every other wait is the pressed
      // toggle's description (#5886).
      await expect.poll(() => all('.wait-chip')).toBe(1);
      for (const v of DETAILS) {
        const line = rowTitled(v.label);
        if (v.label === 'Merging') {
          await expect
            .poll(() => one('.wait-chip .wait-chip-label', line).textContent)
            .toContain('Merging');
        } else {
          expect(all('.wait-chip', line)).toBe(0);
          await expect
            .element(autoMerge(line, true))
            .toHaveAccessibleDescription(new RegExp(v.label));
        }
        // The chip's slot shares the pill's line and must not lie over it: the
        // pill still takes the pointer.
        const ci = one('.ci-pill', line);
        ci.scrollIntoView({ block: 'center' });
        const b = ci.getBoundingClientRect();
        expect(
          ci.contains(
            document.elementFromPoint(
              b.left + b.width / 2,
              b.top + b.height / 2,
            ),
          ),
          v.label,
        ).toBe(true);
      }
      const measured = rows().map((r) => {
        const box = (s: string) => r.querySelector(s)?.getBoundingClientRect();
        const ci = box('.ci-pill')!;
        const flags = box('.status-flags');
        const chip = box('.wait-chip');
        const button = box('.row-action-bar button')!;
        const lastButton = [
          ...r.querySelectorAll('.row-action-bar button'),
        ].pop()!;
        return {
          title: r.querySelector('.title-text')?.textContent ?? '',
          cell: box('.status-cell')!.height,
          titleWidth: r.querySelector('.title-cell')!.clientWidth,
          overflow: r.scrollWidth - r.clientWidth,
          // The CI pill here is short, so only a flags pill leaves the chip
          // no room.
          second: (flags?.width ?? 0) > 0,
          ciRight: ci.right,
          ciCentre: ci.top + ci.height / 2,
          ciLeft: ci.left,
          actionLeft: button.left,
          actionRight: lastButton.getBoundingClientRect().right,
          // The foot of the first line: the CI pill and the other pills.
          pillsBottom: Math.max(
            ci.bottom,
            flags && flags.width > 0 ? flags.bottom : 0,
          ),
          chip: chip && {
            top: chip.top,
            left: chip.left,
            right: chip.right,
            centre: chip.top + chip.height / 2,
          },
          actionCentre: button.top + button.height / 2,
        };
      });

      const merge = measured.find((r) => r.title.endsWith('Merge'))!;
      const armed = measured.find((r) => r.chip)!;
      const trace = JSON.stringify(measured);
      for (const r of measured) {
        const at = `${r.title}: ${trace}`;
        expect(r.titleWidth, at).toBeGreaterThanOrEqual(200);
        expect(r.overflow, at).toBeLessThanOrEqual(0);
        expect(Math.abs(r.ciLeft - merge.ciLeft), at).toBeLessThanOrEqual(1);
        // A lone toggle is right-anchored (#5886): every armed row's ends at
        // the same edge, whatever the wait, with a chip or without.
        // A row with a chip ends further right than one without, which slice 3
        // (two fixed slots, #4578) evens out: each kind shares its own edge.
        if (!r.title.endsWith('Merge')) {
          const alike = measured.find(
            (o) =>
              !o.title.endsWith('Merge') && Boolean(o.chip) === Boolean(r.chip),
          )!;
          expect(
            Math.abs(r.actionRight - alike.actionRight),
            at,
          ).toBeLessThanOrEqual(1);
        }
        if (!r.chip) continue;
        expect(
          Math.abs(r.chip.centre - r.actionCentre),
          at,
        ).toBeLessThanOrEqual(TOLERANCE);
        expect(r.actionLeft - r.chip.right, at).toBeGreaterThanOrEqual(0);
        if (r.second) {
          expect(r.chip.top, at).toBeGreaterThanOrEqual(r.pillsBottom - 1);
          // One line more than a Merge row, never two.
          expect(r.cell - merge.cell, at).toBeLessThanOrEqual(36);
        } else {
          expect(Math.abs(r.chip.centre - r.ciCentre), at).toBeLessThanOrEqual(
            TOLERANCE,
          );
          expect(r.chip.left - r.ciRight, at).toBeGreaterThanOrEqual(0);
          expect(r.cell - merge.cell, at).toBeLessThanOrEqual(1);
        }
      }
    });
  }
}

// While the cancel runs the switch itself is busy, with no chip added, and the
// row grows no taller. Beside it, an idle row's
// toggle is as wide as the armed one and ends at the same right edge: the
// action column does not move when auto-merge goes on (#5886).
test('cancelling auto-merge does not make the armed row taller, and the toggle holds its place', async () => {
  await open(1280, [
    pr(1, {
      ...RUNNING,
      ...COMMENTS,
      status: { code: 'checks_pending', message: 'Waiting for CI to finish' },
      allowedActions: [
        BLOCKED('checks_pending'),
        { action: 'auto_merge' },
        { action: 'close' },
      ],
    }),
    pr(2, { ...ARMED, ...COMMENTS }),
    // The height is measured on a row that has its chip: the busy switch
    // leaves it as it is, and adds none (#6508).
    pr(3, { ...CHIPPED, ...COMMENTS }),
  ]);
  const [idle, row, chipped] = rows();
  const box = (r: Element, pressed: boolean) => {
    const { left, right, width } = autoMerge(r, pressed)
      .element()
      .getBoundingClientRect();
    return { left, right, width };
  };
  const off = box(idle, false);
  const on = box(row, true);
  expect(
    Math.abs(on.width - off.width),
    `${JSON.stringify({ off, on })}`,
  ).toBeLessThanOrEqual(TOLERANCE);
  expect(
    Math.abs(on.right - off.right),
    `${JSON.stringify({ off, on })}`,
  ).toBeLessThanOrEqual(TOLERANCE);
  const height = () => chipped.getBoundingClientRect().height;
  const armed = height();
  await userEvent.click(autoMerge(chipped, true));
  await expect.element(autoMerge(chipped)).toHaveAttribute('aria-busy', 'true');
  expect(one('.wait-chip-label', chipped).textContent).not.toContain(
    'Cancelling',
  );
  expect(height()).toBeLessThanOrEqual(armed + TOLERANCE);
});

for (const scheme of ['light', 'dark']) {
  for (const width of [360, 390, 1280, 1503]) {
    test(`an armed chip keeps only its text, and Cancel is the row's one action at ${width}px, ${scheme}`, async () => {
      await colorScheme(scheme);
      await open(width, [
        ROWS[1],
        ...PULLS.map((v, i) => pr(i + 10, { title: v.name, ...v.pr })),
      ]);
      const row = rowTitled('Waiting chip');
      await expect.element(locate(one('.wait-chip', row))).toBeVisible();
      expect(all('.wait-chip button', row)).toBe(0);
      const bar = one('.row-action-bar', row);
      const cancel = autoMerge(bar, true);
      expect(all('button', bar)).toBe(1);
      await expect.element(cancel).toBeVisible();
      // The chip says auto-merge is on, so the button's own word is short;
      // its name is the full one (label in name, WCAG 2.5.3).
      await expect.element(cancel).toHaveTextContent('Auto-merge');
      // A secondary button: not the teal of a primary action.
      const background = getComputedStyle(cancel.element()).backgroundColor;
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = 'var(--accent)';
      const accent = getComputedStyle(probe).color;
      probe.remove();
      expect(background).not.toBe(accent);
      expect(
        cancel.element().getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(44);
      if (width >= 1280)
        expect(one('.title-cell', row).clientWidth).toBeGreaterThanOrEqual(200);
      await rowsPassAxe();
    });
  }
}

// The chip comes before Cancel and nothing sits between them, as when the
// button was inside the chip.
for (const width of [390, 1280]) {
  test(`Tab goes from the armed chip to Cancel at ${width}px`, async () => {
    await open(width, [ROWS[1]]);
    const row = rows()[0];
    one('.wait-chip', row).focus();
    await userEvent.tab();
    await expect.element(autoMerge(row, true)).toHaveFocus();
  });
}

for (const width of [1191, 1280, 1440]) {
  for (const shape of [SHAPES[0], SHAPES[2]]) {
    test(`an armed unconfirmed conflict stays inside its row, ${shape.name}, at ${width}px`, async () => {
      await open(
        width,
        [pr(7, { ...UNCONFIRMED, ...shape.extra })],
        PullRequests,
        [forgeHealth('forgejo')],
      );
      const r = rows()[0];
      await expect
        .element(locate(one('.merge-pill.unconfirmed', r)))
        .toBeVisible();
      const box = (() => {
        const own = r.getBoundingClientRect();
        return {
          title: r.querySelector('.title-cell')!.clientWidth,
          outside: [...r.querySelectorAll('.status-cell *')]
            .filter((e) => {
              const b = e.getBoundingClientRect();
              return (
                b.width > 0 &&
                (b.left < own.left - 1 || b.right > own.right + 1)
              );
            })
            .map((e) => e.className),
        };
      })();
      expect(box.outside).toEqual([]);
      // 1191px is the narrowest one-line list, where every row's title is a
      // pixel under the floor (#4795).
      expect(box.title).toBeGreaterThanOrEqual(width >= 1280 ? 200 : 199);
    });
  }
}

test('a rate limited armed row offers no queue button, the dialog does', async () => {
  const spent = rateLimit(
    5000,
    0,
    new Date(Date.now() + 20 * 60_000).toISOString(),
  );
  // What the server sends with both budgets spent.
  const { blocked } = BLOCKED('rate_limited');
  const limited = (action: string) => ({ action, blocked });
  const armed = {
    ...BEHIND_ARMED,
    allowedActions: [
      BLOCKED('behind'),
      limited('close'),
      limited('update_branch'),
      limited('cancel_auto_merge'),
    ],
  };

  await open(1280, [pr(7, armed)], PullRequests, [
    forgeHealth('github', {
      rateLimits: [
        { name: 'graphql', ...spent },
        { name: 'rest', ...spent },
      ],
    }),
  ]);
  const row = rows()[0];
  // Cancel auto-merge spends a spent budget, so the chip says it is armed.
  await expect.element(locate(row).getByText('Auto-merge on')).toBeVisible();
  expect(all('.status-cell button.row-action', row)).toBe(0);
  expect(all('.status-cell .row-action-locked', row)).toBe(0);
  const dialog = await openDetails();
  await expect
    .element(dialog.getByRole('button', { name: /^Queue update for/ }))
    .toBeVisible();
});

for (const state of ['stopped', 'waiting']) {
  test(`an armed, ${state} row with a queued update has one Cancel, the queue's is in the dialog`, async () => {
    const queued = {
      id: 'q7',
      action: 'update_branch',
      forge: 'github',
      fullName: 'example-org/api-gateway',
      number: 7,
      status: 'queued',
      runAt: new Date(Date.now() + 20 * 60_000).toISOString(),
      createdAt: new Date().toISOString(),
    };

    await open(1280, [
      pr(7, {
        ...BEHIND_ARMED,
        // The waiting case keeps the fixture's own wait (behind), whose
        // chip is not the Update branch swap.
        ...(state === 'stopped' && {
          autoMerge: {
            state: 'stopped',
            code: 'merge_refused',
            message: 'The forge refused the merge.',
          },
        }),
        queued,
      }),
    ]);

    const row = rows()[0];
    await expect.element(locate(one('.wait-chip', row))).toBeVisible();
    // The one Cancel. A stopped row also offers Update (#8472); a waiting
    // one has the wait chip instead.
    expect(
      all('.status-cell button.row-action:not(.row-action-update)', row),
    ).toBe(1);
    expect(all('.status-cell .row-action-update', row)).toBe(
      state === 'stopped' ? 1 : 0,
    );
    await expect.element(autoMerge(row, true)).toBeVisible();
    const dialog = await openDetails();
    // The dialog's footer holds one action, so the queue's Cancel is in the
    // ⋯ menu (#7283).
    await userEvent.click(dialog.getByRole('button', { name: 'More actions' }));
    await userEvent.click(
      page.getByRole('menuitem', { name: 'Cancel queued update' }),
    );
    await expect.poll(() => deleted).toEqual(['q7']);
  });
}

test.for(SAYS)(
  "$name: the dialog says why, with the row's part short",
  async (state) => {
    await open(1280, [pr(7, state.pr)]);
    const row = rows()[0];
    if (state.word === 'Auto-merge on' || state.word === 'Stopped') {
      // A plain wait draws no chip: the pressed toggle says it is on, and its
      // description has the whole wording (#5886).
      expect(all('.wait-chip', row)).toBe(0);
      expect(all('.merge-pill.stopped', row)).toBe(0);
      for (const words of ('rowSays' in state && state.rowSays) || state.says)
        await expect
          .element(autoMerge(row, true))
          .toHaveAccessibleDescription(new RegExp(words.replace(/\./g, '\\.')));
    } else {
      await expect
        .poll(() => one('.wait-chip-label', row).textContent?.trim())
        .toBe(state.word);
      expect(one('.wait-chip-detail', row).textContent?.trim()).toBe('');
      // The whole wording is still the chip's description.
      for (const words of state.says)
        expect(one('.wait-chip', row).textContent).toContain(words);
    }
    const dialog = await openDetails();
    for (const words of state.says)
      await expect.poll(() => modal().textContent).toContain(words);
    await expect
      .element(locate(one('.details-auto-merge', modal())))
      .toBeVisible();
    for (const part of ['.details-automation', '.details-status-block'])
      expect(await axeFor.clean(one(part, modal()))).toEqual([]);
    expect(await axeFor.contrastClean()).toEqual([]);
  },
);

// The pop-up's header draws the row's Stopped chip and reason, and nothing
// says it a second time; the switch names that reason (#6482).
for (const { width, feature, value } of [
  { width: 1280, feature: 'prefers-color-scheme', value: 'light' },
  { width: 1024, feature: 'prefers-color-scheme', value: 'dark' },
  { width: 390, feature: 'prefers-color-scheme', value: 'light' },
  { width: 390, feature: 'forced-colors', value: 'active' },
  { width: 1280, feature: 'forced-colors', value: 'active' },
]) {
  test(`the dialog draws the Stopped chip once at ${width}px, ${value}`, async () => {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: feature, value }],
    });
    await open(width, [
      pr(7, {
        ...ARMED,
        ...GREEN,
        autoMerge: {
          state: 'stopped',
          code: 'merge_refused',
          message: 'The forge refused the merge.',
        },
        allowedActions: [{ action: 'close' }, { action: 'cancel_auto_merge' }],
      }),
    ]);
    const dialog = await openDetails();
    const header = one('.details-state', modal());
    await expect
      .poll(() => one('.merge-pill.stopped', header).textContent?.trim())
      .toBe('Stopped');
    const reason = one('.merge-where', header);
    expect(reason.textContent?.trim()).toBe('GitHub refused the merge.');
    expect(modal().textContent).not.toContain('Auto-merge stopped');
    expect(modal().textContent?.split('refused the merge').length).toBe(2);
    await expect
      .element(
        dialog.getByRole('switch', { name: 'Auto-merge', checked: true }),
      )
      .toHaveAccessibleDescription('GitHub refused the merge.');
    expect(modal().scrollWidth).toBeLessThanOrEqual(modal().clientWidth);
    for (const part of ['.details-state', '.details-automation'])
      expect(await axeFor.clean(one(part, modal()))).toEqual([]);
    expect(await axeFor.contrastClean()).toEqual([]);
  });
}

// Measured on the pill itself: its container can keep its width while the pill
// inside it is crushed or painted over.
for (const width of [390, 1024, 1191, 1280, 1440]) {
  test(`an armed row's comment pill is whole and uncovered at ${width}px`, async () => {
    await open(width, [
      pr(1, { title: 'Merge', ...COMMENTS }),
      ...SAYS.map((s, i) => pr(i + 2, { title: s.name, ...s.pr, ...COMMENTS })),
    ]);
    await expect
      .poll(() => all('.wait-chip'))
      .toBe(
        SAYS.filter((s) => !['Auto-merge on', 'Stopped'].includes(s.word))
          .length,
      );
    const pills = [
      ...document.querySelectorAll<HTMLElement>('#pr-rows .review-pill'),
    ];
    expect(pills).toHaveLength(SAYS.length + 1);
    const measured: { width: number; clipped: boolean; covered: number }[] = [];
    for (const el of pills) {
      el.scrollIntoView({ block: 'center' });
      measured.push(
        (() => {
          const b = el.getBoundingClientRect();
          const y = b.top + b.height / 2;
          return {
            width: Math.round(b.width),
            clipped: el.scrollWidth > el.clientWidth,
            covered: [b.left + 2, b.left + b.width / 2, b.right - 2].filter(
              (x) => !el.contains(document.elementFromPoint(x, y)),
            ).length,
          };
        })(),
      );
    }
    // As wide as the same pill on a row with no auto-merge at all.
    expect(measured).toEqual(
      measured.map(() => ({
        width: measured[0].width,
        clipped: false,
        covered: 0,
      })),
    );
  });
}

// On a phone card the chip and the auto-merge switch share one line, so an
// armed card is no taller for it. At 320px they wrap and the toggle is full width.
for (const width of [320, 360, 390, 760]) {
  test(`a phone card has the toggle beside the armed chip at ${width}px`, async () => {
    const shapes = [
      ...PULLS.map((v) => ({ title: v.name, ...v.pr })),
      ...SAYS.map((s) => ({ title: s.name, ...s.pr })),
    ];
    await open(width, [
      pr(1, { title: 'Merge' }),
      ...shapes.map((shape, i) => pr(i + 2, shape)),
    ]);
    await expect.poll(() => all('.row-action-toggle')).toBe(shapes.length);
    const measured = rows().map((r) => {
      const box = (s: string) => r.querySelector(s)?.getBoundingClientRect();
      const chip = box('.wait-chip');
      const cancel = box('.row-action-toggle');
      const label = r.querySelector('.wait-chip-label, .swap .words');
      return {
        title: r.querySelector('.title-text')?.textContent ?? '',
        overflow: r.scrollWidth - r.clientWidth,
        cut: label ? label.scrollWidth - label.clientWidth : 0,
        ciBottom: box('.ci-pill')!.bottom,
        cellBottom: box('.status-cell')!.bottom,
        chip: chip && {
          top: chip.top,
          bottom: chip.bottom,
          left: chip.left,
          right: chip.right,
          centre: chip.top + chip.height / 2,
        },
        cancel: cancel && {
          left: cancel.left,
          bottom: cancel.bottom,
          height: cancel.height,
          centre: cancel.top + cancel.height / 2,
        },
      };
    });
    const armed = measured.slice(1);
    for (const r of armed) {
      const at = `${r.title}: ${JSON.stringify(r)}`;
      expect(r.overflow, at).toBeLessThanOrEqual(0);
      expect(r.cancel!.height, at).toBeGreaterThanOrEqual(44);
      // A plain wait draws no chip (#5886), and a stopped auto-merge is a text
      // line on a phone: the toggle is the row's own line.
      if (!r.chip || r.chip.bottom === 0) continue;
      expect(r.cut, at).toBeLessThanOrEqual(0);
      expect(r.chip!.top, at).toBeGreaterThanOrEqual(r.ciBottom);
      // At 320px the card has under 17.5rem: the toggle takes the line under
      // the chip, full width, as at large text (#5171, #5886).
      if (width === 320) {
        expect(r.cancel!.centre, at).toBeGreaterThan(r.chip!.bottom);
        // Under the chip it starts where the chip starts, and nothing takes a
        // line under it.
        expect(Math.abs(r.cancel!.left - r.chip!.left), at).toBeLessThanOrEqual(
          TOLERANCE,
        );
        expect(r.cellBottom - r.cancel!.bottom, at).toBeLessThanOrEqual(16);
        continue;
      }
      expect(
        Math.abs(r.chip!.centre - r.cancel!.centre),
        at,
      ).toBeLessThanOrEqual(TOLERANCE);
      expect(r.cancel!.left - r.chip!.right, at).toBeGreaterThanOrEqual(0);
      // Nothing takes a line under them.
      expect(r.cellBottom - r.chip!.bottom, at).toBeLessThanOrEqual(16);
    }
  });
}

// #4971 asks for no stacking: a chip that fits beside its CI pill stays there,
// however many counts the pill has.
for (const width of [1280, 1440, 1920]) {
  test(`a waiting armed row with two CI counts is one line at ${width}px`, async () => {
    await open(width, [
      pr(1, { title: 'Merge' }),
      pr(2, { title: 'Armed', ...CHIPPED }),
    ]);
    const armed = rowTitled('Armed');
    const centre = (selector: string) => {
      const b = one(selector, armed).getBoundingClientRect();
      return b.top + b.height / 2;
    };
    await expect
      .poll(() => Math.abs(centre('.wait-chip') - centre('.ci-pill')))
      .toBeLessThanOrEqual(TOLERANCE);
    const heights = rows().map((r) => r.getBoundingClientRect().height);
    expect(Math.abs(heights[0] - heights[1])).toBeLessThanOrEqual(1);
  });
}

// A redraw rebuilds every row, so each one has to know its line before the
// page puts the reader back: a wrap found a frame later makes the rows above
// taller and moves the reading row.
for (const anchoring of ['without', 'with']) {
  test(`a pushed change keeps the reading row still ${anchoring} native scroll anchoring`, async () => {
    const prs = Array.from({ length: 40 }, (_, i) =>
      // The Conflict chip is what leaves the wait chip no room on the CI
      // pill's line.
      pr(i + 1, {
        ...CHIPPED,
        ...COMMENTS,
        mergeStatus: 'conflicting',
        conflictConfirmed: true,
      }),
    );
    await open(1280, prs.slice(0, 25));
    const push = (pullRequests: unknown[]) =>
      stream?.onmessage?.({
        data: JSON.stringify(body(pullRequests, [forgeHealth('github')])),
      });
    await expect.poll(() => stream?.onmessage ?? null).not.toBeNull();
    // The pager, and its page size, show once there's a second page.
    push(prs);
    await expect
      .poll(() => document.querySelector('#pr-page-size'))
      .not.toBeNull();
    await userEvent.selectOptions(one('#pr-page-size'), '50');
    await expect.poll(() => rows().length).toBe(40);
    await expect.poll(() => all('.status-cell-armed-wrap')).toBe(40);
    const style = document.createElement('style');
    style.textContent = '* { overflow-anchor: none !important }';
    if (anchoring === 'without') document.head.appendChild(style);
    try {
      const reading = rows()[20];
      reading.scrollIntoView({ block: 'start' });
      const top = () => rows()[20].getBoundingClientRect().top;
      const before = top();

      push(prs.map((p, i) => (i === 39 ? { ...p, title: 'Changed' } : p)));
      await expect
        .poll(() => rows()[39].querySelector('.title-text')?.textContent)
        .toContain('Changed');
      // Two frames, so a fit left to the next one has run.
      await frames();
      expect(Math.abs(top() - before)).toBeLessThanOrEqual(2);
    } finally {
      style.remove();
    }
  });
}
