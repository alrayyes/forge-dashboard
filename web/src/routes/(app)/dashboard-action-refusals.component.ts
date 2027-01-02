import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { AXE_TAGS, dialogAxe } from '#lib/dialogs/dialog-axe.js';
import { actionError } from '../../../../tests/action-error-helper';
import {
  allowedActionsFixture,
  allowedActionsFor,
  kindFor,
  outputFor,
  type StandInPR,
  statusFor,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import Bots from './bots/+page.svelte';
import PullRequests from './pull-requests/+page.svelte';

// Close, Update branch, Enable auto-merge, and the Dependabot and Renovate
// rebases answer a refused request the way Merge does (#751): a structured
// ActionError with a `code` and a `message`. These tests stub that answer and
// check each action's row and toast render it. Which code a forge refusal
// earns is tested in Go (internal/api, internal/dashboard). The real Pull
// requests and Bots pages are mounted over a stand-in answer from
// /api/v1/dashboard.
// Moved whole from tests/pull-request-action-refusals.spec.ts (#5931): the
// pages only read the dashboard and post the request, so the component proves
// the same things.

const table = generated as { forges: Record<string, object> };

const REPO = 'alrayyes/forge-dashboard';
const MERGED = 'This pull request was already merged.';

interface MockPR {
  author: string;
  ci: string;
  mergeStatus: string;
  behind: boolean;
}

type Posted = { path: string; body: Record<string, unknown> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
let posts: Posted[] = [];
let refusal: { status: number; body: unknown } | null = null;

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

const ACTIONS = [
  '/api/v1/pull-requests/close',
  '/api/v1/pull-requests/update-branch',
  '/api/v1/pull-requests/auto-merge',
  '/api/v1/pull-requests/bot-rebase',
];

const refuse = (status: number, body: Record<string, unknown>) => {
  refusal = { status, body };
};

const media = (name?: string, value = '') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: name ? [{ name, value }] : [],
  });

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

const modal = () => document.querySelector('dialog[open]') as HTMLDialogElement;
const axeFor = dialogAxe(modal);

beforeEach(async () => {
  clearState();
  teachShippedForges();
  posts = [];
  refusal = null;
  // The live stream never connects: the page draws what the read answered.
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
    if (ACTIONS.includes(path)) {
      posts.push({ path, body: JSON.parse(String(init?.body)) });
      if (refusal) return Promise.resolve(json(refusal.body, refusal.status));
    }
    // A description no case here reads.
    if (path === '/api/v1/pull-requests/details')
      return Promise.resolve(json({ error: 'not found' }, 404));
    // Once an action was refused the board is not read again, so a later
    // answer can't put back a row the page changed by mistake.
    if (path.startsWith('/api/v1/dashboard') && posts.length > 0)
      return new Promise<Response>(() => {});
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 720);
});

afterEach(async () => {
  modal()?.close();
  axeFor.reset();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await media();
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const rowElement = () => document.querySelector('#pr-rows .row') as HTMLElement;
const row = () => page.elementLocator(rowElement());
const inRow = <E extends Element = HTMLElement>(selector: string) =>
  rowElement().querySelector<E & HTMLElement>(selector);
const textOf = (element: () => Element | null | undefined) => () =>
  element()?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
const rowFeedback = textOf(() => inRow('.row-feedback'));
const settled = textOf(() => inRow('.row-settled'));
const toasts = textOf(() => document.querySelector('#feedback-toasts'));
const errorToast = () =>
  document.querySelector('#feedback-toasts .feedback-toast[data-kind="error"]');

/** Answers the dashboard read with one pull request and draws its row. */
async function draw(over: Partial<MockPR> = {}) {
  const pr = {
    forge: 'github',
    repo: REPO,
    number: 42,
    title: 'A pull request',
    url: 'https://example.com/42',
    author: 'claude',
    draft: false,
    ci: 'pending',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    autoMergeEnabled: false,
    ...over,
  };
  // What the server adds to a pull request, from the same table the e2e
  // stand-in reads.
  const raw: StandInPR = pr;
  answer = dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests: [
      {
        ...pr,
        allowedActions: allowedActionsFor(raw),
        status: statusFor(raw),
        kind: kindFor(raw),
        outOfDate: outputFor(allowedActionsFixture, {
          forge: 'github',
          behind: pr.behind,
        }).outOfDate,
      },
    ],
    issues: [],
    readIntervalSeconds: 30,
  });
  // Bot pull requests are on the Bots page, not the main list (#1192).
  await render(/^(dependabot|renovate)/.test(pr.author) ? Bots : PullRequests);
  await expect
    .poll(() => document.querySelectorAll('#pr-rows .row').length)
    .toBe(1);
}

const dialog = () =>
  page.getByRole('dialog', { name: /^Pull request details/ });
const footer = () =>
  page.elementLocator(modal().querySelector('.details-footer') as HTMLElement);
const autoMergeSwitch = () =>
  dialog().getByRole('switch', { name: 'Auto-merge' });
const statePill = () =>
  page.elementLocator(
    modal().querySelector('#details-state-pill') as HTMLElement,
  );
const moreActions = () =>
  dialog().getByRole('button', { name: 'More actions' });
const closeItem = () =>
  page.getByRole('menuitem', { name: 'Close pull request', exact: true });
const renovateItem = () =>
  page.getByRole('menuitem', { name: 'Renovate: Rebase' });
const dependabotButton = () =>
  footer().getByRole('button', { name: 'Dependabot: Rebase' });

// The row's dialog, opened unless it already is.
async function openDialog() {
  if (modal()) return;
  await row()
    .getByRole('button', { name: /^#\d+ / })
    .click();
  await expect.element(dialog()).toBeVisible();
}

// Opens the dialog, starts the action and closes it again, so the row behind
// can be read and pressed.
async function viaDialog(act: () => Promise<void>) {
  await openDialog();
  await act();
  if (!modal()) return;
  await dialog().getByRole('button', { name: 'Close details' }).click();
  await expect.poll(modal).toBeNull();
}

async function closeFromPill() {
  await statePill().click();
  await closeItem().click();
}

type Driver = {
  name: string;
  path: string;
  pr?: Partial<MockPR>;
  // The accessible name of the action's button.
  button: string;
  // Clicks through to the request.
  act: () => Promise<void>;
  // Finds the action's button again, after a refusal.
  find: () => Promise<ReturnType<typeof page.getByRole>>;
  // The locked action is a note in the dialog, not a disabled button.
  lockNote?: boolean;
  // Where an action's lock leaves a Retry that re-checks the row instead of
  // a disabled button (Update branch).
  retryOnLock?: boolean;
  // A code only this action has, with the message the server sends.
  specific?: { code: string; message: string };
};

const close: Driver = {
  name: 'Close',
  path: '/api/v1/pull-requests/close',
  button: 'Close pull request',
  act: () => viaDialog(closeFromPill),
  // A Close that may be pressed is in the pill's menu.
  find: async () => {
    await openDialog();
    await statePill().click();
    return closeItem();
  },
  // A locked one has no menu: its reason is a note at the top of the body.
  lockNote: true,
};

const drivers: Driver[] = [
  close,
  {
    name: 'Update branch',
    path: '/api/v1/pull-requests/update-branch',
    pr: { behind: true, ci: 'success', mergeStatus: 'mergeable' },
    button: 'Update branch',
    // On the row (#8472); the pop-up's own is covered elsewhere.
    act: () => row().getByRole('button', { name: 'Update branch' }).click(),
    find: async () =>
      row().getByRole('button', { name: 'Update branch', exact: true }),
    retryOnLock: true,
    specific: {
      code: 'conflict',
      message: "Can't update cleanly. Resolve the conflict on the forge.",
    },
  },
  {
    name: 'Enable auto-merge',
    path: '/api/v1/pull-requests/auto-merge',
    button: 'Enable auto-merge',
    act: () => viaDialog(() => autoMergeSwitch().click()),
    find: async () => {
      await openDialog();
      return autoMergeSwitch();
    },
    specific: {
      code: 'auto_merge_not_allowed',
      message:
        "Auto-merge isn't allowed for this pull request. Turn it on in the repo's settings.",
    },
  },
  {
    name: 'Dependabot: Rebase',
    path: '/api/v1/pull-requests/bot-rebase',
    pr: { author: 'dependabot' },
    button: 'Dependabot: Rebase',
    act: () => viaDialog(() => dependabotButton().click()),
    find: async () => {
      await openDialog();
      return dependabotButton();
    },
  },
  {
    name: 'Renovate: Rebase',
    path: '/api/v1/pull-requests/bot-rebase',
    pr: { author: 'renovate[bot]' },
    button: 'Renovate: Rebase',
    act: () =>
      viaDialog(async () => {
        await moreActions().click();
        await renovateItem().click();
      }),
    // The bot rebase sits in the dialog's ⋯ menu (#7282), not its footer.
    find: async () => {
      await openDialog();
      await moreActions().click();
      return renovateItem();
    },
    specific: {
      code: 'label_missing',
      message:
        "The rebase label doesn't exist on this repo. Create it there first.",
    },
  },
];

// The action is pressed, and the request it posts is the one for this action.
async function start(d: Driver) {
  await draw(d.pr);
  await d.act();
  await expect.poll(() => posts.map((p) => p.path)).toEqual([d.path]);
  expect(posts[0].body).toMatchObject({ fullName: REPO, number: 42 });
}

// The action is locked and says why. A button is aria-disabled and described
// by the reason; the dialog's locked Close is a note at the top of its body.
async function expectLocked(d: Driver, reasons: RegExp[]) {
  if (d.lockNote) {
    await openDialog();
    const note = textOf(() => modal().querySelector('.details-lock-note'));
    await expect.poll(note).toContain(`${d.button} is locked`);
    for (const reason of reasons) await expect.poll(note).toMatch(reason);
    return;
  }
  const button = await d.find();
  await expect.element(button).toHaveAttribute('aria-disabled', 'true');
  for (const reason of reasons)
    await expect.element(button).toHaveAccessibleDescription(reason);
}

async function expectClickable(d: Driver) {
  const button = await d.find();
  await expect.element(button).toBeEnabled();
  await expect.element(button).not.toHaveAttribute('aria-disabled', 'true');
}

const retryButtons = () =>
  row().getByRole('button', { name: 'Retry' }).elements();

// Contrast inside an open modal dialog needs its own pass (#6795).
async function expectAxeClean() {
  if (modal()) {
    expect(await axeFor.clean(), 'axe').toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
    return;
  }
  const { violations } = await axe.run(document.body, { runOnly: AXE_TAGS });
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

// One scan per distinct state (rules/a11y.md), not one per action: the five
// drivers render the same toast and row feedback, so the first driver's scan
// covers the others for those. The locked button sits in different markup per
// driver (a menu item, a row button, a bot row), so every driver scans that
// state once (#1381). The whole set runs for one action too: the
// classification is Go's (internal/dashboard/action_refusal_test.go) and the
// rendering is shared, so the other four get a smoke set that proves each
// action is wired to it: already merged, rate limited, unknown (the idle
// failure path) and its specific lock where it has one (Dependabot has none:
// its GitHub App lock is tested in pull-request-dependabot-action.component.ts)
// (#1380).
describe.for(drivers)('$name explains a refusal from the server code', (d) => {
  const fullSet = d === close;

  test('already_merged: the row reads Merged and a polite toast says so', async () => {
    refuse(409, {
      error:
        'forgejo: PATCH x: cannot change state of this pull request, it was already merged',
      code: 'already_merged',
      message: MERGED,
    });
    await start(d);

    await expect.poll(settled).toBe('Merged');
    const toast = () =>
      document.querySelector('#feedback-toasts .feedback-toast');
    await expect.poll(textOf(toast)).toContain(`${REPO}#42`);
    expect(toast()?.textContent).toMatch(/already merged/i);
    expect(toast()?.getAttribute('data-kind')).toBe('success');
    expect(inRow('.row-feedback')).toBeNull();
    expect(document.querySelector('#error-banner')).toBeNull();
    expect(
      row().getByRole('button', { name: d.button, exact: true }).elements(),
    ).toHaveLength(0);
    if (fullSet) await expectAxeClean();
  });

  test('rate_limited: locks with no Retry and says when it resets, from resetsAt', async () => {
    refuse(429, {
      error: 'github: rate limit exceeded',
      code: 'rate_limited',
      message:
        "The forge's API rate limit is reached. Try again once it resets.",
      resetsAt: new Date(Date.now() + 20 * 60000).toISOString(),
    });
    await start(d);

    await expectLocked(d, [/rate limit reached/i, /in \d+ min/]);
    expect(retryButtons()).toHaveLength(0);
    await expect.poll(errorToast).not.toBeNull();
    await expect
      .element(page.elementLocator(errorToast() as HTMLElement))
      .toBeVisible();
    await expectAxeClean();
  });

  test('unknown: shows the forge text and keeps the action clickable', async () => {
    refuse(502, { error: 'x: EOF', code: 'unknown', message: 'EOF' });
    await start(d);

    await expect.poll(rowFeedback).toContain('EOF');
    // The row's line carries it at once, beside the toast.
    await expect
      .element(page.elementLocator(inRow('.row-feedback-text') as HTMLElement))
      .toBeVisible();
    // An unlocked failure is an error toast, not a page banner (the update
    // branch spec asserted this before its 502 test moved here, #1380).
    await expect.poll(toasts).toContain('EOF');
    expect(errorToast()).not.toBeNull();
    expect(document.querySelector('#error-banner')).toBeNull();
    await expectClickable(d);
    if (fullSet) await expectAxeClean();
  });

  // Declared only where it applies, not skipped: see mock-spec-baseline.test.ts.
  if (d.specific) {
    test('its own code: the server reason shows and the action locks', async () => {
      const specific = d.specific as NonNullable<Driver['specific']>;
      refuse(409, { error: 'x', ...specific });
      await start(d);

      await expect.poll(rowFeedback).toContain(specific.message);
      if (d.retryOnLock) {
        // The button is on the row (#8472), so the Retry that replaces it is
        // too.
        await expect
          .element(row().getByRole('button', { name: 'Retry' }))
          .toBeVisible();
        expect(
          row().getByRole('button', { name: d.button, exact: true }).elements(),
        ).toHaveLength(0);
        // Only the Retry variant is a state the other scans don't reach.
        await expectAxeClean();
      } else {
        await expectLocked(d, [new RegExp(specific.message)]);
      }
    });
  }
});

// The Merged badge is the Passed pill's shape in its own purple (#4406): a
// merge glyph and the word. axe skips a glyph and files text on a tint as
// incomplete, so the painted pair is read here too.
test.for([
  {
    mode: 'light',
    feature: 'prefers-color-scheme',
    value: 'light',
    color: 'rgb(109, 63, 192)',
    background: 'rgb(241, 234, 253)',
  },
  {
    mode: 'dark',
    feature: 'prefers-color-scheme',
    value: 'dark',
    color: 'rgb(183, 155, 240)',
    background: 'rgb(36, 26, 58)',
  },
  { mode: 'forced-colors', feature: 'forced-colors', value: 'active' },
])(
  'already_merged: the badge wears the Merged pair with a glyph and passes axe in $mode',
  async ({ feature, value, color, background }) => {
    await media(feature, value);
    refuse(409, { error: 'x', code: 'already_merged', message: MERGED });
    await start(close);

    await expect.poll(settled).toBe('Merged');
    const badge = inRow('.row-settled[data-state="merged"]') as HTMLElement;
    expect(
      badge.querySelector('svg.merged-glyph')?.getAttribute('aria-hidden'),
    ).toBe('true');
    const painted = () => getComputedStyle(badge);
    if (color === undefined) {
      // The tint is gone, so the 1px edge is all that sets the badge apart
      // from the row (#4455).
      expect(matchMedia('(forced-colors: active)').matches).toBe(true);
      expect(painted().borderTopWidth).toBe('1px');
      expect(painted().borderTopStyle).toBe('solid');
    } else {
      await expect.poll(() => painted().color).toBe(color);
      await expect.poll(() => painted().backgroundColor).toBe(background);
    }
    await expectAxeClean();
  },
);

test('already_closed: the row reads Closed', async () => {
  refuse(409, {
    error: 'x',
    code: 'already_closed',
    message: 'This pull request was closed without merging.',
  });
  await start(close);

  await expect.poll(settled).toBe('Closed');
  // Closed stays neutral, with no glyph (#4406).
  expect(inRow('.row-settled svg')).toBeNull();
  expect(getComputedStyle(inRow('.row-settled') as HTMLElement).color).not.toBe(
    'rgb(109, 63, 192)',
  );
  await expect.poll(toasts).toMatch(/already closed/i);
});

// The earlier line is another action's, so nothing but the clearing removes it:
// a second Close would only replace its own entry.
test('an earlier failure line clears once the PR is found merged', async () => {
  refuse(502, { error: 'x: EOF', code: 'unknown', message: 'EOF' });
  await start(drivers[1]);
  await expect.poll(rowFeedback).toContain('EOF');

  refuse(409, { error: 'x', code: 'already_merged', message: MERGED });
  await viaDialog(closeFromPill);

  await expect.poll(settled).toBe('Merged');
  expect(inRow('.row-feedback')).toBeNull();
  expect(posts).toHaveLength(2);
});

test('permission: locks with no Retry and points to Settings', async () => {
  refuse(403, {
    error: 'github: Forbidden',
    code: 'permission',
    message:
      'Missing permission — reconnect the account or check the App permissions in Settings.',
  });
  await start(close);

  await expectLocked(close, [/App permissions in Settings/]);
  expect(retryButtons()).toHaveLength(0);
});

test('a refusal with no code is treated as unknown and never says only "failed"', async () => {
  refuse(409, { error: 'x: something the forge said' });
  await start(close);

  // The raw string stays in the server log (#752): one plain sentence.
  await expect
    .poll(rowFeedback)
    .toContain('The forge refused this action and gave no reason.');
  expect(rowFeedback()).not.toContain('something the forge said');
  await expectClickable(close);
});

describe('Enable auto-merge with a transient refusal', () => {
  async function enable(code: string, message: string, raw: string) {
    refuse(502, { ...actionError({ error: raw, code, message }) });
    await draw();
    await viaDialog(() => autoMergeSwitch().click());
  }

  test('checks_pending keeps the button clickable: trying again once checks settle can work', async () => {
    await enable(
      'checks_pending',
      'GitHub reports this pull request as unstable: a non-required check is still running or has failed. Try again once it settles.',
      'github: graphql: Pull request is in unstable status',
    );

    await expect.poll(rowFeedback).toContain('Try again once it settles');
    // The toast says it in words, never with the raw GraphQL text (#621).
    await expect
      .poll(textOf(errorToast))
      .toContain('a non-required check is still running or has failed');
    expect(errorToast()?.textContent).not.toContain('graphql');
    await openDialog();
    await expect.element(autoMergeSwitch()).toBeEnabled();
    await expect
      .element(autoMergeSwitch())
      .not.toHaveAttribute('aria-disabled', 'true');
  });

  test('ready_to_merge points to Merge and locks', async () => {
    await enable(
      'ready_to_merge',
      "This pull request is already ready to merge, so there's nothing for auto-merge to wait for. Use Merge instead.",
      'github: graphql: Pull request is in clean status',
    );

    await expect.poll(rowFeedback).toContain('Use Merge instead');
    // The toast says it in words, never with the raw GraphQL text (#662).
    await expect.poll(textOf(errorToast)).toContain('already ready to merge');
    expect(errorToast()?.textContent).not.toContain('graphql');
    await openDialog();
    await expect
      .element(autoMergeSwitch())
      .toHaveAttribute('aria-disabled', 'true');
  });
});
