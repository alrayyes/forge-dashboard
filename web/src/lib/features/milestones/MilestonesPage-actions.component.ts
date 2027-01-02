import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { CONFIRM_GUARD_MS } from '../../data/confirm-arm';
import { AXE_TAGS } from '../../dialogs/dialog-axe';
import { settled } from '../../ui/animations-settled';
import '../../../style.css';
import {
  body,
  counts,
  json,
  LIST,
  ready,
} from '../../data/milestones-page-fixture';
import MilestonesPage from './MilestonesPage.svelte';

// Closing and reopening a milestone from the page (#9042).

const realFetch = window.fetch;
afterEach(() => {
  vi.restoreAllMocks();
  window.fetch = realFetch;
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

type Row = (typeof LIST)[number];
type Sent = { path: string; body: unknown };

// A server that holds rows' states: an open read leaves the closed ones out.
async function open(
  rows: Row[] = LIST.slice(0, 4),
  { refuse = '', state = '', gate = Promise.resolve() } = {},
) {
  const held = rows.map((r) => ({ ...r }));
  const sent: Sent[] = [];
  window.fetch = (async (url: string, init?: RequestInit) => {
    const at = new URL(String(url), location.origin);
    const action = /\/milestones\/(close|reopen)$/.exec(at.pathname)?.[1];
    if (action) {
      const asked = JSON.parse(String(init?.body));
      sent.push({ path: at.pathname, body: asked });
      await gate;
      if (refuse) return json({ code: 'permission', message: refuse }, 403);
      const hit = held.find(
        (r) => r.repo === asked.fullName && r.number === asked.number,
      ) as Row;
      hit.state = action === 'close' ? 'closed' : 'open';
      return new Response(null, { status: 204 });
    }
    const want = at.searchParams.get('state') ?? 'open';
    const forge = at.searchParams.get('forge');
    const left = held.filter(
      (r) =>
        (want === 'all' || r.state === want) && (!forge || r.forge === forge),
    );
    // Paged as the server does: no such page answers the last one.
    const last = Math.max(1, Math.ceil(left.length / 25));
    const number = Math.min(Number(at.searchParams.get('page') ?? 1), last);
    const openNow = held.filter((r) => r.state === 'open').length;
    return json(
      body(left.slice((number - 1) * 25, number * 25), {
        total: left.length,
        page: number,
        all: held.length,
        counts: counts({
          state: {
            open: openNow,
            closed: held.length - openNow,
            all: held.length,
          },
        }),
      }),
    );
  }) as typeof fetch;
  await page.viewport(1280, 900);
  await render(MilestonesPage);
  await expect.element(ready()).toBeVisible();
  if (state) await userEvent.click(page.getByRole('radio', { name: state }));
  return { sent };
}

const rows = () => [...document.querySelectorAll<HTMLElement>('.mile-row')];
const titles = () =>
  rows().map((r) => r.querySelector('.mile-title')?.textContent?.trim());
const row = (title: string) =>
  page.getByRole('listitem').filter({ hasText: title });
const menu = (title: string) =>
  page.getByRole('button', { name: `More actions for ${title}` });
const button = (title: string, name: string) =>
  row(title).getByRole('button', { name, exact: true });
const status = () => document.querySelector('.mile-done')?.textContent?.trim();
const pause = () => new Promise((r) => setTimeout(r, CONFIRM_GUARD_MS + 50));

async function choose(title: string, item: string) {
  await userEvent.click(menu(title));
  await userEvent.click(page.getByRole('menuitem', { name: item }));
}

test('closing asks first, saying how many issues are open', async () => {
  const { sent } = await open();
  await choose('Overdue one', 'Close milestone');
  const ask = page.getByRole('group', { name: 'Confirm closing Overdue one' });
  await expect.element(ask).toMatchTextContent(/Close “Overdue one”\?/);
  await expect
    .element(ask)
    .toMatchTextContent(
      /3 issues are still open\. Closing doesn't close them\./,
    );
  await expect
    .element(ask.getByRole('button', { name: 'Yes, close milestone' }))
    .toHaveFocus();
  expect(sent).toEqual([]);

  await userEvent.click(ask.getByRole('button', { name: 'Not now' }));
  await expect.element(ask).not.toBeInTheDocument();
  await expect.element(menu('Overdue one')).toHaveFocus();
  expect(sent).toEqual([]);
});

test('a closed row stays where it was, marked and focused, until the filter changes', async () => {
  const { sent } = await open();
  await choose('Due soon', 'Close milestone');
  await pause();
  await userEvent.click(button('Due soon', 'Yes, close milestone'));

  await expect.poll(status).toBe('Closed “Due soon” in demo-org/widget-ui.');
  expect(sent).toEqual([
    {
      path: '/api/v1/milestones/close',
      body: { forge: 'github', fullName: 'demo-org/widget-ui', number: 2 },
    },
  ]);
  // The server's counts, with the row still in its place.
  await expect
    .element(page.getByRole('radio', { name: 'Closed 1' }))
    .toBeVisible();
  expect(titles()).toEqual([
    'Overdue one',
    'Due soon',
    'Far off',
    'Done and dusted',
  ]);
  await expect.element(row('Due soon')).toMatchTextContent(/Closed/);
  await expect.element(menu('Due soon')).toHaveFocus();

  await userEvent.click(page.getByRole('radio', { name: /^All/ }).first());
  await userEvent.click(page.getByRole('radio', { name: /^Open/ }));
  await expect
    .poll(titles)
    .toEqual(['Overdue one', 'Far off', 'Done and dusted']);
  expect(status()).toBe('');
});

test('a row with no open issues has its own Close button and no menu', async () => {
  await open();
  await expect.element(menu('Done and dusted')).not.toBeInTheDocument();
  await userEvent.click(button('Done and dusted', 'Close milestone'));
  await expect
    .element(row('Done and dusted'))
    .toMatchTextContent(/No issues are still open\./);
  await expect
    .element(button('Done and dusted', 'Close milestone'))
    .not.toBeInTheDocument();
  await userEvent.click(button('Done and dusted', 'Not now'));
  await expect
    .element(button('Done and dusted', 'Close milestone'))
    .toHaveFocus();
});

test('reopening does not ask, and leaves focus on the row', async () => {
  const { sent } = await open([LIST[4]], { state: 'Closed 1' });
  await expect.element(row('Shipped long ago')).toMatchTextContent(/Closed/);
  await choose('Shipped long ago', 'Reopen milestone');

  await expect
    .poll(status)
    .toBe('Reopened “Shipped long ago” in demo-org/old.');
  expect(sent[0].path).toBe('/api/v1/milestones/reopen');
  expect(titles()).toEqual(['Shipped long ago']);
  await expect
    .element(button('Shipped long ago', 'Close milestone'))
    .toHaveFocus();
  await expect
    .element(row('Shipped long ago'))
    .toMatchTextContent(/Overdue since/);
});

test('a refusal says why in the row and changes nothing', async () => {
  await open(undefined, { refuse: 'The app may not write here.' });
  await choose('Far off', 'Close milestone');
  await pause();
  await userEvent.click(button('Far off', 'Yes, close milestone'));

  await expect
    .element(row('Far off').getByRole('alert'))
    .toMatchTextContent(
      /Couldn't close “Far off” in demo-org\/zeta: The app may not write here\./,
    );
  await expect.element(row('Far off')).not.toMatchTextContent(/Closed/);
  await expect.element(menu('Far off')).toHaveFocus();
  expect(status()).toBe('');
});

test('a click on the question does not open the dialog', async () => {
  await open();
  await choose('Overdue one', 'Close milestone');
  await userEvent.click(page.getByText(/3 issues are still open/));
  await new Promise((r) => setTimeout(r, 100));
  expect(document.querySelector('dialog[open]')).toBeNull();
});

const violations = async () => {
  await settled();
  const found = await axe.run(document.body, { runOnly: AXE_TAGS });
  return found.violations.map((v) => `${v.id}: ${v.help}`);
};

for (const scheme of ['light', 'dark']) {
  test(`axe finds nothing while asking, after closing and after a refusal, ${scheme}`, async () => {
    document.documentElement.setAttribute('data-theme', scheme);
    await open();
    await choose('Overdue one', 'Close milestone');
    // axe skips an invisible button and fails a half faded one.
    const confirm = button('Overdue one', 'Yes, close milestone').element();
    await settled();
    expect(getComputedStyle(confirm).opacity).toBe('1');
    expect(await violations()).toEqual([]);
    await pause();
    await userEvent.click(button('Overdue one', 'Yes, close milestone'));
    await expect.poll(status).toContain('Closed');
    expect(await violations()).toEqual([]);

    document.body.replaceChildren();
    await open(undefined, { refuse: 'The app may not write here.' });
    await choose('Far off', 'Close milestone');
    await pause();
    await userEvent.click(button('Far off', 'Yes, close milestone'));
    await expect.element(row('Far off').getByRole('alert')).toBeVisible();
    expect(await violations()).toEqual([]);
  });
}

test('closing the only row of the last page leaves a way back', async () => {
  const many = Array.from({ length: 26 }, (_, i) => ({
    ...LIST[0],
    number: i + 1,
    title: `Milestone ${i + 1}`,
  }));
  await open(many);
  await userEvent.click(page.getByRole('button', { name: 'Next' }));
  await expect.poll(titles).toEqual(['Milestone 26']);
  await choose('Milestone 26', 'Close milestone');
  await pause();
  await userEvent.click(button('Milestone 26', 'Yes, close milestone'));
  await expect.poll(status).toContain('Closed “Milestone 26”');

  const where = () =>
    document.querySelector('.pagination-status')?.textContent?.trim();
  await expect.poll(where).toBe('Page 2 of 2');
  await userEvent.click(page.getByRole('button', { name: 'Previous' }));
  await expect.poll(() => titles().length).toBe(25);
  expect(where()).toBeUndefined();
});

test('the button that confirms is described by the question', async () => {
  await open();
  await choose('Overdue one', 'Close milestone');
  await expect
    .element(page.getByRole('button', { name: 'Yes, close milestone' }))
    .toHaveAccessibleDescription(/3 issues are still open/);
});

for (const answer of ['Yes, close milestone', 'Not now']) {
  test(`Escape on "${answer}" drops the question`, async () => {
    const { sent } = await open();
    await choose('Overdue one', 'Close milestone');
    (button('Overdue one', answer).element() as HTMLElement).focus();
    await userEvent.keyboard('{Escape}');
    await expect
      .element(page.getByRole('group', { name: /Confirm closing/ }))
      .not.toBeInTheDocument();
    await expect.element(menu('Overdue one')).toHaveFocus();
    expect(sent).toEqual([]);
  });
}

test('Enter held down from the button that asked does not confirm', async () => {
  const { sent } = await open();
  // Long past the double-click guard by the time the key repeats.
  let now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
  (
    button('Done and dusted', 'Close milestone').element() as HTMLElement
  ).focus();
  // Down three times and up once, as a held key repeats.
  await userEvent.keyboard('{Enter>3/}');
  await expect
    .element(button('Done and dusted', 'Yes, close milestone'))
    .toBeInTheDocument();
  await new Promise((r) => setTimeout(r, 100));
  expect(sent).toEqual([]);
});

function gated() {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release };
}

for (const [outcome, refuse] of [
  ['success', ''],
  ['refusal', 'The app may not write here.'],
]) {
  test(`a ${outcome} shows though the filter changed mid-request`, async () => {
    const { gate, release } = gated();
    await open(undefined, { gate, refuse });
    await choose('Far off', 'Close milestone');
    await pause();
    await userEvent.click(button('Far off', 'Yes, close milestone'));
    await userEvent.click(page.getByRole('radio', { name: /^forgejo/i }));
    await expect.poll(titles).toEqual(['Done and dusted']);
    release();

    const said = refuse
      ? () => document.querySelector('[role="alert"]')?.textContent?.trim()
      : status;
    await expect.poll(said).toContain('“Far off” in demo-org/zeta');
    expect(titles()).toEqual(['Done and dusted']);
    // The next change of filter is done with it.
    await userEvent.click(page.getByRole('radio', { name: /^forgejo/i }));
    await userEvent.click(page.getByRole('radio', { name: /^All/ }).first());
    await expect.poll(said).toBeFalsy();
  });
}

for (const width of [1280, 390]) {
  test(`the menu of the last row is not cut off at ${width}px`, async () => {
    await open(LIST.slice(0, 3).map((r) => ({ ...r, description: '' })));
    await page.viewport(width, 900);
    await userEvent.click(menu('Far off'));
    const item = page
      .getByRole('menuitem', { name: 'Close milestone' })
      .element();
    item.scrollIntoView({ block: 'nearest' });
    const box = item.getBoundingClientRect();
    for (const y of [box.top + 2, box.bottom - 2])
      expect(document.elementFromPoint(box.left + box.width / 2, y)).toBe(item);
  });
}
