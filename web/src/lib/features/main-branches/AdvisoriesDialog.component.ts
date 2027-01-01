import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dialogAxe } from '../../dialogs/dialog-axe';
import AdvisoriesDialog, {
  type AdvisoriesTarget,
} from './AdvisoriesDialog.svelte';
import type { AdvisoryList } from './advisories-dialog.js';

// The advisories dialog opens at once: the row's count and severity sit in its
// header before any list arrives, a kept list shows without a loading line, a
// refresh loads behind the list that is already there, and none of it moves
// the text under the reader. This is the dialog doing it, with the app's
// styles, at the four sizes the no-jump rule has to hold at.
// Moved from tests/advisories-dialog-cached-list.spec.ts (#5931). What stays
// there is the Branches page handing the dialog its row.
// Ticket #4192.

const REPO = 'acme/critical';
const URL_OF = `https://example.com/${REPO}/security/dependabot`;

function advisory(n: number, severity: string) {
  return {
    number: n,
    state: 'open',
    severity,
    summary: `Flaw number ${n} in a dependency`,
    ghsaId: `GHSA-aaaa-bbbb-${n}`,
    package: `pkg-${n}`,
    ecosystem: 'pip',
    scope: 'runtime',
    relationship: 'direct',
    manifestPath: 'requirements.txt',
    openedAt: new Date(Date.now() - n * 86_400_000).toISOString(),
    url: `${URL_OF}/${n}`,
  };
}

const ITEMS = Array.from({ length: 12 }, (_, i) =>
  advisory(i + 1, i === 0 ? 'critical' : i < 4 ? 'high' : 'low'),
);

// The read is four minutes old when the test starts.
const readAt = () => new Date(Date.now() - 4 * 60_000).toISOString();

const list = (over: Partial<AdvisoryList> | object = {}): AdvisoryList =>
  ({
    state: 'known',
    url: URL_OF,
    readAt: readAt(),
    advisories: ITEMS,
    ...over,
  }) as AdvisoryList;

const answer = (body: object) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

// A hold the test releases when it is ready for the list to arrive.
function hold() {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  return { gate, release };
}

const realFetch = window.fetch;

// The list is answered by `first`; a read that carries refresh=true by
// `refresh`. Either may wait on a hold.
function serve(
  first: () => Promise<Response> | Response,
  refresh?: () => Promise<Response> | Response,
) {
  window.fetch = ((input: RequestInfo | URL) =>
    String(input).includes('refresh=true') && refresh
      ? refresh()
      : first()) as typeof fetch;
}

const target = (warm: boolean): AdvisoriesTarget => ({
  forge: 'alpha',
  fullName: REPO,
  branch: 'main',
  advisories: {
    state: 'known',
    count: 12,
    highest: 'critical',
    url: URL_OF,
    ...(warm ? { listReadAt: readAt() } : {}),
  } as AdvisoriesTarget['advisories'],
});

async function openDialog(
  viewport: { width: number; height: number },
  warm: boolean,
) {
  await page.viewport(viewport.width, viewport.height);
  document.body.style.minHeight = '0';
  const screen = await render(AdvisoriesDialog);
  // The dialog measures once its fonts are in; a late one would move a line.
  await document.fonts.ready;
  screen.component.open(target(warm));
  await expect.element(page.getByTestId('advisories-dialog')).toBeVisible();
  // The first draw asks for the fonts its text uses; a late one would move a
  // line after the test took its first measure.
  await document.fonts.ready;
}

beforeEach(() => {
  document.documentElement.setAttribute('data-theme', 'light');
});

afterEach(() => {
  axeFor.reset();
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.documentElement.removeAttribute('data-theme');
  document.body.style.minHeight = '';
});

const rows = () => page.getByTestId('advisory-row');
const byId = (id: string) => page.getByTestId(id);
const manyRows = (n: number) =>
  expect.poll(() => rows().elements().length).toBe(n);
const none = (id: string) =>
  expect.poll(() => byId(id).elements().length).toBe(0);
const boxOf = (id: string) => {
  const box = byId(id).element().getBoundingClientRect();
  return { x: box.x, y: box.y, width: box.width, height: box.height };
};
const textOf = (id: string) => byId(id).element().textContent?.trim();

// axe skips colour contrast inside an open modal dialog, so the shared helper
// also checks a copy drawn non-modal. `contrastClean` closes the dialog, so a
// test calls it last.
const axeFor = dialogAxe(
  () => byId('advisories-dialog').element() as HTMLDialogElement,
);
const clean = () =>
  axeFor.clean(document.body, ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);

const body = () => document.querySelector('.adv-body') as HTMLElement;
const rowBoxes = () =>
  rows()
    .elements()
    .map((r) => JSON.stringify(r.getBoundingClientRect()));

// Desktop and phone, at a tall and a short height: the no-jump rule holds at
// every one of them.
const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 375, height: 800 },
  { width: 1366, height: 600 },
  { width: 375, height: 667 },
];

for (const viewport of VIEWPORTS) {
  const at = `advisories dialog, cached list, ${viewport.width}x${viewport.height}`;

  test(`${at}: the header says the count and severity before the list arrives`, async () => {
    const h = hold();
    serve(async () => {
      await h.gate;
      return answer(list());
    });
    await openDialog(viewport, false);

    await expect
      .poll(() => textOf('advisories-summary'))
      .toBe('12 advisories, critical');
    await expect.element(byId('advisories-loading')).toBeVisible();
    await none('advisory-row');
    expect(await clean(), 'loading').toEqual([]);
    const loadingDialog = boxOf('advisories-dialog');
    const loadingHeader = boxOf('advisories-header');

    h.release();
    await manyRows(12);

    expect(boxOf('advisories-dialog')).toEqual(loadingDialog);
    expect(boxOf('advisories-header')).toEqual(loadingHeader);
    expect(await clean(), 'ready').toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  });

  test(`${at}: a row with a kept list shows no loading line`, async () => {
    const h = hold();
    serve(async () => {
      await h.gate;
      return answer(list());
    });
    await openDialog(viewport, true);

    await expect.element(byId('advisories-summary')).toBeVisible();
    await none('advisories-loading');
    h.release();
    await manyRows(12);
    await none('advisories-loading');
  });

  test(`${at}: a refresh with the same content changes no DOM and moves nothing`, async () => {
    const h = hold();
    serve(
      () => answer(list()),
      async () => {
        await h.gate;
        return answer(list({ readAt: new Date().toISOString() }));
      },
    );
    await openDialog(viewport, true);
    await manyRows(12);
    rows().nth(5).element().scrollIntoView({ block: 'center' });
    const top = body().scrollTop;
    const html = body().innerHTML;
    const boxes = rowBoxes();

    await userEvent.click(byId('advisories-refresh'));
    await expect
      .poll(() =>
        byId('advisories-refresh').element().getAttribute('aria-busy'),
      )
      .toBe('true');
    // The list stays up while the read is out.
    await manyRows(12);
    h.release();
    await expect
      .poll(() =>
        byId('advisories-refresh').element().getAttribute('aria-busy'),
      )
      .not.toBe('true');

    expect(body().innerHTML).toBe(html);
    expect(body().scrollTop).toBe(top);
    expect(rowBoxes()).toEqual(boxes);
  });

  test(`${at}: changed content keeps the row being read where it was`, async () => {
    const added = [advisory(20, 'critical'), advisory(21, 'critical')];
    serve(
      () => answer(list()),
      () => answer(list({ advisories: [...added, ...ITEMS] })),
    );
    await openDialog(viewport, true);
    await manyRows(12);
    const reading = () =>
      document.querySelector('[data-number="6"]') as HTMLElement;
    reading().scrollIntoView({ block: 'center' });
    const before = reading().getBoundingClientRect().y;

    await userEvent.click(byId('advisories-refresh'));
    await manyRows(14);

    await expect
      .poll(() => Math.abs(reading().getBoundingClientRect().y - before))
      .toBeLessThan(1.5);
  });

  test(`${at}: a normal open says when the list was read`, async () => {
    serve(() => answer(list()));
    await openDialog(viewport, true);
    await manyRows(12);
    const slot = boxOf('advisories-older');

    await expect
      .poll(() => textOf('advisories-older'))
      .toContain('Read 4 min ago.');
    expect(boxOf('advisories-older').height).toBe(slot.height);
    expect(await clean(), 'read time on open').toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  });

  test(`${at}: a failed refresh keeps the list and says it is older`, async () => {
    serve(
      () => answer(list()),
      () => answer(list({ refreshFailed: 'failed' })),
    );
    await openDialog(viewport, true);
    await manyRows(12);
    const slot = boxOf('advisories-older');
    const firstRow = rows().first().element().getBoundingClientRect();

    await userEvent.click(byId('advisories-refresh'));

    await expect
      .poll(() => textOf('advisories-older'))
      .toContain("Couldn't refresh. Showing the list read 4 min ago.");
    await manyRows(12);
    // The line had its room reserved, so the list did not drop.
    expect(boxOf('advisories-older').height).toBe(slot.height);
    expect(rows().first().element().getBoundingClientRect()).toEqual(firstRow);
    expect(await clean(), 'older').toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  });

  test(`${at}: the list has room to scroll at this height`, async () => {
    serve(() => answer(list()));
    await openDialog(viewport, true);
    await manyRows(12);

    const dialog = boxOf('advisories-dialog');
    expect(dialog.y).toBeGreaterThanOrEqual(0);
    expect(dialog.y + dialog.height).toBeLessThanOrEqual(viewport.height);
    expect(body().getBoundingClientRect().height).toBeGreaterThan(120);
    expect(await clean(), 'ready at this height').toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  });

  test(`${at}: an aged-out list that could not be read is shown as older on open`, async () => {
    const h = hold();
    serve(async () => {
      await h.gate;
      return answer(list({ refreshFailed: 'failed' }));
    });
    await openDialog(viewport, true);
    const slot = boxOf('advisories-older');
    const header = boxOf('advisories-header');

    h.release();

    await expect
      .poll(() => textOf('advisories-older'))
      .toContain("Couldn't refresh. Showing the list read 4 min ago.");
    await manyRows(12);
    expect(boxOf('advisories-older').height).toBe(slot.height);
    expect(boxOf('advisories-header')).toEqual(header);
    expect(await clean(), 'older on open').toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  });

  test(`${at}: after a refresh the header says what the list says`, async () => {
    serve(
      () => answer(list()),
      () => answer(list({ advisories: ITEMS.slice(0, 3) })),
    );
    await openDialog(viewport, true);
    await expect
      .poll(() => textOf('advisories-summary'))
      .toBe('12 advisories, critical');

    await userEvent.click(byId('advisories-refresh'));

    await manyRows(3);
    await expect
      .poll(() => textOf('advisories-summary'))
      .toBe('3 advisories, critical');
  });
}

// #6992: the row on the board is what says the list moved on.
const moved = (count: number) => [
  {
    forge: 'alpha',
    fullName: REPO,
    advisories: { ...target(true).advisories!, count },
  },
];

test('an open advisories dialog reads the kept list again when its row changes', async () => {
  let items = ITEMS;
  const asked: string[] = [];
  window.fetch = (async (input: RequestInfo | URL) => {
    asked.push(String(input));
    return answer(list({ advisories: items }));
  }) as typeof fetch;
  await page.viewport(1280, 800);
  const screen = await render(AdvisoriesDialog);
  const row = target(true);
  screen.component.open(row);
  await manyRows(12);
  const reads = asked.length;

  // The same row again says nothing.
  screen.component.follow([
    { forge: 'alpha', fullName: REPO, advisories: row.advisories },
  ]);
  expect(asked.length).toBe(reads);

  items = ITEMS.slice(1);
  screen.component.follow(moved(11));
  await manyRows(11);
  expect(asked.slice(reads)).toHaveLength(1);
  expect(asked.at(-1)).not.toContain('refresh=true');
});

test('a row that changes during a refresh does not drop the refresh', async () => {
  const live = hold();
  // The server keeps what the refresh read, once it has read it.
  let kept = ITEMS;
  serve(
    () => answer(list({ advisories: kept })),
    async () => {
      await live.gate;
      kept = ITEMS.slice(2);
      return answer(list({ advisories: kept }));
    },
  );
  await page.viewport(1280, 800);
  const screen = await render(AdvisoriesDialog);
  screen.component.open(target(true));
  await manyRows(12);
  await userEvent.click(byId('advisories-refresh'));
  screen.component.follow(moved(10));
  live.release();
  await manyRows(10);
});

// Where the number is only a place in the list, the id is what stays.
test('an open advisory stays open when the list around it is renumbered', async () => {
  const placed = (ids: number[]) =>
    ids.map((id, i) => ({
      ...advisory(id, 'low'),
      id: `OSV-${id}`,
      number: i + 1,
    }));
  let items = placed([1, 2, 3]);
  let reads = 0;
  window.fetch = (async () => {
    reads++;
    return answer(list({ advisories: items }));
  }) as unknown as typeof fetch;
  await page.viewport(1280, 800);
  const screen = await render(AdvisoriesDialog);
  screen.component.open(target(true));
  await manyRows(3);
  await userEvent.click(rows().nth(1));
  await expect
    .poll(() => textOf('advisories-dialog'))
    .toContain('Flaw number 2 ');

  items = placed([2, 3]);
  screen.component.follow(moved(2));
  await expect.poll(() => reads).toBe(2);
  await userEvent.click(byId('advisory-back'));
  await manyRows(2);
  expect(rows().nth(0).element().textContent).toContain('Flaw number 2');
});

test('a row that changes during the first load is read again after it', async () => {
  const first = hold();
  let reads = 0;
  window.fetch = (async () => {
    const mine = ++reads;
    if (mine === 1) await first.gate;
    return answer(list({ advisories: ITEMS.slice(mine === 1 ? 0 : 2) }));
  }) as unknown as typeof fetch;
  await page.viewport(1280, 800);
  const screen = await render(AdvisoriesDialog);
  screen.component.open(target(true));
  screen.component.follow(moved(10));
  expect(reads).toBe(1);
  first.release();
  await manyRows(10);
});

test('the older-list note outlives the read that follows a failed refresh', async () => {
  const live = hold();
  let kept = 0;
  serve(
    () => {
      kept++;
      return answer(list());
    },
    async () => {
      await live.gate;
      return new Response('{}', { status: 502 });
    },
  );
  await page.viewport(1280, 800);
  const screen = await render(AdvisoriesDialog);
  screen.component.open(target(true));
  await manyRows(12);
  await userEvent.click(byId('advisories-refresh'));
  screen.component.follow(moved(10));
  live.release();
  await expect.poll(() => kept).toBe(2);
  await expect
    .poll(() => textOf('advisories-dialog'))
    .toContain("Couldn't refresh");
});

// #7471: the list read that fails the way a restart does retries by itself and
// says Updating, with no error and no Try again, then shows the list.
const DESKTOP = { width: 1280, height: 900 };
const UPDATING = 'Updating. Back in a moment.';

test('a 503 on the first read says Updating, with no error', async () => {
  const wait = hold();
  let reads = 0;
  serve(() =>
    ++reads === 1
      ? new Response(JSON.stringify({ error: 'restarting' }), { status: 503 })
      : wait.gate.then(() => answer(list())),
  );
  await openDialog(DESKTOP, false);
  await expect.element(page.getByText(UPDATING)).toBeVisible();
  wait.release();
});

test('a 503 on the first read shows no Try again while it waits', async () => {
  const wait = hold();
  let reads = 0;
  serve(() =>
    ++reads === 1
      ? new Response('', { status: 503 })
      : wait.gate.then(() => answer(list())),
  );
  await openDialog(DESKTOP, false);
  await expect.element(page.getByText(UPDATING)).toBeVisible();
  expect(page.getByText('Try again').elements().length).toBe(0);
  wait.release();
});

test('the list shows once the retried read works', async () => {
  let reads = 0;
  serve(() =>
    ++reads === 1 ? new Response('', { status: 503 }) : answer(list()),
  );
  await openDialog(DESKTOP, false);
  // The first retry waits 0.5 to 1 s of real jitter, so the default wait is short.
  await expect
    .element(page.getByTestId('advisory-row').first(), { timeout: 5000 })
    .toBeVisible();
});

test('a 500 is not retried and shows the error', async () => {
  serve(() => new Response(JSON.stringify({ error: 'boom' }), { status: 500 }));
  await openDialog(DESKTOP, false);
  await expect.element(page.getByText(/boom/)).toBeVisible();
});
