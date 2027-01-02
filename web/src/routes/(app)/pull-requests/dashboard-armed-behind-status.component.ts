import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { detailsCache } from '#lib/data/details-cache.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { AXE_TAGS } from '#lib/dialogs/dialog-axe.js';
import { dashboardBody } from '../../../../../tests/dashboard-body-helper';
import fixture from '../../../../../tests/generated/behind-status.json';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import { rateLimit } from '../../../../../tests/rate-limit-mock';
import PullRequests from './+page.svelte';

// #3428: an armed pull request that is behind says whether being behind is
// what holds it. Where the repo requires up-to-date branches the forge waits
// for someone to update the branch, so the toggle's description says so. Update
// branch is on the row (#6370) and in the pop-up. Where it doesn't, being
// behind is noise and the real hold (here a cancelled run) is named. A plain
// armed wait draws no chip on the row (#5886).
// The server sends the facts and the status code; the wording is checked in
// web/src/lib/wait-chip.test.ts and the rule in the Go tests. The real Pull
// requests page is mounted over a stand-in server, with the app's styles.
// Moved whole from tests/armed-behind-status.spec.ts (#5931): the page only
// reads the dashboard.

const table = generated as { forges: Record<string, object> };

type MockPR = Record<string, unknown>;

// The pull requests are the ones the server builds, from
// tests/generated/behind-status.json (#3601), so a field the server stops
// sending fails here instead of passing against a hand-written payload.
function armedBehind(overrides: MockPR = {}): MockPR {
  return { ...fixture.pullRequests.strict, ...overrides };
}

const cancelledMessage = fixture.pullRequests.notStrict.autoMerge.message;

// `forge-health-helper` imports Playwright, so the entry is built here.
const health = (forge: string, extra: MockPR = {}) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...extra,
});

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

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

function respond(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input instanceof Request ? input.url : input);
  const path = new URL(url, window.location.origin).pathname;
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

let close = async () => {};

beforeEach(() => {
  clearState();
  detailsCache.clear();
  teachShippedForges();
  // No live stream: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = respond as typeof fetch;
  window.scrollTo(0, 0);
});

afterEach(async () => {
  await close();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  clearState();
  resetForgeCapabilities();
  const missed = unstubbed;
  unstubbed = [];
  expect(missed, 'requests with no stubbed answer').toEqual([]);
});

const one = (selector: string, within: ParentNode = document) => {
  const found = within.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const all = (selector: string, within: ParentNode = document) =>
  within.querySelectorAll(selector).length;
const row = () => one('#pr-rows > .row');
const locate = (element: Element) => page.elementLocator(element);
const toggle = () =>
  locate(row()).getByRole('switch', { name: 'Auto-merge', checked: true });
const update = () =>
  locate(row()).getByRole('button', { name: 'Update branch', exact: true });
const pageWidth = () => document.documentElement.scrollWidth;

async function open(
  pr: MockPR,
  forge: MockPR = health(pr.forge as string),
  width = 1280,
  height = 900,
) {
  await close();
  resetDashboardRead();
  await page.viewport(width, height);
  answer = dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forge],
    pullRequests: [pr],
    issues: [],
    openIssueCount: 0,
    repos: [],
    hiddenDrafts: 0,
  });
  // The page sits in the layout's <main>, whose width the columns share.
  const target = document.body.appendChild(document.createElement('main'));
  const view = await render(PullRequests, { target });
  close = async () => {
    close = async () => {};
    await view.unmount();
    target.remove();
  };
  await expect.poll(() => all('#pr-rows > .row')).toBe(1);
  await document.fonts.ready;
}

async function openDialog() {
  await locate(row())
    .getByRole('button', { name: /^#\d+ / })
    .click();
  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect.element(dialog).toBeVisible();
  return dialog;
}

async function passesAxe(why: string, within: Element = document.body) {
  const { violations } = await axe.run(within, { runOnly: AXE_TAGS });
  expect(
    violations.map((v) => `${v.id}: ${v.help}`),
    why,
  ).toEqual([]);
}

describe('an armed pull request that is behind (#3428)', () => {
  test('where the dashboard updates the branch for auto-merge, it says so and the switch names why (#7082)', async () => {
    await open(
      armedBehind({
        autoUpdate: { enabled: true, source: 'autoMerge', unavailable: null },
      }),
    );
    await expect
      .element(toggle())
      .toHaveAccessibleDescription(
        'Waiting for update: The dashboard will update the branch. Auto-merge is waiting for that.',
      );
    const dialog = await openDialog();
    const auto = dialog.getByRole('switch', { name: 'Auto-update' });
    await expect.element(auto).toBeChecked();
    await expect
      .element(auto)
      .toHaveAccessibleDescription(
        'On because auto-merge is set. Changing it here applies to this pull request only.',
      );
  });

  test('switched off for the pull request, it says the merge is stuck and offers Update branch', async () => {
    await open(armedBehind());
    // The pressed toggle says it is on; the wait is its description (#5886).
    expect(all('.wait-chip', row())).toBe(0);
    await expect
      .element(toggle())
      .toHaveAccessibleDescription(
        'Waiting for update: Update the branch to merge. Auto-merge is stuck until then.',
      );
    expect(row().textContent).not.toContain('Waiting for CI');
    await expect.element(update()).toBeVisible();

    await openDialog();
    await expect
      .element(
        locate(one('dialog[open] .details-footer')).getByRole('button', {
          name: 'Update branch',
        }),
      )
      .toBeVisible();
  });

  test('where the repo does not require it, being behind is not blamed and the cancelled run is named', async () => {
    await open(armedBehind(fixture.pullRequests.notStrict));

    // The row offers Update branch beside the toggle, and no chip (#6360).
    expect(all('.wait-chip', row())).toBe(0);
    await expect.element(update()).toBeVisible();
    await expect
      .element(toggle())
      .toHaveAccessibleDescription(`Waiting for CI. ${cancelledMessage}`);
    expect(row().textContent).not.toContain('Waiting for update');
    expect(all('.merge-pill.behind', row())).toBe(0);
  });

  test('a refused update (conflict) stays stopped and the armed state stays visible', async () => {
    await open(
      armedBehind({
        mergeStatus: 'conflicting',
        autoMerge: {
          state: 'stopped',
          code: 'conflict',
          message:
            'Auto-merge stopped: merge conflict. Resolve it on the forge and it carries on.',
        },
        allowedActions: [
          {
            action: 'update_branch',
            blocked: {
              code: 'conflict',
              message: 'Conflicts need fixing by hand.',
            },
          },
          { action: 'cancel_auto_merge' },
          { action: 'close' },
        ],
      }),
    );

    // The conflict is the Conflict chip's to say: no Stopped chip on top
    // (#6482), and the switch's description keeps the server's words.
    expect(all('.merge-pill.stopped', row())).toBe(0);
    await expect
      .element(toggle())
      .toHaveAccessibleDescription(
        /Auto-merge stopped: merge conflict\. Resolve it on GitHub and it carries on\./,
      );
  });

  // One test loops both themes and the phone, tablet and desktop widths: the
  // page is the same code in each.
  test('each state fits and has no axe violations in light and dark on a phone, a tablet and a desktop', {
    timeout: 90_000,
  }, async () => {
    const failure = {
      code: 'conflict',
      reason: 'The base branch conflicts with this one.',
      failedAt: '2026-12-12T10:00:00Z',
      retryAt: '2026-12-12T11:00:00Z',
    };
    const states = {
      stuck: armedBehind(),
      updating: armedBehind({
        autoUpdate: {
          enabled: true,
          source: 'autoMerge',
          unavailable: null,
        },
      }),
      failed: armedBehind({
        autoUpdate: {
          enabled: true,
          source: 'autoMerge',
          unavailable: null,
          failure,
        },
      }),
    };
    for (const [state, pr] of Object.entries(states))
      for (const scheme of ['light', 'dark'] as const) {
        for (const [name, width, height] of [
          ['phone', 390, 844],
          ['tablet', 768, 1024],
          ['desktop', 1280, 800],
        ] as const) {
          const where = `${state}, ${name} in ${scheme}`;
          await cdp().send('Emulation.setEmulatedMedia', {
            features: [{ name: 'prefers-color-scheme', value: scheme }],
          });
          await open(pr, health(pr.forge as string), width, height);
          // The case is the one its name says.
          expect(document.documentElement.clientWidth, where).toBe(width);
          expect(
            matchMedia('(prefers-color-scheme: dark)').matches,
            where,
          ).toBe(scheme === 'dark');

          await expect.element(toggle(), { message: where }).toBeVisible();
          expect(pageWidth(), where).toBeLessThanOrEqual(width);
          await passesAxe(where);

          await openDialog();
          const dialog = one('dialog[open]');
          await passesAxe(`${where}, dialog`, dialog);
          expect(
            dialog.scrollWidth,
            `${where}, dialog width`,
          ).toBeLessThanOrEqual(dialog.clientWidth);
        }
      }
  });
});

// #6339: a behind row says so, by its Update branch button or by the chip. The
// shape is a pull request whose checks are still running, which has no status
// block.
const armedRunning = () =>
  armedBehind({
    ci: 'pending',
    mergeStatus: 'blocked',
    status: { code: 'checks_pending', message: 'Waiting for CI to finish' },
    autoMerge: {
      state: 'waiting',
      code: 'checks_pending',
      message: 'Auto-merge is waiting for checks to finish.',
    },
    allowedActions: [
      {
        action: 'merge',
        blocked: {
          code: 'checks_pending',
          message: 'Waiting for CI to finish',
        },
      },
      { action: 'close' },
      { action: 'update_branch' },
      { action: 'cancel_auto_merge' },
    ],
  });

// A spent rate limit takes Update branch off the row.
const spent = (pr: MockPR) => {
  const reset = new Date(Date.now() + 20 * 60_000).toISOString();
  return health(pr.forge as string, {
    rateLimits: ['graphql', 'rest'].map((name) => ({
      name,
      ...rateLimit(5000, 0, reset),
    })),
  });
};

test('an armed, behind row says so with its button and no pill, whatever it waits on (#6339, #6370)', async () => {
  for (const code of ['checks_pending', 'review_required']) {
    await open({
      ...armedRunning(),
      autoMerge: { state: 'waiting', code, message: 'Auto-merge is waiting.' },
    });
    await expect.element(update(), { message: code }).toBeVisible();
    expect(all('.merge-pill.behind', row()), code).toBe(0);
    expect(row().textContent, code).not.toMatch(/out of date/i);
  }
});

test('an armed, behind row with no button keeps Behind main as hidden text on a phone, a tablet and a desktop (#6339)', async () => {
  for (const width of [390, 768, 1280]) {
    const where = `${width}px`;
    await open(armedRunning(), spent(armedRunning()), width);

    expect(update().elements(), where).toHaveLength(0);
    expect(all('.merge-pill.behind', row()), where).toBe(0);
    expect(one('.status-cell > .sr-only', row()).textContent, where).toContain(
      'Behind main',
    );
    expect(pageWidth(), where).toBeLessThanOrEqual(width);
    await passesAxe(where);
  }
});

// The rate limit takes the button away, and the queued wait chip already says
// the fix is under way, armed or not.
test('a behind row with a fix queued for the reset adds no Behind chip (#6339)', async () => {
  const pr = armedRunning();
  const unarmed = {
    autoMergeEnabled: false,
    autoMerge: undefined,
    allowedActions: [{ action: 'close' }, { action: 'update_branch' }],
  };
  for (const [action, shape] of [
    ['update_branch', { ...pr, ...unarmed } as MockPR],
    ['bot_rebase', pr as MockPR],
  ] as const) {
    await open(
      {
        ...shape,
        queued: {
          id: 'q1',
          action,
          forge: pr.forge,
          fullName: pr.repo,
          number: pr.number,
          status: 'queued',
          runAt: new Date(Date.now() + 20 * 60_000).toISOString(),
          createdAt: new Date().toISOString(),
        },
      },
      spent(pr),
    );

    await expect
      .element(locate(one('.wait-chip', row())), { message: action })
      .toBeVisible();
    expect(all('.merge-pill.behind', row()), action).toBe(0);
  }
});

// A stacked child is behind like any other: the server lists Update branch for
// it, so its row says so by that button, armed or not.
test('a behind stacked child says so by its button, armed or not (#6339)', async () => {
  const stacked = {
    stackedOn: { number: 1, url: 'https://example.com/pull/1' },
    status: {
      code: 'stacked',
      message: 'Stacked on #1. Merge that one first.',
    },
  };

  await open({
    ...armedRunning(),
    ...stacked,
    autoMergeEnabled: false,
    autoMerge: undefined,
    allowedActions: [{ action: 'close' }, { action: 'update_branch' }],
  });
  await expect.element(update()).toBeVisible();
  expect(row().textContent).not.toMatch(/out of date/i);

  await open({ ...armedRunning(), ...stacked });
  await expect.element(update()).toBeVisible();
  expect(row().textContent).not.toMatch(/out of date/i);
});

// #6429: Update branch and the toggle share the action column (#8472), in
// the same order armed or not, so two rows never put the pair in opposite
// order.
test('the Auto-merge switch and Update branch keep their order, armed or not, on a phone, a tablet and a desktop (#6429)', async () => {
  const unarmed: MockPR = {
    ...armedRunning(),
    autoMergeEnabled: false,
    autoMerge: undefined,
    allowedActions: [
      ...(armedRunning().allowedActions as MockPR[]).slice(0, 3),
      { action: 'auto_merge' },
    ],
  };
  for (const width of [390, 768, 1280]) {
    for (const [state, pr] of [
      ['armed', armedRunning()],
      ['unarmed', unarmed],
    ] as const) {
      const where = `${state} at ${width}px`;
      await open(pr, health(pr.forge as string), width);
      const auto = locate(row()).getByRole('switch', { name: 'Auto-merge' });
      await expect.element(update(), { message: where }).toBeVisible();

      const bar = locate(one('.row-action-bar', row()));
      await expect
        .element(
          bar.getByRole('button', { name: 'Update branch', exact: true }),
          { message: where },
        )
        .toBeVisible();
      await expect
        .element(bar.getByRole('switch', { name: 'Auto-merge' }), {
          message: where,
        })
        .toBeVisible();

      // Tab order: the switch comes first, then Update branch, and back.
      (auto.element() as HTMLElement).focus();
      await userEvent.tab();
      expect(document.activeElement, where).toBe(update().element());
      await userEvent.tab({ shift: true });
      expect(document.activeElement, where).toBe(auto.element());

      await passesAxe(where);
    }
  }
});
