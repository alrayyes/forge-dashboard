import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  allowedActionsFor,
  kindFor,
  type StandInPR,
  statusFor,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import { dialogAxe } from '../dialogs/dialog-axe';
import Dashboard from './Dashboard.svelte';

// Renovate's rebase control, from the row's details dialog to the queued
// status on the row. The real Dashboard is mounted over a stand-in answer from
// /api/v1/dashboard, with the app's styles. Bot pull requests are listed on
// the Bots view, not on the pull requests one (#1192).
// Moved whole from tests/pull-request-renovate-rebase.spec.ts (#5931): the
// page only reads the dashboard and posts the request, so the component proves
// the same things.

const table = generated as { forges: Record<string, object> };

type Forge = 'github' | 'forgejo';
type Answer = () => Response | Promise<Response>;

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
let requests: unknown[] = [];
let rebaseAnswer: Answer;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const accepted = () => new Response(null, { status: 204 });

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
  requests = [];
  rebaseAnswer = accepted;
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
    if (path === '/api/v1/pull-requests/bot-rebase') {
      requests.push(JSON.parse(String(init?.body)));
      return Promise.resolve(rebaseAnswer());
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

/** Answers the dashboard read with one Renovate pull request and draws it. */
async function draw(
  over: Record<string, unknown> = {},
  view: 'bots' | 'pulls' = 'bots',
) {
  const forge = (over.forge ?? 'github') as Forge;
  const pr = {
    forge,
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'Update dependency some-package to v2',
    url: 'https://example.com/42',
    author: 'renovate[bot]',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    ...over,
  };
  // What the server adds to a pull request, from the same table the e2e
  // stand-in reads.
  const raw = pr as unknown as StandInPR;
  answer = dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge,
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges[forge] },
      },
    ],
    pullRequests: [
      {
        allowedActions: allowedActionsFor(raw),
        status: statusFor(raw),
        kind: kindFor(raw),
        ...pr,
      },
    ],
    issues: [],
  });
  await render(Dashboard, { view });
  await expect
    .poll(() => document.querySelectorAll('#pr-rows .row').length)
    .toBe(1);
  return document.querySelector('#pr-rows .row') as HTMLElement;
}

const details = () =>
  page.getByRole('dialog', { name: /^Pull request details/ });
const moreActions = () =>
  details().getByRole('button', { name: 'More actions' });
const rebaseItem = () =>
  page.getByRole('menuitem', { name: 'Renovate: Rebase' });
const rowRebase = (row: HTMLElement) =>
  page.elementLocator(row).getByRole('button', { name: 'Renovate: Rebase' });

// Renovate: Rebase is in the row's details dialog (#527), in its ⋯ menu
// (#7282). This opens both, as a person would.
async function openMenu(row: HTMLElement) {
  await page
    .elementLocator(row)
    .getByRole('button', { name: /^#\d+ / })
    .click();
  await expect.element(details()).toBeVisible();
  await moreActions().click();
}

async function press(row: HTMLElement) {
  await openMenu(row);
  await rebaseItem().click();
}

const textOf =
  (selector: string, within: ParentNode = document) =>
  () =>
    within.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ??
    null;

test.for([
  {
    name: 'a Renovate-authored GitHub pull request shows the button',
    over: {},
  },
  {
    name: 'a Renovate-authored Forgejo pull request also shows the button, since Renovate runs on both forges',
    over: { forge: 'forgejo' },
  },
  {
    name: 'the renovate GitHub App author form (bare GraphQL slug) also shows the button',
    over: { author: 'renovate' },
  },
])('$name', async ({ over }) => {
  await openMenu(await draw(over));
  await expect.element(rebaseItem()).toBeVisible();
});

test('a pull request not authored by Renovate shows no button', async () => {
  // A human-authored pull request is listed on the pull requests view; the
  // Bots view never renders it, so a count of 0 there would prove nothing.
  const row = await draw({ author: 'claude' }, 'pulls');
  expect(rowRebase(row).elements()).toHaveLength(0);
  await openMenu(row);
  // The menu is open, so an absent item is not one still to come.
  await expect.element(page.getByRole('menu')).toBeVisible();
  expect(rebaseItem().elements()).toHaveLength(0);
});

test('clicking calls the API immediately, with no confirm step', async () => {
  await press(await draw());

  await expect
    .poll(() => requests)
    .toEqual([
      {
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 42,
        action: 'rebase',
      },
    ]);
});

test('shows a queued status while requesting, which holds until the next refresh', async () => {
  rebaseAnswer = async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    return accepted();
  };
  const row = await draw();
  await press(row);

  await expect
    .poll(textOf('#feedback-toasts'))
    .toContain('alrayyes/forge-dashboard#42');
  await expect
    .poll(textOf('#feedback-toasts'))
    .toContain('Renovate rebase requested.');
  expect(
    document.getElementById('feedback-live')?.getAttribute('aria-live'),
  ).toBe('polite');
  await expect.poll(textOf('.wait-chip-label', row)).toBe('Rebase requested');
  expect(row.querySelector('.row-feedback')).toBeNull();
});

// #1063: the server ticks the body's checkbox once. A second click finds it
// ticked and answers 409 already_requested; that is the state the user
// wanted, so it reads as requested, not as an error.
test('an already-ticked checkbox reads as requested, not as a failure', async () => {
  rebaseAnswer = () =>
    json(
      {
        error: 'dashboard: already requested',
        code: 'already_requested',
        message: 'Renovate already has a rebase request on this pull request.',
      },
      409,
    );
  const row = await draw();
  await press(row);

  await expect.poll(textOf('#feedback-toasts')).toContain('Rebase requested');
  await expect.poll(textOf('.wait-chip-label', row)).toBe('Rebase requested');
  expect(row.querySelector('.row-feedback')).toBeNull();
});

// Renovate has no separate Recreate, so promoting Rebase inline would leave
// nothing but the dialog's own copy for this row.
test('an empty, behind Renovate pull request keeps the button in the dialog, off the row', async () => {
  const row = await draw({ behind: true, empty: true });
  await expect
    .element(page.elementLocator(row).getByRole('button', { name: /^#\d+ / }))
    .toBeVisible();
  expect(rowRebase(row).elements()).toHaveLength(0);

  await openMenu(row);
  await expect.element(rebaseItem()).toBeVisible();
});

test('a locked button is reachable by keyboard and has no axe-core violations', async () => {
  rebaseAnswer = () =>
    json(
      {
        error: 'github: rate limit exceeded',
        code: 'rate_limited',
        message:
          "The forge's API rate limit is reached. Try again once it resets.",
      },
      429,
    );
  await press(await draw());
  await moreActions().click();
  await expect.element(rebaseItem()).toHaveAttribute('aria-disabled', 'true');

  await userEvent.keyboard('{Tab}');
  expect(await axeFor.clean(), 'axe').toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
});
