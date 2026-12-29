import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { CONFIRM_GUARD_MS } from './confirm-arm';
import { AXE_TAGS } from './dialog-axe';
import MilestonesPage from './MilestonesPage.svelte';
import { body, counts, json, LIST, ready } from './milestones-page-fixture';

// Closing and reopening a milestone from the page (#9042).

const realFetch = window.fetch;
afterEach(() => {
  window.fetch = realFetch;
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

type Row = (typeof LIST)[number];
type Sent = { path: string; body: unknown };

// A server that holds rows' states: an open read leaves the closed ones out.
async function open(
  rows: Row[] = LIST.slice(0, 4),
  { refuse = '', state = '' } = {},
) {
  const held = rows.map((r) => ({ ...r }));
  const sent: Sent[] = [];
  window.fetch = (async (url: string, init?: RequestInit) => {
    const at = new URL(String(url), location.origin);
    const action = /\/milestones\/(close|reopen)$/.exec(at.pathname)?.[1];
    if (action) {
      const asked = JSON.parse(String(init?.body));
      sent.push({ path: at.pathname, body: asked });
      if (refuse) return json({ code: 'permission', message: refuse }, 403);
      const hit = held.find(
        (r) => r.repo === asked.fullName && r.number === asked.number,
      ) as Row;
      hit.state = action === 'close' ? 'closed' : 'open';
      return new Response(null, { status: 204 });
    }
    const want = at.searchParams.get('state') ?? 'open';
    const left = held.filter((r) => want === 'all' || r.state === want);
    const openNow = held.filter((r) => r.state === 'open').length;
    return json(
      body(left, {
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

const violations = async () =>
  (await axe.run(document.body, { runOnly: AXE_TAGS })).violations.map(
    (v) => `${v.id}: ${v.help}`,
  );

for (const scheme of ['light', 'dark']) {
  test(`axe finds nothing while asking, after closing and after a refusal, ${scheme}`, async () => {
    document.documentElement.setAttribute('data-theme', scheme);
    await open();
    await choose('Overdue one', 'Close milestone');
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
