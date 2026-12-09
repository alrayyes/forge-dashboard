import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { detailsCache } from './details-cache';
import PullRequestDetailsDialog, {
  type ItemTarget,
} from './PullRequestDetailsDialog.svelte';

// A dialog with nothing in this tab's cache opens from the copy the server
// kept (`cached=true`, no forge call) and reads live behind it: the kept copy
// is on screen as soon as it answers, marked as such, and the live answer
// replaces it in place. A 404 means nothing is kept and the dialog loads as
// it always did. Ticket #6543.

const TARGET: ItemTarget = {
  forge: 'alpha',
  repo: 'acme/widgets',
  title: 'feat: a thing',
  url: 'https://example.com/acme/widgets/pull/7',
  subject: 'pull-request',
  number: 7,
  kind: 'regular',
};

const none = { count: 0, logins: [] };
const details = (text: string) => ({
  description: {
    text,
    truncated: false,
    edited: false,
    reactions: { thumbsUp: none, thumbsDown: none },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
});

const json = (status: number, body: object) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function hold() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  return { gate, release };
}

const realFetch = window.fetch;
let requests: string[] = [];

// `kept` answers a read with cached=true, `live` every other one.
function serve(
  kept: () => Promise<Response> | Response,
  live: () => Promise<Response> | Response,
) {
  requests = [];
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    return url.includes('cached=true') ? kept() : live();
  }) as typeof fetch;
}

async function openDialog() {
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(TARGET, 'none');
}

beforeEach(() => detailsCache.clear());

afterEach(() => {
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
});

const kept = () => page.getByTestId('details-kept');

test('a kept copy is drawn, marked, before the live read answers, then replaced in place', async () => {
  const h = hold();
  serve(
    () => json(200, details('The kept description')),
    async () => {
      await h.gate;
      return json(200, details('The live description'));
    },
  );
  await openDialog();

  await expect.element(page.getByText('The kept description')).toBeVisible();
  await expect.element(kept()).toBeVisible();
  expect(requests.some((r) => r.includes('cached=true'))).toBe(true);

  h.release();
  await expect.element(page.getByText('The live description')).toBeVisible();
  await expect.poll(() => kept().elements().length).toBe(0);
});

test('nothing kept (404) loads as it always did', async () => {
  const h = hold();
  serve(
    () => json(404, { error: 'nothing kept' }),
    async () => {
      await h.gate;
      return json(200, details('The live description'));
    },
  );
  await openDialog();

  await expect.element(page.getByText('Loading details')).toBeInTheDocument();
  expect(kept().elements().length).toBe(0);

  h.release();
  await expect.element(page.getByText('The live description')).toBeVisible();
  expect(kept().elements().length).toBe(0);
});

test('a failed live read leaves the kept copy with the out-of-date note', async () => {
  serve(
    () => json(200, details('The kept description')),
    () => json(502, { error: 'forge unreachable' }),
  );
  await openDialog();

  await expect.element(page.getByText(/may be out of date/)).toBeVisible();
  await expect.element(page.getByText('The kept description')).toBeVisible();
});
