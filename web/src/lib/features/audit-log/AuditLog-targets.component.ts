import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from '../../../../../tests/details-body-helper';
import {
  dashboardRead,
  resetDashboardRead,
} from '../../data/dashboard-read.svelte.ts';
import AuditLog from './AuditLog.svelte';

// A target on the audit log opens the item's dialog in place (#7472, #7073).
// The modified and middle clicks, which leave the page, are in
// tests/audit-log.spec.ts.

const TRACKED = 'acme/widgets';
const realFetch = window.fetch;

const forgeCall = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  at: new Date(Date.now() - id * 60_000).toISOString(),
  type: 'forge_call',
  severity: 'info',
  subject: 'merge',
  code: 'done',
  attrs: {
    forge: 'github',
    repo: TRACKED,
    number: String(id),
    initiator: 'user',
  },
  ...over,
});

const cancelledRun = forgeCall(1, {
  subject: 'cancel_run',
  attrs: {
    forge: 'github',
    repo: TRACKED,
    number: '1',
    run: '9001',
    initiator: 'user',
  },
});

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

const details = (state: 'open' | 'merged' | 'closed') =>
  issueDetailsBody({
    ...pullRequestDetailsBody({
      description: {
        text: 'Dummy text',
        format: 'markdown',
        truncated: false,
        edited: false,
        reactions: {
          thumbsUp: { count: 0, logins: [] },
          thumbsDown: { count: 0, logins: [] },
        },
      },
      comments: [],
      commentCount: 0,
      commentsTruncated: false,
      releaseNotes: null,
    }),
    // A pull request that is over reads as closed, merged or not; the pull
    // request inside says which.
    ...(state === 'open'
      ? {}
      : {
          kind: 'pullRequest',
          state: 'closed',
          pullRequest: {
            reviewCommentCount: 0,
            reviewCommentsTruncated: false,
            title: `A ${state} change`,
            state,
            author: null,
          },
        }),
  });

function serve(
  events = [forgeCall(1), forgeCall(2)],
  state: 'open' | 'merged' | 'closed' = 'open',
) {
  window.fetch = ((url: string) => {
    if (url.includes('/facets')) return json({}, 404);
    if (url.includes('/server-events')) return json({ events, cut: false });
    if (url.includes('/details')) return json(details(state));
    return json({}, 404);
  }) as unknown as typeof fetch;
}

beforeEach(async () => {
  await page.viewport(1280, 900);
  dashboardRead.data = {
    repos: [
      {
        forge: 'github',
        fullName: TRACKED,
        url: `https://github.com/${TRACKED}`,
      },
    ],
  } as never;
});
afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  history.replaceState(history.state, '', location.pathname);
});

const rowLink = () => page.getByRole('link', { name: `${TRACKED}#1` }).first();
const arrow = () => page.getByRole('button', { name: /^Open event/ }).first();
const openDialogs = () => document.querySelectorAll('dialog[open]').length;
const eventLink = async () => {
  await userEvent.click(arrow());
  await expect
    .poll(() => document.querySelector('dialog.ae-dialog[open]'))
    .not.toBeNull();
  const link = [
    ...document.querySelectorAll<HTMLElement>('dialog.ae-dialog[open] a'),
  ].find((a) => a.textContent?.includes(`${TRACKED}#1`));
  await userEvent.click(link as HTMLElement);
};

test('a plain click on a target opens its dialog here', async () => {
  serve();
  render(AuditLog);
  const path = location.pathname;
  await userEvent.click(rowLink());
  await expect.element(page.getByRole('dialog')).toBeVisible();
  expect(location.pathname).toBe(path);
});

test('the arrow opens the event and its target replaces it (#7073)', async () => {
  serve();
  render(AuditLog);
  await eventLink();
  await expect.poll(openDialogs).toBe(1);
  expect(document.querySelector('dialog.ae-dialog[open]')).toBeNull();
  await expect.element(page.getByRole('dialog')).toBeVisible();
});

// The target of an event about a pull request that is over opens its dialog as
// well as an open one does (#7073).
for (const state of ['merged', 'closed'] as const) {
  test(`the target of an event about a ${state} pull request opens its dialog`, async () => {
    serve(undefined, state);
    render(AuditLog);
    await eventLink();
    await expect.poll(openDialogs).toBe(1);
    const details = page.getByRole('dialog');
    await expect
      .element(details)
      .toMatchTextContent(new RegExp(`A ${state} change`));
    await expect
      .element(
        details.getByText(state === 'merged' ? 'Merged' : 'Closed', {
          exact: true,
        }),
      )
      .toBeVisible();
    await expect.element(details).toMatchTextContent(/acme\/widgets/);
  });
}

test('a cancelled run opens the checks of its pull request, from the event dialog and the row', async () => {
  serve([cancelledRun]);
  render(AuditLog);
  const checks = page.getByRole('dialog', { name: 'Pipeline checks' });
  await userEvent.click(rowLink());
  await expect.element(checks).toBeVisible();
  await expect.element(checks).toMatchTextContent(/acme\/widgets#1/);
  expect(openDialogs()).toBe(1);
  await userEvent.keyboard('{Escape}');
  await expect.poll(openDialogs).toBe(0);

  await eventLink();
  await expect.element(checks).toBeVisible();
  await expect.poll(openDialogs).toBe(1);
});

test('on a phone the item dialog fills the screen', async () => {
  await page.viewport(390, 844);
  serve();
  render(AuditLog);
  await userEvent.click(rowLink());
  const dialog = page.getByRole('dialog');
  await expect.element(dialog).toBeVisible();
  const box = () => dialog.element().getBoundingClientRect();
  await expect.poll(() => box().width).toBeGreaterThanOrEqual(389);
  await expect.poll(() => box().height).toBeGreaterThanOrEqual(843);
});
