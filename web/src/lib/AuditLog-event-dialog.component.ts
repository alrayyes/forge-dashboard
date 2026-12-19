import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import AuditLog from './AuditLog.svelte';
import { dialogAxe } from './dialog-axe';
import { setTimezoneSetting } from './time.svelte';

// The audit log's event dialog and its copy buttons (#7073).

const realFetch = window.fetch;
beforeEach(async () => {
  await page.viewport(1280, 900);
  setTimezoneSetting('Pacific/Auckland');
});
afterEach(() => {
  window.fetch = realFetch;
  setTimezoneSetting('');
  vi.restoreAllMocks();
  history.replaceState(history.state, '', location.pathname);
});

const merge = {
  id: 7,
  at: new Date(Date.now() - 12 * 60_000).toISOString(),
  type: 'forge_call',
  severity: 'info',
  subject: 'merge',
  attrs: {
    forge: 'github',
    repo: 'octo-demo/widgets',
    number: '42',
    initiator: 'user',
    colour: 'teal',
  },
};
const body = { events: [merge], cut: true, earliest: merge.at };

function serve() {
  window.fetch = (() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )) as unknown as typeof fetch;
}

function clipboard() {
  const written: string[] = [];
  vi.spyOn(navigator.clipboard, 'writeText').mockImplementation((t) => {
    written.push(t);
    return Promise.resolve();
  });
  return written;
}

test('the arrow button opens a dialog with every stored field', async () => {
  serve();
  render(AuditLog);
  await userEvent.click(
    page.getByRole('button', { name: /^Open event Merged/ }),
  );
  const dialog = page.getByRole('dialog', { name: 'Merged pull request' });
  await expect.element(dialog).toBeVisible();
  for (const text of ['When', 'What', 'Target', 'Who', 'colour', 'teal']) {
    await expect.element(dialog.getByText(text, { exact: true })).toBeVisible();
  }
  await expect.element(dialog.getByText('octo-demo/widgets')).toBeVisible();
});

test('a click on the row opens it and Escape closes it', async () => {
  serve();
  render(AuditLog);
  await userEvent.click(
    page.getByRole('cell', { name: 'Merged', exact: true }),
  );
  await expect
    .element(page.getByRole('dialog', { name: 'Merged pull request' }))
    .toBeVisible();
  await userEvent.keyboard('{Escape}');
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(0);
});

test('a row copy button copies the event and opens nothing', async () => {
  serve();
  const written = clipboard();
  render(AuditLog);
  await userEvent.click(page.getByRole('button', { name: /^Copy event/ }));
  await expect.poll(() => written.length).toBe(1);
  expect(JSON.parse(written[0])).toEqual(merge);
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(0);
  await expect.element(page.getByRole('status').first()).toBeInTheDocument();
});

test('copy results holds the query, cut, earliest and each event once', async () => {
  serve();
  const written = clipboard();
  render(AuditLog);
  await userEvent.click(
    page.getByRole('button', { name: 'Copy results as JSON' }),
  );
  await expect.poll(() => written.length).toBe(1);
  const out = JSON.parse(written[0]);
  expect(Object.keys(out)).toEqual(['query', 'cut', 'earliest', 'events']);
  expect(out.query.type).toBe('forge_call');
  expect(out.query.since).toBeTruthy();
  expect(out.query.minSeverity).toBeUndefined();
  expect(out.cut).toBe(true);
  expect(out.events).toEqual([merge]);
});

test('selecting text in a row does not open the event', async () => {
  serve();
  render(AuditLog);
  const cell = page.getByRole('cell', { name: 'Merged', exact: true });
  await expect.element(cell).toBeVisible();
  const el = cell.element();
  getSelection()?.selectAllChildren(el);
  // A drag-select ends in a click with the selection still held.
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(document.querySelectorAll('dialog[open]')).toHaveLength(0);
});

test('the heading of a merged pull request has the merged icon', async () => {
  serve();
  render(AuditLog);
  await userEvent.click(
    page.getByRole('button', { name: /^Open event Merged/ }),
  );
  const heading = page.getByRole('heading', {
    level: 2,
    name: 'Merged pull request',
  });
  await expect.element(heading).toBeVisible();
  const icon = heading.element().querySelector('svg.audit-icon');
  expect(icon).not.toBeNull();
  expect(icon?.getAttribute('aria-hidden')).toBe('true');
  // The merge glyph: three circles joined by a path.
  expect(icon?.querySelectorAll('circle')).toHaveLength(3);
});

test('Repository and Number use the monospace font', async () => {
  serve();
  render(AuditLog);
  await userEvent.click(
    page.getByRole('button', { name: /^Open event Merged/ }),
  );
  const dialog = page.getByRole('dialog', { name: 'Merged pull request' });
  await expect.element(dialog).toBeVisible();
  const family = (el: Element) => getComputedStyle(el).fontFamily;
  const proportional = family(dialog.getByText('Target').element());
  for (const value of ['octo-demo/widgets', '42']) {
    const el = dialog.getByText(value, { exact: true }).element();
    expect(family(el)).toMatch(/monospace/);
    expect(family(el)).not.toBe(proportional);
  }
});

for (const width of [390, 1280]) {
  test(`the event dialog has no axe violations at ${width}px`, async () => {
    await page.viewport(width, 900);
    serve();
    render(AuditLog);
    await userEvent.click(
      page.getByRole('button', { name: /^Open event Merged/ }),
    );
    await expect
      .element(page.getByRole('dialog', { name: 'Merged pull request' }))
      .toBeVisible();
    const axeFor = dialogAxe(
      () =>
        document.querySelector('dialog.ae-dialog[open]') as HTMLDialogElement,
    );
    expect(await axeFor.clean(), 'axe').toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
    axeFor.reset();
  });
}
