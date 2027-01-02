import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  allowedActionsFixture,
  allowedActionsFor,
  kindFor,
  outputFor,
  type StandInPR,
  statusFor,
} from '../../../tests/allowed-actions-stand-in';
import generated from '../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import Dashboard from './page/Dashboard.svelte';

// #805: a row renders the actions the server lists, and holds no copy of the
// rules. Each case below states `allowedActions` itself, in a way that
// disagrees with what the page used to work out from the raw fields, so
// passing proves the row follows the server's answer. The real Dashboard is
// mounted over a stand-in answer from /api/v1/dashboard, with the app's styles.
// Moved whole from tests/allowed-actions.spec.ts (#5931): the page only reads
// the dashboard, so the component proves the same things.

const table = generated as { forges: Record<string, object> };

type Item = Record<string, unknown>;
type Allowed = {
  action: string;
  primary?: boolean;
  blocked?: { code: string; message: string; next?: string };
};

function makePR(overrides: Item = {}): Item {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'A pull request',
    url: 'https://example.com/42',
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    ...overrides,
  };
}

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// What the pop-up reads about a pull request once it opens.
const none = { count: 0, logins: [] };
const details = {
  description: {
    text: '',
    truncated: false,
    edited: false,
    reactions: { thumbsUp: none, thumbsDown: none },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
};

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () => answer,
  '/api/v1/pull-requests/details': () => details,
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

// What the server adds to a pull request that does not state it (status, kind
// and outOfDate), from the same table the e2e stand-in read. The test's own
// allowedActions always win.
function served(item: Item): Item {
  const raw = item as unknown as StandInPR;
  return {
    allowedActions: allowedActionsFor(raw),
    status: statusFor(raw),
    kind: kindFor(raw),
    outOfDate: outputFor(allowedActionsFixture, {
      forge: 'github',
      behind: raw.behind,
      empty: raw.empty,
    }).outOfDate,
    ...item,
  };
}

const within = (el: Element) => page.elementLocator(el);

// Dependabot and Renovate pull requests are on the Bots page (#1192).
async function open(pr: Item) {
  answer = {
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests: [served(pr)],
    issues: [],
    openIssueCount: 0,
    hiddenDrafts: 0,
    readIntervalSeconds: 30,
  };
  await render(Dashboard, {
    view: /^(dependabot|renovate)/.test(String(pr.author)) ? 'bots' : 'pulls',
  });
  await expect
    .poll(() => document.querySelectorAll('#pr-rows > .row').length)
    .toBe(1);
  return document.querySelector('#pr-rows > .row') as HTMLElement;
}

const withActions = (actions: Allowed[]) => makePR({ allowedActions: actions });

// The row's details dialog, opened by the title button (#1690).
async function openDialog(row: Element) {
  await within(row)
    .getByRole('button', { name: /^#\d+ / })
    .click();
  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect.element(dialog).toBeVisible();
  return dialog;
}

// The dialog's footer: the actions the row offers, primary first and Close
// last.
async function footerOf(row: Element) {
  const dialog = await openDialog(row);
  const footer = dialog.element().querySelector('.details-footer');
  expect(footer, 'the dialog has a footer').not.toBeNull();
  return within(footer as Element);
}

// The row draws one control (#943 step 3): the action the server marks
// primary, or, with none primary and Merge locked, the greyed Merge with its
// reason, or a Renovate rebase that is already waiting, or nothing. Everything
// else is in the pop-up's footer.
const ROW_ACTION =
  /^(Merge|Update branch|Close pull request|Auto-merge|Enable auto-merge|Cancel auto-merge|Dependabot: |Renovate: |Cancel Renovate rebase)/;
const rowActions = (row: Element) =>
  [
    ...within(row).getByRole('button', { name: ROW_ACTION }).elements(),
    ...within(row).getByRole('switch', { name: ROW_ACTION }).elements(),
  ]
    .sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    )
    .map((el) => (el.textContent ?? '').trim());

const mergeButton = (scope: Element) =>
  within(scope).getByRole('button', { name: 'Merge', exact: true });

test('the primary action is the only one drawn, however many are offered', async () => {
  const row = await open(
    withActions([
      { action: 'merge', primary: true },
      { action: 'auto_merge' },
      { action: 'close' },
    ]),
  );
  expect(rowActions(row)).toEqual(['Merge']);
});

test('with no primary and Merge locked for a reason a person can act on, the row shows the locked Merge and its reason', async () => {
  const row = await open(
    withActions([
      {
        action: 'merge',
        blocked: {
          code: 'blocked_by_protection',
          message: 'A required review is missing',
        },
      },
      { action: 'auto_merge' },
      { action: 'close' },
    ]),
  );
  expect(rowActions(row)).toEqual(['Merge']);
  await expect
    .element(mergeButton(row))
    .toHaveAttribute('aria-disabled', 'true');
  expect(row.textContent).toContain('A required review is missing');
});

test('with no primary and Merge only waiting on CI, the row shows the Auto-merge switch, not a locked Merge (#4663)', async () => {
  const row = await open(
    withActions([
      {
        action: 'merge',
        blocked: {
          code: 'checks_pending',
          message: 'Waiting for CI to finish',
        },
      },
      { action: 'auto_merge' },
      { action: 'close' },
    ]),
  );
  expect(rowActions(row)).toEqual(['Auto-merge']);
  // The CI pill says it; no chip repeats it (#5886).
  expect(row.querySelectorAll('.wait-chip')).toHaveLength(0);
  expect(row.textContent).not.toContain('Waiting for CI');
});

test("a blocked Merge shows the server's own reason and what unlocks it", async () => {
  // Raw fields say a clean, passing, mergeable pull request.
  const row = await open(
    withActions([
      {
        action: 'merge',
        blocked: {
          code: 'blocked_by_protection',
          message: 'Server says no',
          next: 'Server says wait',
        },
      },
      { action: 'close' },
    ]),
  );

  expect(row.textContent).toContain('Server says no');
  expect(row.textContent).toContain('Server says wait');
  await expect
    .element(mergeButton(row))
    .toHaveAttribute('aria-disabled', 'true');
});

test("Update branch listed as blocked is locked with the server's reason", async () => {
  const row = await open(
    makePR({
      behind: true,
      allowedActions: [
        { action: 'merge' },
        {
          action: 'update_branch',
          blocked: { code: 'conflict', message: 'Server conflict words' },
        },
        { action: 'close' },
      ],
    }),
  );
  // A blocked Update branch is locked on the row and in the pop-up's footer,
  // each with the server's reason behind its info button (#8472).
  const bar = () => row.querySelector('.row-action-bar') as HTMLElement;
  const update = within(bar()).getByRole('button', {
    name: 'Update branch',
    exact: true,
  });
  await expect.element(update).toHaveAttribute('aria-disabled', 'true');
  await expect
    .element(update)
    .toHaveAccessibleDescription('Server conflict words');
  await within(bar())
    .getByRole('button', { name: 'Why Update branch is locked', exact: true })
    .click();
  await expect
    .element(
      within(row)
        .getByRole('status')
        .filter({ hasText: 'Server conflict words' }),
    )
    .toBeVisible();
  const footer = await footerOf(row);
  const inFooter = footer.getByRole('button', {
    name: 'Update branch',
    exact: true,
  });
  await expect.element(inFooter).toHaveAttribute('aria-disabled', 'true');
  await expect
    .element(inFooter)
    .toHaveAccessibleDescription('Server conflict words');
});

test('a Dependabot-authored pull request with none listed has no Dependabot actions', async () => {
  const row = await open(
    makePR({
      author: 'dependabot',
      allowedActions: [{ action: 'merge' }, { action: 'close' }],
    }),
  );
  expect(
    within(row)
      .getByRole('button', { name: /^Dependabot:/ })
      .elements(),
  ).toHaveLength(0);
  expect(
    (await footerOf(row))
      .getByRole('button', { name: /^Dependabot:/ })
      .elements(),
  ).toHaveLength(0);
});

test('Renovate rebase shows when listed, whoever authored the pull request', async () => {
  // The row follows the server's list, not a guess from the author's name.
  const row = await open(
    makePR({
      author: 'a-person',
      allowedActions: [
        { action: 'merge' },
        { action: 'bot_rebase' },
        { action: 'close' },
      ],
    }),
  );
  await openDialog(row);
  const more = page
    .getByRole('dialog', { name: /^Pull request details/ })
    .getByRole('button', { name: 'More actions' });
  if (more.elements().length > 0) {
    if (more.element().getAttribute('aria-expanded') !== 'true')
      await more.click();
  }
  await expect
    .element(page.getByRole('menuitem', { name: 'Renovate: Rebase' }))
    .toBeVisible();
});
