import axe from 'axe-core';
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
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import { AXE_TAGS, dialogAxe } from '../dialogs/dialog-axe';
import Dashboard from './Dashboard.svelte';

// What a pull request row and its details dialog offer in each merge state
// (#705): Merge clickable when the forge says it can go, locked with a visible
// reason when it can't, and Close in the dialog. The real Dashboard is mounted
// over a stand-in answer from /api/v1/dashboard, with the app's styles.
// Moved whole from tests/pull-request-merge-states.spec.ts (#5931): the page
// only reads the dashboard, so the component proves the same things.

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
let merges = 0;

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
  merges = 0;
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
    if (path === '/api/v1/pull-requests/merge') {
      merges += 1;
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    // The dialog asks for the description, which no case here reads.
    if (path === '/api/v1/pull-requests/details')
      return Promise.resolve(json({ error: 'not found' }, 404));
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 720);
});

afterEach(() => {
  modal()?.close();
  axeFor.reset();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

/** Answers the dashboard read with one pull request and draws its row. */
async function draw(
  over: Record<string, unknown> = {},
  view: 'bots' | 'pulls' = 'pulls',
) {
  const pr = {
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
    ...over,
  };
  // What the server adds to a pull request, from the same table the e2e
  // stand-in reads.
  const raw = pr as unknown as StandInPR;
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
        allowedActions: allowedActionsFor(raw),
        status: statusFor(raw),
        kind: kindFor(raw),
        outOfDate: outputFor(allowedActionsFixture, raw).outOfDate,
        ...pr,
      },
    ],
    issues: [],
    readIntervalSeconds: 30,
  });
  await render(Dashboard, { view });
  await expect
    .poll(() => document.querySelectorAll('#pr-rows .row').length)
    .toBe(1);
  return document.querySelector('#pr-rows .row') as HTMLElement;
}

const inRow = (row: HTMLElement) => page.elementLocator(row);
const mergeIn = (row: HTMLElement) =>
  inRow(row).getByRole('button', { name: 'Merge', exact: true });
const waitingWords = (row: HTMLElement) =>
  inRow(row).getByText('Waiting for CI');

const dialog = () =>
  page.getByRole('dialog', { name: /^Pull request details/ });

async function openDialog(row: HTMLElement) {
  await inRow(row)
    .getByRole('button', { name: /^#\d+ / })
    .click();
  await expect.element(dialog()).toBeVisible();
}

// Close lives in the menu of the dialog's state pill (#7278).
async function expectCloseInMenu() {
  const pill = () =>
    document.querySelector('#details-state-pill') as HTMLElement;
  await page.elementLocator(pill()).click();
  await expect.element(pill()).toHaveAttribute('aria-expanded', 'true');
  await expect
    .element(
      dialog().getByRole('menuitem', {
        name: 'Close pull request',
        exact: true,
      }),
    )
    .toBeVisible();
}

async function closeDialog() {
  await dialog()
    .getByRole('button', { name: 'Close details' })
    .click({ force: true });
  await expect.poll(() => modal()).toBeNull();
}

// #4528, #5886: a row that only waits on CI has no locked Merge, no status
// block and no chip, armed or not. The CI pill says it.
test('waiting on CI draws no wait words or locked Merge, armed or not', async () => {
  const row = await draw({
    ci: 'pending',
    autoMergeEnabled: true,
    autoMerge: {
      state: 'waiting',
      code: 'checks_pending',
      message: 'Waiting for checks.',
    },
  });

  expect(row.querySelectorAll('.wait-chip')).toHaveLength(0);
  expect(waitingWords(row).elements()).toHaveLength(0);
  expect(mergeIn(row).elements()).toHaveLength(0);
});

// One journey for a blocked Merge. Which states block it, and the words for
// each, are the server's and are pinned in Go (TestAllowedActions and
// TestAllowedActions_BlockedMergeReasonPerState): the page prints the reason
// it is given.
test('a blocked Merge is locked with the visible reason, described to assistive tech, focusable and inert', async () => {
  const row = await draw({ mergeStatus: 'blocked' });
  const merge = mergeIn(row);
  await expect.element(merge).toHaveAttribute('aria-disabled', 'true');
  await expect
    .element(
      inRow(row).getByText('Blocked by the forge', { exact: false }).first(),
    )
    .toBeVisible();
  await expect
    .element(merge)
    .toHaveAccessibleDescription(/Blocked by the forge/);
  expect(
    inRow(row).getByRole('button', { name: 'Retry' }).elements(),
  ).toHaveLength(0);

  (merge.element() as HTMLElement).focus();
  await expect.element(merge).toHaveFocus();

  // force: the click landing on an aria-disabled button is the whole point.
  await merge.click({ force: true });
  expect(
    inRow(row).getByRole('button', { name: 'Confirm merge?' }).elements(),
  ).toHaveLength(0);
  expect(merges).toBe(0);

  // Close stays off the row while Merge is locked; it is in the dialog.
  expect(
    inRow(row)
      .getByRole('button', { name: 'Close pull request', exact: true })
      .elements(),
  ).toHaveLength(0);
  await openDialog(row);
  await expectCloseInMenu();
});

// The page prints the reason it is given, whatever the state.
test('a blocked pull request shows a locked Merge with the reason in its description', async () => {
  const merge = mergeIn(await draw({ mergeStatus: 'blocked' }));
  await expect.element(merge).toHaveAttribute('aria-disabled', 'true');
  await expect.element(merge).toHaveAccessibleDescription(/blocked/i);
});

// A confirmed conflict shows its warning alone on the row (#3770); the pop-up
// shows the conflict as a red note and has no Merge.
test('a conflicting pull request shows the warning, no Merge on the row, and a red note with no Merge in the dialog', async () => {
  const row = await draw({ mergeStatus: 'conflicting' });
  // #7032: the warning is the Conflict chip on the row.
  await expect
    .poll(() =>
      row.querySelector('.merge-pill.conflicting')?.textContent?.trim(),
    )
    .toBe('Conflict');
  expect(mergeIn(row).elements()).toHaveLength(0);

  await openDialog(row);
  const note = () => document.querySelector('.details-conflict') as HTMLElement;
  await expect.poll(note).not.toBeNull();
  await expect.element(note()).toBeVisible();
  // The note's text wraps in the markup, so whitespace is folded first.
  expect(note().textContent?.replace(/\s+/g, ' ')).toContain('Conflict with');
  expect(
    dialog().getByRole('button', { name: 'Merge', exact: true }).elements(),
  ).toHaveLength(0);
});

test('ready: Merge is clickable with no reason shown, and Close is in the dialog beside the Hide items', async () => {
  const row = await draw();
  const merge = mergeIn(row);
  await expect.element(merge).toBeEnabled();
  await expect.element(merge).not.toHaveAttribute('aria-disabled', 'true');
  expect(row.querySelectorAll('.row-action-note')).toHaveLength(0);

  // Close shares the dialog with the Hide items (#841).
  await openDialog(row);
  await expectCloseInMenu();
  await closeDialog();

  await merge.click();
  await expect
    .element(inRow(row).getByRole('button', { name: 'Confirm merge?' }))
    .toBeVisible();
});

test('a Renovate pull request waiting on CI keeps its bot layout, with no wait words and Close in the dialog', async () => {
  // Bot pull requests are on the Bots page, not the main list (#1192).
  const row = await draw(
    {
      author: 'renovate[bot]',
      title: 'chore(deps): update dependency foo to v2',
      ci: 'pending',
    },
    'bots',
  );
  // Only waiting on CI, so the pill says it: no chip and no locked Merge
  // (#4528, #5886).
  expect(waitingWords(row).elements()).toHaveLength(0);
  expect(mergeIn(row).elements()).toHaveLength(0);
  await openDialog(row);
  await expectCloseInMenu();
});

test.for([
  { name: 'blocked', over: { mergeStatus: 'blocked' } },
  { name: 'ready', over: {} },
])('$name: no axe-core violations', async ({ over }) => {
  await expect.element(mergeIn(await draw(over))).toBeVisible();

  const { violations } = await axe.run(document.body, { runOnly: AXE_TAGS });
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});

test('axe-core finds nothing with the dialog open on a waiting row', async () => {
  await openDialog(await draw({ ci: 'pending' }));

  expect(await axeFor.clean(), 'axe').toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
});
