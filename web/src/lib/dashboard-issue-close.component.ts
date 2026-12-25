import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { actionError } from '../../../tests/action-error-helper';
import { dashboardBody } from '../../../tests/dashboard-body-helper';
import { issueDetailsBody } from '../../../tests/details-body-helper';
import generated from '../../../tests/generated/forge-capabilities.json';
import Issues from '../routes/(app)/issues/+page.svelte';
import { dialogAxe } from './dialog-axe';
import { resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';

// The issue dialog closes its issue from the menu of its state pill, with or
// without a comment (#7278). A close asks for no confirmation: a snackbar
// offers Undo and stays until dismissed. A comment posts first and the close
// second, so a half that failed is named and only that half is offered again.
// The real Issues page is mounted over stand-in answers from the dashboard,
// details and issue action endpoints. Moved whole from
// tests/issue-close.spec.ts (#5931).
//
// Undo over a confirm step, and a menu button for the state:
// https://www.nngroup.com/articles/confirmation-dialog/
// https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/

const table = generated as { forges: Record<string, object> };

const NOW = new Date().toISOString();

const ISSUE = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 7,
  title: 'The page loses its place',
  url: 'https://example.com/issues/7',
  author: 'ryankes',
  labels: [],
  createdAt: NOW,
  updatedAt: NOW,
};

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

type Kind = 'close' | 'reopen' | 'comment';
type Answer = { status: number; body?: unknown };
type Posted = { path: string; body: Record<string, unknown> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let posted: Posted[] = [];
let answers: Record<Kind, Answer[]> = { close: [], reopen: [], comment: [] };
let reachable = true;
let reasons = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const dashboard = () =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        reachable,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests: [],
    issues: [ISSUE],
    readIntervalSeconds: 60,
  });

const details = () =>
  issueDetailsBody({
    state: 'open',
    closeReasonSupported: reasons,
    description: {
      text: 'It jumps back to the top.',
      format: 'markdown',
      truncated: false,
      edited: false,
      reactions: noReactions,
    },
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
  });

const bodies: Record<string, () => unknown> = {
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
  '/api/v1/packages': () => ({ packages: [], registryReleases: [] }),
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

const colorScheme = (value: string) =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: value ? [{ name: 'prefers-color-scheme', value }] : [],
  });

function answerAction(kind: Kind, init?: RequestInit) {
  posted.push({ path: kind, body: JSON.parse(String(init?.body ?? '{}')) });
  const answer = answers[kind].shift() ?? { status: 204 };
  return answer.status === 204
    ? new Response(null, { status: 204 })
    : json(answer.body, answer.status);
}

const reads: Record<string, () => unknown> = {
  '/api/v1/dashboard': dashboard,
  '/api/v1/dashboard/refresh': dashboard,
  '/api/v1/issues/details': details,
};

async function stubFetch(input: RequestInfo | URL, init?: RequestInit) {
  const path = new URL(String(input), window.location.origin).pathname;
  const kind = /^\/api\/v1\/issues\/(close|reopen|comment)$/.exec(path)?.[1];
  if (kind) return answerAction(kind as Kind, init);
  // Once something was posted the board and the issue are not read again, so
  // the dialog has to draw the outcome itself: no later answer can do it.
  if (path in reads && posted.length > 0)
    return new Promise<Response>(() => {});
  const body = reads[path] ?? bodies[path];
  if (body !== undefined) return json(body());
  unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
  return json({ error: 'not stubbed' }, 404);
}

beforeEach(() => {
  clearState();
  teachShippedForges();
  posted = [];
  answers = { close: [], reopen: [], comment: [] };
  reachable = true;
  reasons = false;
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = stubFetch as typeof fetch;
});

afterEach(async () => {
  // Unmounted while the stub still answers, so nothing reads the real server.
  await cleanup();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await colorScheme('');
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const dialogEl = () =>
  document.querySelector('dialog[open]') as HTMLDialogElement;
const all = (selector: string) => [
  ...(dialogEl()?.querySelectorAll<HTMLElement>(selector) ?? []),
];
const text = (selector: string) =>
  all(selector)
    .map((el) => el.textContent?.trim())
    .join(' ');
const footerText = () => text('.details-footer');
const pillText = () => text('#details-state-pill');
const snackbarText = () => text('.issue-snackbar');
const feedbackText = () => text('.details-feedback');
const pill = () => all('#details-state-pill')[0];
const menus = () => all('[role="menu"]');
const menuItems = () => all('[role="menuitem"]');
const posts = () => posted.map((p) => p.path);

// Buttons are looked up in the open dialog only, and waited for.
const button = async (name: string | RegExp, role = 'button') => {
  const found = page
    .elementLocator(dialogEl())
    .getByRole(role as 'button', { name, exact: true });
  await expect.element(found).toBeVisible();
  return found;
};
const press = async (name: string | RegExp) => (await button(name)).click();
const focused = (name: string) => async () =>
  expect.element(await button(name)).toHaveFocus();

async function choose(name: string) {
  await expect.poll(pill).toBeDefined();
  await userEvent.click(pill());
  await (await button(name, 'menuitem')).click();
}

const commentBox = () =>
  page.elementLocator(dialogEl()).getByRole('textbox', { name: 'Comment' });

async function comment(words: string) {
  await choose('Close with a comment');
  await commentBox().fill(words);
  await press('Comment and close');
}

async function open(width = 1280, height = 800) {
  await page.viewport(width, height);
  await render(Issues);
  await page.getByRole('button', { name: /^#7 / }).click();
  await expect
    .element(page.getByRole('dialog', { name: /^Issue details/ }))
    .toBeVisible();
  await expect
    .poll(() => dialogEl().textContent)
    .toContain('It jumps back to the top.');
}

test('the Open pill offers Close and Close with a comment, and the footer only the link to the forge', async () => {
  await open();

  expect(all('.details-footer button')).toHaveLength(0);
  expect(footerText()).not.toContain('Open on');
  await expect.poll(() => all('a.open-on-forge').length).toBe(1);
  await userEvent.click(pill());
  await expect
    .poll(() => menuItems().map((el) => el.textContent?.trim()))
    .toEqual(['Close issue', 'Close with a comment']);
  await expect.poll(() => document.activeElement).toBe(menuItems()[0]);
});

test('where the forge records why, the menu offers both reasons and sends the one chosen', async () => {
  reasons = true;
  await open();
  await userEvent.click(pill());
  await expect
    .poll(() => menuItems().map((el) => el.textContent?.trim()))
    .toEqual([
      'Close as completed',
      'Close as not planned',
      'Close with a comment',
    ]);
  await (await button('Close as not planned', 'menuitem')).click();

  await expect.poll(pillText).toContain('Closed');
  expect(posted[0].body.reason).toBe('not_planned');
});

test('Close closes at once, leaves the dialog open on Closed and focuses Undo', async () => {
  await open();
  await choose('Close issue');

  await focused('Undo')();
  expect(snackbarText()).toContain('Closed #7');
  await expect.poll(pillText).toContain('Closed');
  expect(posted).toEqual([
    {
      path: 'close',
      body: {
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 7,
      },
    },
  ]);
});

test('Escape closes the menu without closing the dialog', async () => {
  await open();
  await userEvent.click(pill());
  await expect.poll(() => menus().length).toBe(1);
  await userEvent.keyboard('{Escape}');

  await expect.poll(() => menus().length).toBe(0);
  expect(dialogEl()).not.toBeNull();
  await expect.poll(() => document.activeElement).toBe(pill());
  expect(posted).toEqual([]);
});

test('the pill opens on an arrow key and the arrows, Home and End move through the items', async () => {
  await open();
  pill().focus();
  await userEvent.keyboard('{ArrowDown}');
  const active = () => document.activeElement;

  await expect.poll(() => menus().length).toBe(1);
  await expect.poll(active).toBe(menuItems()[0]);
  await userEvent.keyboard('{End}');
  await expect.poll(active).toBe(menuItems().at(-1));
  await userEvent.keyboard('{Home}');
  await expect.poll(active).toBe(menuItems()[0]);
  await userEvent.keyboard('{ArrowUp}');
  await expect.poll(active).toBe(menuItems().at(-1));
});

test('a second press on the pill closes the menu', async () => {
  await open();
  await userEvent.click(pill());
  await expect.poll(() => menus().length).toBe(1);
  await userEvent.click(pill());

  await expect.poll(() => menus().length).toBe(0);
});

test('Undo posts the reopen and the pill says Open again', async () => {
  await open();
  await choose('Close issue');
  await press('Undo');

  await expect.poll(pillText).toContain('Open');
  await expect.poll(() => all('.issue-snackbar').length).toBe(0);
  expect(posts()).toEqual(['close', 'reopen']);
});

test('the snackbar stays until dismissed, and the Closed pill still offers Reopen', async () => {
  await open();
  await choose('Close issue');
  await press('Dismiss');

  await expect.poll(() => all('.issue-snackbar').length).toBe(0);
  await expect.poll(() => document.activeElement).toBe(pill());
  await choose('Reopen issue');
  await expect.poll(pillText).toContain('Open');
  expect(posts()).toEqual(['close', 'reopen']);
});

test('Close with a comment posts the comment, then closes', async () => {
  await open();
  await choose('Close with a comment');
  await expect.element(commentBox()).toHaveFocus();
  await commentBox().fill('Fixed in the last release.');
  await press('Comment and close');

  await focused('Undo')();
  await expect.poll(pillText).toContain('Closed');
  const item = {
    forge: 'github',
    fullName: 'alrayyes/forge-dashboard',
    number: 7,
  };
  expect(posted).toEqual([
    {
      path: 'comment',
      body: { ...item, body: 'Fixed in the last release.' },
    },
    { path: 'close', body: item },
  ]);
});

test('a blank comment cannot be sent', async () => {
  await open();
  await comment('   ');

  await expect.poll(feedbackText).toContain('Write a comment first');
  expect(posted).toEqual([]);
});

test('Escape in the comment field closes the field, not the dialog', async () => {
  await open();
  await choose('Close with a comment');
  await expect.element(commentBox()).toHaveFocus();
  await userEvent.keyboard('{Escape}');

  await expect.poll(() => all('textarea').length).toBe(0);
  expect(dialogEl()).not.toBeNull();
});

const badGateway = () => ({
  status: 502,
  body: actionError({ code: 'forge_error', message: 'Bad gateway.' }),
});

test('a comment that posted but a close that failed says which half happened and retries only the close', async () => {
  answers.close = [badGateway()];
  await open();
  await comment('Done.');

  await expect
    .poll(feedbackText)
    .toContain('Your comment was posted. The issue is still open.');
  const retry = await button('Retry close');
  expect(footerText()).not.toContain('Retry comment');
  await retry.click();

  await expect.poll(pillText).toContain('Closed');
  expect(posts()).toEqual(['comment', 'close', 'close']);
});

test('a comment that failed posts nothing and retries the comment', async () => {
  answers.comment = [badGateway()];
  await open();
  await comment('Done.');

  await expect
    .poll(feedbackText)
    .toContain('Your comment was not posted. The issue is still open.');
  expect(posts()).toEqual(['comment']);
  await press('Retry comment');

  await expect.poll(pillText).toContain('Closed');
  expect(posts()).toEqual(['comment', 'comment', 'close']);
});

test('a refused permission takes the menu away and prints the reason', async () => {
  const reason =
    'Changing an issue needs write access to issues: give the token Issues (Read and write).';
  answers.close = [
    {
      status: 403,
      body: actionError({ code: 'permission', message: reason }),
    },
  ];
  await open();
  await choose('Close issue');

  await expect.poll(footerText).toContain(reason);
  expect(pill()).toBeUndefined();
  expect(text('.details-state')).toContain('Open');
});

test('a spent rate limit takes the menu away and gives the reset time', async () => {
  const resetsAt = new Date(Date.now() + 600_000);
  answers.close = [
    {
      status: 429,
      body: actionError({
        code: 'rate_limited',
        message: 'Limit reached.',
        resetsAt: resetsAt.toISOString(),
      }),
    },
  ];
  await open();
  await choose('Close issue');

  await expect.poll(footerText).toContain('rate limit');
  expect(footerText()).toMatch(/\d{1,2}[:.]\d{2}/);
  expect(pill()).toBeUndefined();
});

test('an unreachable forge offers no menu, with the reason', async () => {
  reachable = false;
  await open();

  await expect.poll(footerText).toContain("can't be reached");
  expect(pill()).toBeUndefined();
  expect(posted).toEqual([]);
});

test('a refused Undo says why in the snackbar and the menu still offers Reopen', async () => {
  answers.reopen = [badGateway()];
  await open();
  await choose('Close issue');
  await press('Undo');

  await expect.poll(snackbarText).toContain("Couldn't reopen #7: ");
  await expect.poll(pillText).toContain('Closed');
  await choose('Reopen issue');
  await expect.poll(pillText).toContain('Open');
  expect(posts()).toEqual(['close', 'reopen', 'reopen']);
});

test('the pill and Undo are 44px on a phone, and nothing runs off the side', async () => {
  await open(390, 844);
  const tall = (el: Element) =>
    expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);

  tall(pill());
  await userEvent.click(pill());
  await expect.poll(() => menuItems().length).toBe(2);
  for (const item of menuItems()) {
    tall(item);
    expect(item.getBoundingClientRect().right).toBeLessThanOrEqual(390);
  }
  await userEvent.keyboard('{Escape}');
  await choose('Close issue');
  tall((await button('Undo')).element());
  expect(dialogEl().scrollWidth - dialogEl().clientWidth).toBeLessThanOrEqual(
    0,
  );
});

test('a comment dropped after a half-done close is not reused for the next one', async () => {
  answers.close = [badGateway()];
  await open();
  await comment('First.');
  await button('Retry close');

  await userEvent.keyboard('{Escape}');
  await comment('Second.');

  await expect.poll(pillText).toContain('Closed');
  expect(
    posted.filter((p) => p.path === 'comment').map((p) => p.body.body),
  ).toEqual(['First.', 'Second.']);
});

// A scan mid-transition reads blended colours, so let the finite ones finish.
const settled = () =>
  expect
    .poll(
      () =>
        document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === 'running' &&
              a.effect?.getComputedTiming().iterations !== Infinity,
          ).length,
    )
    .toBe(0);

test.for(
  ['light', 'dark'].flatMap((scheme) =>
    [1280, 390].map((width) => ({ scheme, width })),
  ),
)(
  'has no axe violations in the footer, the comment field and the closed state in $scheme at $width px',
  async ({ scheme, width }) => {
    await colorScheme(scheme);
    await open(width);
    const axe = dialogAxe(dialogEl);
    const clean = async () => {
      await settled();
      expect(await axe.clean()).toEqual([]);
    };
    await clean();

    await userEvent.click(pill());
    await expect.poll(() => menus().length).toBe(1);
    await clean();

    await (await button('Close with a comment', 'menuitem')).click();
    await expect.element(commentBox()).toBeVisible();
    await clean();

    await commentBox().fill('Done.');
    await press('Comment and close');
    await expect.poll(snackbarText).toContain('Closed #7');
    await clean();

    await userEvent.click(pill());
    await button('Reopen issue', 'menuitem');
    await clean();

    expect(await axe.contrastClean()).toEqual([]);
  },
);
