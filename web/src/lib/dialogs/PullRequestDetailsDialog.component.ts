import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { detailsCache } from '../data/details-cache';
import { type LinkedPullRequest, linkedFold } from '../linked-pull-requests';
import { relatedBandData } from '../ui/related-band';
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

async function openDialog(target: ItemTarget = TARGET) {
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(target, 'none');
  return screen;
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
    () => json(500, { error: 'forge unreachable' }),
  );
  await openDialog();

  await expect.element(page.getByText(/may be out of date/)).toBeVisible();
  await expect.element(page.getByText('The kept description')).toBeVisible();
});

test('a kept answer that comes after the live one does not overwrite it or leave the note', async () => {
  const h = hold();
  serve(
    async () => {
      await h.gate;
      return json(200, details('The kept description'));
    },
    () => json(200, details('The live description')),
  );
  await openDialog();
  await expect.element(page.getByText('The live description')).toBeVisible();

  h.release();
  await new Promise((r) => setTimeout(r, 200));
  await expect.element(page.getByText('The live description')).toBeVisible();
  expect(page.getByText('The kept description').elements().length).toBe(0);
  expect(kept().elements().length).toBe(0);
});

test('a kept answer that comes after a failed live read does not replace the error', async () => {
  const h = hold();
  serve(
    async () => {
      await h.gate;
      return json(200, details('The kept description'));
    },
    () => json(500, { error: 'forge unreachable' }),
  );
  await openDialog();
  await expect.element(page.getByText('Try again')).toBeVisible();

  h.release();
  await new Promise((r) => setTimeout(r, 200));
  await expect.element(page.getByText('Try again')).toBeVisible();
  expect(page.getByText('The kept description').elements().length).toBe(0);
});

test('a kept read that never answers does not hold back the live render', async () => {
  serve(
    () => new Promise<Response>(() => {}),
    () => json(200, details('The live description')),
  );
  await openDialog();
  await expect.element(page.getByText('The live description')).toBeVisible();
  expect(kept().elements().length).toBe(0);
});

test('a kept answer for an item the dialog has moved on from leaves the new one alone', async () => {
  const h = hold();
  const other: ItemTarget = { ...TARGET, number: 8 };
  const liveHold = hold();
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('cached=true'))
      return url.includes('number=7')
        ? h.gate.then(() => json(200, details('Kept for seven')))
        : json(404, { error: 'nothing kept' });
    return url.includes('number=7')
      ? new Promise<Response>(() => {})
      : liveHold.gate.then(() => json(200, details('Live for eight')));
  }) as typeof fetch;
  const screen = await openDialog();
  screen.component.open(other, 'none');
  await expect.element(page.getByText('Loading details')).toBeInTheDocument();

  h.release();
  await new Promise((r) => setTimeout(r, 200));
  expect(page.getByText('Kept for seven').elements().length).toBe(0);
  await expect.element(page.getByText('Loading details')).toBeInTheDocument();

  liveHold.release();
  await expect.element(page.getByText('Live for eight')).toBeVisible();
});

test('an issue reference whose kept copy is a pull request is not shown early', async () => {
  const h = hold();
  const reference: ItemTarget = { ...TARGET, subject: 'issue' };
  serve(
    () =>
      json(200, { ...details('The kept description'), kind: 'pullRequest' }),
    async () => {
      await h.gate;
      return json(200, {
        ...details('The live description'),
        kind: 'pullRequest',
      });
    },
  );
  await openDialog(reference);

  await expect.poll(() => requests.length).toBeGreaterThan(1);
  await new Promise((r) => setTimeout(r, 200));
  expect(page.getByText('The kept description').elements().length).toBe(0);
  expect(kept().elements().length).toBe(0);
  h.release();
  await expect.element(page.getByText('The live description')).toBeVisible();
});

// A kept answer the server vouches for (`current: true`) is the whole open: no
// live details read goes out. Without it, or with `current: false`, the live
// read follows as before.

const liveReads = () => requests.filter((r) => !r.includes('cached=true'));

test('a current kept copy is drawn and no live details read goes out', async () => {
  serve(
    () => json(200, { ...details('The kept description'), current: true }),
    () => json(200, details('The live description')),
  );
  await openDialog();

  await expect.element(page.getByText('The kept description')).toBeVisible();
  await new Promise((r) => setTimeout(r, 300));
  expect(liveReads().length).toBe(0);
  expect(kept().elements().length).toBe(0);
});

test('a kept copy without current, or with it false, is read live behind', async () => {
  for (const flag of [{}, { current: false }]) {
    detailsCache.clear();
    serve(
      () => json(200, { ...details('The kept description'), ...flag }),
      () => json(200, details('The live description')),
    );
    const screen = await openDialog();
    await expect.element(page.getByText('The live description')).toBeVisible();
    expect(liveReads().length).toBe(1);
    await screen.unmount();
  }
});

test('a failed kept read is followed by the live read', async () => {
  serve(
    () => json(500, { error: 'boom' }),
    () => json(200, details('The live description')),
  );
  await openDialog();
  await expect.element(page.getByText('The live description')).toBeVisible();
  expect(liveReads().length).toBe(1);
});

test('a reload after a current kept copy makes exactly one live read', async () => {
  serve(
    () => json(200, { ...details('The kept description'), current: true }),
    () => json(200, details('The live description')),
  );
  const screen = await openDialog();
  await expect.element(page.getByText('The kept description')).toBeVisible();
  expect(liveReads().length).toBe(0);

  await screen.component.reload();

  await expect.element(page.getByText('The live description')).toBeVisible();
  expect(liveReads().length).toBe(1);
  expect(requests.filter((r) => r.includes('cached=true')).length).toBe(1);
});

// #7471: a live read that fails the way a restart does retries by itself and
// says Updating, with no error and no Retry, then shows the details.
test('a 503 on the live read says Updating, then shows the details when a retry works', async () => {
  let live = 0;
  serve(
    () => json(404, { error: 'nothing kept' }),
    () =>
      ++live === 1
        ? json(503, { error: 'restarting' })
        : json(200, details('The retried description')),
  );
  await openDialog();

  await expect
    .element(page.getByText('Updating. Back in a moment.'))
    .toBeVisible();
  expect(page.getByText(/Could not load/).elements().length).toBe(0);
  expect(page.getByText('Try again').elements().length).toBe(0);

  await expect.element(page.getByText('The retried description')).toBeVisible();
  expect(page.getByText('Updating. Back in a moment.').elements().length).toBe(
    0,
  );
});

test('a 500 is not retried and shows the error with Try again', async () => {
  serve(
    () => json(404, { error: 'nothing kept' }),
    () => json(500, { error: 'boom' }),
  );
  await openDialog();

  await expect
    .element(page.getByText(/Could not load the details/))
    .toBeVisible();
  await expect.element(page.getByText('Try again')).toBeVisible();
  expect(requests.filter((r) => !r.includes('cached=true')).length).toBe(1);
});

test('an answer that cannot be read says so in plain words, not retried', async () => {
  serve(
    () => json(404, { error: 'nothing kept' }),
    () => new Response('<html>not json</html>', { status: 200 }),
  );
  await openDialog();

  await expect
    .element(
      page.getByText(
        'Could not load the details. Check your connection and try again.',
      ),
    )
    .toBeVisible();
  await expect.element(page.getByText('Try again')).toBeVisible();
  expect(requests.filter((r) => !r.includes('cached=true')).length).toBe(1);
});

// #7471: opening another item or closing the dialog ends the old read's
// retries, and the old loop does not clear the newer read's Updating note.
const OTHER: ItemTarget = { ...TARGET, number: 8, title: 'feat: another' };
const detailsReads = (n: number) =>
  requests.filter(
    (r) => !r.includes('cached=true') && r.includes(`number=${n}`),
  ).length;

test('a newer open stops the first one retrying and keeps its own Updating note', async () => {
  serve(
    () => json(404, { error: 'nothing kept' }),
    () => json(503, { error: 'restarting' }),
  );
  const screen = await openDialog();
  await expect
    .element(page.getByText('Updating. Back in a moment.'))
    .toBeVisible();
  screen.component.open(OTHER, 'none');
  await new Promise((r) => setTimeout(r, 3500));

  expect(detailsReads(7)).toBe(1);
  expect(detailsReads(8)).toBeGreaterThan(1);
  await expect
    .element(page.getByText('Updating. Back in a moment.'))
    .toBeVisible();
});

test('closing the dialog stops the retries', async () => {
  serve(
    () => json(404, { error: 'nothing kept' }),
    () => json(503, { error: 'restarting' }),
  );
  const screen = await openDialog();
  await expect
    .element(page.getByText('Updating. Back in a moment.'))
    .toBeVisible();
  await screen.component.close();
  const after = detailsReads(7);
  await new Promise((r) => setTimeout(r, 3500));

  expect(detailsReads(7)).toBe(after);
});

// A partial answer (`partial: true`) is built from a webhook delivery: the
// description is real, but the conversation was not read, so its empty list
// means "not loaded", never "no comments" (#7906). The pull request and the
// issue dialog are the one component and answer alike.

const partial = (text: string) => ({ ...details(text), partial: true });
const loadingNote = () => page.getByTestId('details-comments-loading');
const failedNote = () => page.getByTestId('details-comments-failed');
const noComments = () => page.getByText('No comments.');
const liveWithComment = (text: string) => ({
  ...details('The live description'),
  comments: [
    {
      id: 'c1',
      author: { login: 'alice', avatarUrl: '', url: '' },
      createdAt: new Date().toISOString(),
      updatedAt: null,
      edited: false,
      truncated: false,
      text,
      reactions: { thumbsUp: none, thumbsDown: none },
    },
  ],
  commentCount: 1,
});

for (const [name, subject] of [
  ['pull request', 'pull-request'],
  ['issue', 'issue'],
] as const) {
  const target: ItemTarget = { ...TARGET, subject };

  test(`a partial answer for an ${name} shows the description and says the comments are loading`, async () => {
    const h = hold();
    serve(
      () => json(200, partial('The held description')),
      async () => {
        await h.gate;
        return json(200, liveWithComment('Ship it.'));
      },
    );
    await openDialog(target);

    await expect.element(page.getByText('The held description')).toBeVisible();
    await expect.element(loadingNote()).toBeVisible();
    await expect.element(page.getByText('Loading comments.')).toBeVisible();
    expect(noComments().elements().length).toBe(0);
    expect(page.getByText('Comments (0)').elements().length).toBe(0);
    expect(kept().elements().length).toBe(0);

    h.release();
    await expect.element(page.getByText('Ship it.')).toBeVisible();
    await expect.element(page.getByText('Comments (1)')).toBeVisible();
    expect(loadingNote().elements().length).toBe(0);
    expect(failedNote().elements().length).toBe(0);
  });

  test(`a partial answer for an ${name} with a failed live read says the comments could not be read`, async () => {
    serve(
      () => json(200, partial('The held description')),
      () => json(500, { error: 'forge unreachable' }),
    );
    await openDialog(target);

    await expect.element(failedNote()).toBeVisible();
    await expect.element(page.getByText('The held description')).toBeVisible();
    expect(loadingNote().elements().length).toBe(0);
    expect(noComments().elements().length).toBe(0);
    expect(page.getByText(/may be out of date/).elements().length).toBe(0);
  });
}

test('a partial answer whose live read finds no comments says there are none', async () => {
  const h = hold();
  serve(
    () => json(200, partial('The held description')),
    async () => {
      await h.gate;
      return json(200, details('The live description'));
    },
  );
  await openDialog();
  await expect.element(loadingNote()).toBeVisible();

  h.release();
  await expect.element(noComments()).toBeVisible();
  expect(loadingNote().elements().length).toBe(0);
});

test('an answer without partial keeps the kept note and the plain conversation', async () => {
  const h = hold();
  serve(
    () => json(200, details('The kept description')),
    async () => {
      await h.gate;
      return json(200, details('The live description'));
    },
  );
  await openDialog();

  await expect.element(kept()).toBeVisible();
  await expect.element(noComments()).toBeVisible();
  expect(loadingNote().elements().length).toBe(0);
  h.release();
  await expect.element(page.getByText('The live description')).toBeVisible();
});

test('a partial answer the next open does not inherit leaves no loading note', async () => {
  serve(
    () => json(200, partial('The held description')),
    () => json(200, details('The live description')),
  );
  const screen = await openDialog();
  await expect.element(page.getByText('The live description')).toBeVisible();
  screen.component.open({ ...TARGET, number: 8 }, 'none');
  serve(
    () => json(404, { error: 'nothing kept' }),
    () => json(200, details('Eight')),
  );
  await expect.element(page.getByText('Eight')).toBeVisible();
  expect(loadingNote().elements().length).toBe(0);
});

// Opened from a row's "+N" (#5888): once the details are drawn the Related
// band is opened, brought into view and its header takes focus.
test('opened at the Related band, the band opens and its header takes focus', async () => {
  localStorage.removeItem('related-band-open');
  serve(
    () => json(404, {}),
    () => json(200, details('Body')),
  );
  const linked = [8, 9].map(
    (number): LinkedPullRequest =>
      ({
        forge: 'alpha',
        repo: 'acme/widgets',
        number,
        draft: false,
        pageUrl: `/pull-requests.html?pr=alpha/acme/widgets/${number}`,
        ci: 'none',
        checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
        awaitingWorkflowApproval: false,
      }) as LinkedPullRequest,
  );
  const screen = await render(PullRequestDetailsDialog);
  screen.component.open(TARGET, 'none', '', false, true);
  screen.component.setFoundRelated(
    relatedBandData(
      'issue',
      { closes: linked },
      { closes: linkedFold('band', 'acme/widgets', linked) },
    ),
  );

  const head = () =>
    document.querySelector<HTMLButtonElement>(
      '.related-band .related-head-button',
    );
  await expect.poll(() => document.activeElement === head()).toBe(true);
  expect(head()?.getAttribute('aria-expanded')).toBe('true');
  localStorage.removeItem('related-band-open');
});

// A pull request the board does not list has no row to say which release
// shipped it, so its pop-up reads the details' own `shippedIn` (#8393).
const shipped = (tag: string) => ({
  tag,
  name: '',
  url: `https://example.com/acme/widgets/releases/tag/${tag}`,
  publishedAt: '2026-01-03T00:00:00Z',
  prerelease: false,
});

test('an unlisted pull request draws the release its details name', async () => {
  const tag = 'v1.4.0';
  serve(
    () => json(404, {}),
    () => json(200, { ...details('Body'), shippedIn: [shipped(tag)] }),
  );
  await openDialog();
  await expect.element(page.getByText('Body')).toBeVisible();
  const pill = page.getByTestId('shipped-pill');
  await expect.element(pill).toHaveTextContent('Shipped in v1.4.0');
  await expect.element(pill).toHaveAttribute('href', shipped(tag).url);
});

test('an unlisted pull request no release names draws no pill and no placeholder', async () => {
  serve(
    () => json(404, {}),
    () => json(200, { ...details('Other body'), shippedIn: [] }),
  );
  await openDialog();
  await expect.element(page.getByText('Other body')).toBeVisible();
  expect(page.getByTestId('shipped-pills').elements().length).toBe(0);
});
