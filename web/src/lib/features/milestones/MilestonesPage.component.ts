import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../data/forges';
import {
  body,
  counts as figures,
  json,
  LIST,
  listAnswer,
  ready,
  server,
} from '../../data/milestones-page-fixture';
import MilestonesPage from './MilestonesPage.svelte';

// What the Milestones page does (#8259). How it looks is in
// MilestonesPage-look.component.ts.

const realFetch = window.fetch;
let asked: string[] = [];

type Answer = (query: URLSearchParams) => unknown;

// `rows` answers every read with them; a function answers query by query.
async function open(rows: unknown[] | Answer = listAnswer, extra = {}) {
  asked = [];
  const answer = server(
    typeof rows === 'function' ? rows : () => body(rows.slice(0, 25), extra),
    asked,
  );
  window.fetch = ((url: string) =>
    // The dialog is mounted once on the page and outlives a test, so a read of
    // its own gets no answer: one that did could go on into a later test.
    String(url).includes('/issues?')
      ? new Promise<Response>(() => asked.push(String(url)))
      : answer(url)) as unknown as typeof fetch;
  await page.viewport(1280, 900);
  await render(MilestonesPage);
  await expect.element(ready()).toBeVisible();
}

const lastQuery = () =>
  new URL(asked.at(-1) as string, location.origin).searchParams;

beforeEach(() => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub', brandMark: 'github' } },
    {
      forge: 'forgejo',
      capabilities: { label: 'Forgejo', brandMark: 'forgejo' },
    },
  ] as never);
  document.documentElement.setAttribute('data-theme', 'light');
});
afterEach(() => {
  resetForgeCapabilities();
  window.fetch = realFetch;
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

// The list can be read before the dashboard has named any forge (#8511).
test('names and marks the forges a later read teaches', async () => {
  resetForgeCapabilities();
  await open();
  const forge = () => page.getByRole('radiogroup', { name: 'Forge' });
  await expect
    .element(forge().getByRole('radio', { name: /^github/ }))
    .toBeVisible();
  expect(document.querySelector('.mile-repo .forge-mark')).toBeNull();

  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub', brandMark: 'github' } },
    {
      forge: 'forgejo',
      capabilities: { label: 'Forgejo', brandMark: 'forgejo' },
    },
  ] as never);

  await expect
    .element(forge().getByRole('radio', { name: /^GitHub/ }))
    .toBeVisible();
  await expect
    .element(forge().getByRole('radio', { name: /^Forgejo/ }))
    .toBeVisible();
  await expect
    .poll(() => document.querySelectorAll('.mile-repo .forge-mark').length)
    .toBe(rows().length);
});

const rows = () => [...document.querySelectorAll('.mile-row')] as HTMLElement[];
const titles = () =>
  rows().map((r) => r.querySelector('button.mile-title')?.textContent?.trim());
const counts = (r: HTMLElement) =>
  [...r.querySelectorAll('.mile-counts > span')].map((s) => s.textContent);
const fill = (r: HTMLElement) => {
  const bar = r.querySelector('.milestone-meter') as HTMLElement;
  const part = bar.firstElementChild as HTMLElement;
  return part.getBoundingClientRect().width / bar.clientWidth;
};
const titleButton = (name: string) =>
  page.getByRole('button', { name, exact: true });

const marks = (scope: string) =>
  [...document.querySelectorAll(`${scope} mark`)].map((m) => m.textContent);
const search = () => page.getByRole('searchbox', { name: 'Search milestones' });

test('a search marks the title, the repository and the description (#8469)', async () => {
  await open([
    {
      ...LIST[0],
      title: 'Gadget, then gadget',
      repo: 'demo-org/gadget-api',
      description: 'Ship the Gadget.',
    },
  ]);
  await search().fill('gadget');
  await expect.poll(() => marks('.mile-title')).toEqual(['Gadget', 'gadget']);
  expect(marks('.repo-link')).toEqual(['gadget']);
  expect(marks('.mile-desc')).toEqual(['Gadget']);
  await expect.element(search()).toHaveFocus();
  // The marks flash once the typing pauses.
  await expect
    .poll(() => document.querySelector('mark[data-flash]'))
    .not.toBeNull();
  await search().fill('');
  await expect.poll(() => marks('.mile-row')).toEqual([]);
});

// The description is one line on a wide window and two on a phone.
for (const [width, name] of [
  [1280, 'wide window'],
  [390, 'phone'],
] as const) {
  test(`a description cut before its match shows whole on a ${name} (#8469)`, async () => {
    await open([{ ...LIST[0], description: `${'word '.repeat(80)}needle` }]);
    // A phone holds the box in the Filters sheet, so the word goes in first.
    await search().fill('needle');
    await page.viewport(width, 900);
    await expect.poll(() => marks('.mile-desc')).toEqual(['needle']);
    const desc = document.querySelector('.mile-desc') as HTMLElement;
    const hidden = () => {
      const m = (
        desc.querySelector('mark') as HTMLElement
      ).getBoundingClientRect();
      const b = desc.getBoundingClientRect();
      return m.right > b.right + 1 || m.bottom > b.bottom + 1;
    };
    await expect.poll(hidden).toBe(false);
  });
}

test('asks for the first page only, with the reader’s day', async () => {
  await open();
  expect(asked).toHaveLength(1);
  expect(Object.fromEntries(lastQuery())).toMatchObject({
    state: 'open',
    sort: 'due',
    page: '1',
    perPage: '25',
  });
  expect(lastQuery().get('today')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

test('shows the rows as given, counted by the server’s total', async () => {
  await open(LIST.slice(0, 4), { total: 1204, all: 10000 });
  expect(titles()).toEqual([
    'Overdue one',
    'Due soon',
    'Far off',
    'Done and dusted',
  ]);
  expect(document.querySelector('.result-count')?.textContent).toMatch(
    /1204\s+open milestones/,
  );
});

test('a milestone with nothing left open says so once, over a full bar', async () => {
  await open();
  const done = rows()[3];
  expect(counts(done)).toEqual(['All 5 closed']);
  await expect.poll(() => fill(done)).toBeCloseTo(1, 2);
  expect(done.dataset.edge).toBe('done');
});

test('progress is said once, beside a bar filled to the share (#8493)', async () => {
  await open([{ ...LIST[0], openCount: 1, closedCount: 11 }]);
  const row = rows()[0];
  expect(counts(row)).toEqual(['11 of 12 closed', '1 open']);
  expect(row.textContent?.match(/11/g)).toHaveLength(1);
  await expect.poll(() => fill(row)).toBeCloseTo(11 / 12, 2);
  const bar = row.querySelector('.milestone-meter') as HTMLElement;
  expect(bar.getAttribute('aria-hidden')).toBe('true');
  expect(row.querySelector('[role="meter"], [role="progressbar"]')).toBeNull();
  expect(row.querySelector('.milestone-pill')).toBeNull();
});

test('a milestone with no issues says so, with a grey edge (#8493)', async () => {
  await open([{ ...LIST[0], dueOn: null, openCount: 0, closedCount: 0 }]);
  const row = rows()[0];
  expect(counts(row)).toEqual(['No issues yet']);
  expect(fill(row)).toBe(0);
  expect(row.dataset.edge).toBe('empty');
});

test('the title is the name in full, described by the progress (#8493)', async () => {
  await open();
  const button = titleButton('Overdue one');
  await expect
    .element(button)
    .toHaveAccessibleDescription('4 of 7 closed 3 open');
});

test('a due pick asks the server and shows its answer', async () => {
  await open();
  await userEvent.click(radio('Due', /^Overdue/));
  await expect.poll(titles).toEqual(['Overdue one']);
  expect(lastQuery().get('due')).toBe('overdue');
  expect(rows()[0].dataset.edge).toBe('overdue');
});

test('Closed and All widen the state', async () => {
  await open();
  await userEvent.click(radio('State', /^Closed/));
  await expect.poll(titles).toEqual(['Shipped long ago']);
  expect(lastQuery().get('state')).toBe('closed');
  await userEvent.click(radio('State', /^All/));
  await expect.poll(() => rows().length).toBe(5);
  expect(lastQuery().has('state')).toBe(false);
});

test('the forge pills choose a forge, and show with two forges only', async () => {
  await open();
  await userEvent.click(radio('Forge', /^Forgejo/));
  await expect.poll(titles).toEqual(['Done and dusted']);
  expect(lastQuery().get('forge')).toBe('forgejo');
  document.body.replaceChildren();
  await open(LIST.slice(0, 3), {
    counts: figures({ forge: { all: 3, github: 3 } }),
  });
  expect(document.querySelector('#milestones-forge')).toBeNull();
});

test('a sort pick asks the server for that order', async () => {
  await open();
  await userEvent.selectOptions(
    page.getByLabelText('Sort milestones by'),
    'Sorted by Repository',
  );
  await expect.poll(() => titles()[0]).toBe('Done and dusted');
  expect(lastQuery().get('sort')).toBe('repo');
});

test('a search that matches nothing says so and clears', async () => {
  await open();
  await userEvent.fill(page.getByLabelText('Search milestones'), 'roadmap');
  await expect
    .element(page.getByText('No open milestone matches “roadmap”.').first())
    .toBeVisible();
  await userEvent.click(
    page.getByRole('button', { name: 'Clear filters' }).first(),
  );
  await expect.poll(() => rows().length).toBe(4);
});

const many = (from: number, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    ...LIST[0],
    number: from + i,
    title: `Milestone ${from + i}`,
  }));
const thirty = (query: URLSearchParams) =>
  query.get('page') === '2'
    ? body(many(26, 5), { total: 30, all: 30, page: 2 })
    : body(many(1, 25), { total: 30, all: 30 });

test('Next asks for the second page', async () => {
  await open(thirty);
  expect(rows()).toHaveLength(25);
  await userEvent.click(
    page.getByRole('button', { name: 'Next', exact: true }),
  );
  await expect.poll(() => rows().length).toBe(5);
  expect(lastQuery().get('page')).toBe('2');
});

test('the page the server gives is the one shown and asked for again', async () => {
  let shrunk = false;
  await open((query) => (shrunk ? body(many(1, 25)) : thirty(query)));
  await userEvent.click(
    page.getByRole('button', { name: 'Next', exact: true }),
  );
  await expect.poll(() => rows().length).toBe(5);
  shrunk = true;
  reread();
  await expect.poll(() => rows().length).toBe(25);
  reread();
  expect(lastQuery().get('page')).toBe('1');
});

// The minute's timer and coming back to the tab read the same way.
const reread = () => document.dispatchEvent(new Event('visibilitychange'));

test('a re-read asks for the page shown and nothing else', async () => {
  await open(thirty);
  await userEvent.click(
    page.getByRole('button', { name: 'Next', exact: true }),
  );
  await expect.poll(() => rows().length).toBe(5);
  asked.length = 0;
  reread();
  expect(asked).toHaveLength(1);
  expect(lastQuery().get('page')).toBe('2');
  expect(lastQuery().get('perPage')).toBe('25');
});

// Keystrokes with no gap, so the pause can't elapse between them.
const type = (...values: string[]) => {
  const box = search().element() as HTMLInputElement;
  for (const value of values) {
    box.value = value;
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }
};

test('a search is asked for once the typing pauses', async () => {
  await open();
  asked.length = 0;
  type('r', 'ro', 'road');
  expect(asked).toEqual([]);
  await expect.poll(() => asked.length).toBe(1);
  expect(lastQuery().get('q')).toBe('road');
});

test('an older answer never replaces a newer one', async () => {
  const held = new Map<string, () => void>();
  await open();
  window.fetch = ((url: string) => {
    const q = new URL(url, location.origin).searchParams.get('q') as string;
    return new Promise<Response>((done) =>
      held.set(q, () => done(json(body([{ ...LIST[0], title: q }])))),
    );
  }) as unknown as typeof fetch;
  type('old');
  await expect.poll(() => held.has('old')).toBe(true);
  type('new');
  await expect.poll(() => held.has('new')).toBe(true);
  held.get('new')?.();
  await expect.poll(titles).toEqual(['new']);
  held.get('old')?.();
  // The late answer has been read once the next task runs.
  await new Promise((done) => setTimeout(done));
  expect(titles()).toEqual(['new']);
});

test('a pick that cannot be read says why and keeps the list', async () => {
  await open();
  const answer = window.fetch;
  window.fetch = (async () =>
    json({ error: 'The forge is down.' }, 502)) as unknown as typeof fetch;
  await userEvent.click(radio('Due', /^Overdue/));
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('The forge is down.');
  expect(rows()).toHaveLength(4);
  window.fetch = answer;
  reread();
  await expect.poll(titles).toEqual(['Overdue one']);
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
});

// Fails every ask from here on. Resolves a task after a failure's reason has
// been read, by which time the page has handled it.
function fail() {
  return new Promise<void>((handled) => {
    window.fetch = (async () => {
      const res = json({ error: 'The forge is down.' }, 502);
      const read = res.json.bind(res);
      res.json = async () => {
        const reason = await read();
        // Runs after the microtasks that carry the reason to the page.
        setTimeout(handled);
        return reason;
      };
      return res;
    }) as unknown as typeof fetch;
  });
}

test('a failed re-read keeps the list and says nothing', async () => {
  await open();
  const handled = fail();
  reread();
  await handled;
  expect(rows()).toHaveLength(4);
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

test('a failed re-read of a page the server moved to says nothing', async () => {
  let shrunk = false;
  await open((query) => (shrunk ? body(many(1, 25)) : thirty(query)));
  await userEvent.click(
    page.getByRole('button', { name: 'Next', exact: true }),
  );
  await expect.poll(() => rows().length).toBe(5);
  shrunk = true;
  reread();
  await expect.poll(() => rows().length).toBe(25);
  const handled = fail();
  reread();
  await handled;
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

test('a page turn that fails leaves the reader on the page shown', async () => {
  await open(thirty);
  const answer = window.fetch;
  fail();
  await userEvent.click(
    page.getByRole('button', { name: 'Next', exact: true }),
  );
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('The forge is down.');
  window.fetch = answer;
  reread();
  expect(lastQuery().get('page')).toBe('1');
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
  expect(rows()).toHaveLength(25);
});

test('the milestone title, by click, Enter and Space, and a click on the row body open the milestone dialog (#8437, #8493)', async () => {
  await open();
  await userEvent.click(titleButton('Overdue one'));
  await expect.element(page.getByRole('dialog')).toBeVisible();
  expect(asked.at(-1)).toContain('/milestones/github/demo-org/gadget-api/1/');
  // The dialog is mounted once for the page's life, so the row click is the
  // second step of this test and not a test of its own.
  const dialog = document.querySelector(
    '#milestone-dialog',
  ) as HTMLDialogElement;
  const title = titleButton('Overdue one').element() as HTMLButtonElement;
  // The close event is queued, so wait for it: opening again before it lands
  // lets the late handler forget the new opener.
  const closeWithEscape = async () => {
    const closed = new Promise((resolve) =>
      dialog.addEventListener('close', resolve, { once: true }),
    );
    await userEvent.keyboard('{Escape}');
    await closed;
    // Closing hands focus back to the title, however it was opened.
    expect(document.activeElement).toBe(title);
  };
  await closeWithEscape();
  for (const press of ['{Enter}', ' ']) {
    title.focus();
    await userEvent.keyboard(press);
    await expect.poll(() => dialog.open).toBe(true);
    await closeWithEscape();
  }
  const note = rows()[0].querySelector('.mile-counts') as HTMLElement;
  await userEvent.click(page.elementLocator(note));
  await expect.poll(() => dialog.open).toBe(true);
});

// The milestone dialog is mounted once, on the first open, so no dialog yet
// counts as closed.
const dialogOpen = () =>
  document.querySelector<HTMLDialogElement>('#milestone-dialog')?.open ?? false;

test("the repository link keeps its own click, and a row's only buttons are its title and its menu (#8437)", async () => {
  await open();
  const row = rows()[0];
  const link = row.querySelector('a.repo-link') as HTMLAnchorElement;
  link.addEventListener('click', (e) => e.preventDefault());
  link.click();
  expect(dialogOpen()).toBe(false);
  const buttons = [...row.querySelectorAll('button')];
  expect(buttons).toHaveLength(2);
  expect(buttons[0].classList).toContain('mile-title');
  expect(buttons[1].classList).toContain('actions-menu-button');
});

test('selecting text in a row does not open the milestone (#8437)', async () => {
  await open();
  const row = rows()[0];
  const note = row.querySelector('.mile-counts') as HTMLElement;
  // The dialog is mounted once and its element is torn down between tests, so
  // count the row's hand-over to the title, which is what opens it.
  let handedOver = 0;
  row
    .querySelector('button.mile-title')
    ?.addEventListener('click', () => handedOver++);
  getSelection()?.selectAllChildren(note);
  expect(getSelection()?.isCollapsed).toBe(false);
  note.click();
  expect(handedOver).toBe(0);
  expect(dialogOpen()).toBe(false);
  // With the selection gone, the same click goes to the title.
  getSelection()?.removeAllRanges();
  note.click();
  expect(handedOver).toBe(1);
});

test('says so when no repository has a milestone', async () => {
  await open([], {
    counts: figures({ forge: { all: 0 } }),
  });
  await expect.element(page.getByText(/No milestones yet/)).toBeVisible();
});

test('says so when a forge could not be read, and shows the rest', async () => {
  await open(LIST.slice(0, 4), {
    forges: [
      { forge: 'github', readable: true },
      { forge: 'forgejo', readable: false },
    ],
  });
  await expect
    .element(page.getByText(/Couldn’t read milestones from Forgejo/))
    .toBeVisible();
  expect(rows()).toHaveLength(4);
});

test('says so while the server is still reading', async () => {
  await open(LIST, { filling: true });
  await expect
    .element(page.getByText(/Still reading milestones/))
    .toBeVisible();
});

test('a signed-out reader is sent to sign in', async () => {
  window.fetch = (async () =>
    new Response('{}', { status: 401 })) as unknown as typeof fetch;
  await render(MilestonesPage);
  await expect
    .element(page.getByText(/Sign in to read the milestones/))
    .toBeVisible();
});

test('a failed read says why', async () => {
  window.fetch = (async () =>
    new Response(JSON.stringify({ error: 'The forge is down.' }), {
      status: 502,
    })) as unknown as typeof fetch;
  await render(MilestonesPage);
  await expect.element(page.getByText('The forge is down.')).toBeVisible();
});

// ---- the shared filter bar and sheet (#8417) ----

const radio = (group: string, name: RegExp | string) =>
  page.getByRole('radiogroup', { name: group }).getByRole('radio', { name });

test('the filters sit in the shared bar, with Clear filters disabled until one is chosen', async () => {
  await open();
  const bar = document.querySelector('.filter-bar') as HTMLElement;
  expect(bar.getAttribute('role')).toBe('search');
  for (const id of ['milestones-state', 'milestones-due', 'milestones-forge']) {
    expect(bar.querySelector('#' + id + '-label'), id).not.toBeNull();
  }
  expect(
    bar.querySelector('input.filter-field#milestones-search'),
  ).not.toBeNull();
  const clear = page.getByRole('button', { name: 'Clear filters' });
  await expect.element(clear).toBeDisabled();
  await userEvent.click(radio('State', /^Closed/));
  await expect.element(clear).toBeEnabled();
});

test('All and Any carry no count, a narrowing choice does, after its words', async () => {
  await open();
  await expect.element(radio('State', 'All')).toBeVisible();
  await expect.element(radio('Due', 'Any')).toBeVisible();
  await expect.element(radio('Forge', 'All')).toBeVisible();
  await expect.element(radio('State', 'Closed 1')).toBeVisible();
  await expect.element(radio('Due', 'Overdue 1')).toBeVisible();
});

test('a chosen pill the other filters leave empty says it matches nothing', async () => {
  await open();
  await userEvent.click(radio('State', /^Closed/));
  await userEvent.click(radio('Due', /^Overdue/));
  // Unanchored: while the pointer rests on the pill its hover note is
  // drawn in front of the words.
  const chosen = radio('Due', /Overdue/);
  await expect.element(chosen).toHaveAttribute('data-no-match', 'true');
  await expect
    .element(chosen)
    .toHaveAccessibleDescription('Nothing matches with the other filters');
  await expect.element(chosen).toHaveTextContent('Overdue matches nothing');
  await expect.element(chosen).toHaveAttribute('aria-checked', 'true');
});

test('a phone gets the Filters button, and the shared sheet applies as it changes', async () => {
  await open();
  await page.viewport(390, 844);
  const button = page.getByRole('button', { name: 'Filters', exact: true });
  await expect.element(button).toBeVisible();
  await userEvent.click(button);
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await expect.element(sheet).toBeVisible();
  await userEvent.click(
    sheet
      .getByRole('radiogroup', { name: 'Due' })
      .getByRole('radio', { name: /^Overdue/ }),
  );
  await expect.poll(titles).toEqual(['Overdue one']);
  await expect
    .element(page.getByRole('button', { name: 'Show 1 result' }))
    .toBeVisible();
  await userEvent.click(page.getByRole('button', { name: 'Show 1 result' }));
  await expect
    .element(page.getByRole('button', { name: 'Filters (1)' }))
    .toBeVisible();
});

test('Clear filters in the sheet puts every filter back', async () => {
  await open();
  await page.viewport(390, 844);
  await userEvent.click(
    page.getByRole('button', { name: 'Filters', exact: true }),
  );
  const sheet = page.getByRole('dialog', { name: 'Filters' });
  await userEvent.click(
    sheet
      .getByRole('radiogroup', { name: 'State' })
      .getByRole('radio', { name: /^All/ }),
  );
  await expect.poll(() => rows().length).toBe(5);
  await userEvent.click(sheet.getByRole('button', { name: 'Clear filters' }));
  await expect.poll(() => rows().length).toBe(4);
});

test("each forge pill carries its forge's mark", async () => {
  await open();
  const marks = document.querySelectorAll(
    '[aria-labelledby="milestones-forge-label"] svg.forge-mark',
  );
  expect([...marks].map((m) => m.getAttribute('data-mark')).sort()).toEqual([
    'forgejo',
    'github',
  ]);
});
