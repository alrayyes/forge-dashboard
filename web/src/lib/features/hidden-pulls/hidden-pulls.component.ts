import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import {
  HiddenPanel,
  type HiddenPull,
  HiddenPulls,
  HiddenToggle,
} from './index.js';

// Hide one pull request (#841): the link to the hidden ones, the status line
// and the list, drawn from one state. The whole journey stays in
// tests/hide-pull-request.spec.ts.

const mounted: ReturnType<typeof mount>[] = [];
const drawn: HiddenPulls[] = [];
const pr: HiddenPull = {
  forge: 'hub',
  repo: 'o/r',
  number: 2,
  title: 'Two',
};

afterEach(() => {
  // An open list listens for the tab being shown; none outlives its test.
  for (const state of drawn.splice(0)) state.setOpen(false);
  for (const component of mounted.splice(0)) void unmount(component);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function draw(answers: { status?: number; hidden?: HiddenPull[] } = {}) {
  const posts: { url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(null, { status: answers.status ?? 204 });
    }
    return Response.json({
      pullRequests: [
        ...(answers.hidden ?? []).map((p) => ({ ...p, hidden: true })),
        { ...pr, number: 9 },
      ],
    });
  });
  const state = new HiddenPulls();
  drawn.push(state);
  const refresh = vi.fn(async () => {});
  state.connect(refresh);
  for (const component of [HiddenToggle, HiddenPanel])
    mounted.push(
      mount(component, { target: document.body, props: { hidden: state } }),
    );
  flushSync();
  const byId = (id: string) => document.getElementById(id) as HTMLElement;
  return {
    state,
    posts,
    refresh,
    toggle: () => byId('hidden-prs-toggle'),
    panel: () => byId('hidden-prs-panel'),
    status: () => byId('hide-status'),
    items: () => [...document.querySelectorAll('#hidden-prs-list .row')],
  };
}

const dialog = (holds: boolean) => ({
  holds: () => holds,
  fail: vi.fn(),
  close: vi.fn(async () => {}),
});

test('the link shows only while something is hidden, with the count', () => {
  const page = draw();
  expect(page.toggle().hidden).toBe(true);

  page.state.sync(2);
  expect(page.toggle().hidden).toBe(false);
  expect(page.toggle().textContent?.trim()).toBe('Hidden (2)');
});

test('opening lists only the hidden ones, and nothing hidden closes it', async () => {
  const page = draw({ hidden: [pr] });
  page.state.sync(1);

  page.toggle().click();
  await vi.waitFor(() => expect(page.items()).toHaveLength(1));
  expect(page.toggle().getAttribute('aria-expanded')).toBe('true');
  expect(page.panel().hidden).toBe(false);
  expect(page.items()[0]?.textContent).toContain('o/r');
  expect(page.items()[0]?.textContent).toContain('#2');
  expect(page.items()[0]?.textContent).toContain('Two');

  page.state.sync(0);
  expect(page.panel().hidden).toBe(true);
  expect(page.toggle().getAttribute('aria-expanded')).toBe('false');
});

test('hiding posts, says so and focuses Undo, which restores', async () => {
  const page = draw();
  const open = dialog(true);

  await page.state.hide(pr, 7, open);
  expect(open.close).toHaveBeenCalledOnce();
  expect(page.posts[0]).toEqual({
    url: '/api/v1/pull-requests/hide',
    body: { forge: 'hub', fullName: 'o/r', number: 2, days: 7 },
  });
  expect(page.status().textContent).toContain('Hid PR #2 ‘Two’.');
  const undo = page.status().querySelector('button') as HTMLButtonElement;
  expect(document.activeElement).toBe(undo);

  undo.click();
  await vi.waitFor(() =>
    expect(page.status().textContent).toContain('Restored PR #2'),
  );
  expect(page.status().querySelector('button')).toBeNull();
  expect(page.refresh).toHaveBeenCalledTimes(2);
});

test('a refused hide is said in the open dialog, or else on the page', async () => {
  const page = draw({ status: 500 });
  const open = dialog(true);

  await page.state.hide(pr, undefined, open);
  expect(open.fail).toHaveBeenCalledWith(
    'Couldn’t hide PR #2 ‘Two’. Try again.',
  );
  expect(page.status().hidden).toBe(true);
  expect(open.close).not.toHaveBeenCalled();

  await page.state.hide(pr, undefined, dialog(false));
  expect(page.status().textContent).toContain('Couldn’t hide PR #2');
  expect(page.refresh).not.toHaveBeenCalled();
});

test('a name in the list opens that pull request, and Restore does not', async () => {
  const page = draw({ hidden: [pr] });
  const show = vi.fn();
  page.state.connect(page.refresh, show);
  page.state.sync(1);
  page.toggle().click();
  await vi.waitFor(() => expect(page.items()).toHaveLength(1));
  const row = page.items()[0] as Element;
  const name = row.querySelector<HTMLButtonElement>('button.title');
  const restore = row.querySelector<HTMLButtonElement>('.row-action');

  name?.click();
  expect(show).toHaveBeenCalledExactlyOnceWith(
    { ...pr, hidden: true },
    name?.id,
  );
  expect(name?.textContent).toContain('Two');
  expect(page.posts).toEqual([]);

  restore?.click();
  await vi.waitFor(() => expect(page.posts).toHaveLength(1));
  expect(show).toHaveBeenCalledOnce();
});

// The dialog's footer, as the page draws what it is handed.
function footerOf(page: ReturnType<typeof draw>, item: HiddenPull) {
  const host = document.body.appendChild(document.createElement('div'));
  const row = document.body.appendChild(document.createElement('button'));
  row.id = 'row-2';
  const close = vi.fn(async () => {});
  page.state.footer(item, {
    holds: () => true,
    close,
    rowId: row.id,
    render: ({ status, feedback, actions }) =>
      host.replaceChildren(
        ...[status, feedback, ...actions].filter((node) => node !== null),
      ),
  });
  return { host, row, close };
}

test('the dialog of a hidden one says so and restores it, never hides it', async () => {
  const page = draw();
  const { host, row, close } = footerOf(page, { ...pr, hidden: true });

  expect(host.textContent).toContain(
    'This pull request is hidden. Hidden until you restore it.',
  );
  const buttons = [...host.querySelectorAll('button')];
  expect(buttons.map((b) => b.textContent)).toEqual([
    'Restore this pull request',
  ]);

  buttons[0]?.click();
  await vi.waitFor(() => expect(document.activeElement).toBe(row));
  expect(page.posts[0]?.url).toBe('/api/v1/pull-requests/unhide');
  expect(close).toHaveBeenCalledOnce();
  expect(page.status().textContent).toContain('Restored PR #2');
});

test('a double click on the dialog’s Restore asks once', async () => {
  const page = draw();
  const { host, row } = footerOf(page, { ...pr, hidden: true });
  const button = host.querySelector('button');

  button?.click();
  button?.click();

  await vi.waitFor(() => expect(document.activeElement).toBe(row));
  expect(page.posts).toHaveLength(1);
});

test('a refused restore is said in the dialog, which stays open', async () => {
  const page = draw({ status: 500 });
  const { host, close } = footerOf(page, { ...pr, hidden: true });

  host.querySelector('button')?.click();
  await vi.waitFor(() =>
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'Couldn’t restore PR #2 ‘Two’. Try again.',
    ),
  );
  expect(document.activeElement).toBe(host.querySelector('button'));
  expect(close).not.toHaveBeenCalled();
});

test('one that is not hidden gets an empty footer', () => {
  const page = draw();
  expect(footerOf(page, pr).host.childElementCount).toBe(0);
});

// The open Hidden list follows what changes elsewhere (#6434).
function countReads() {
  let reads = 0;
  const answer = async () => {
    reads++;
    return Response.json({ pullRequests: [{ ...pr, hidden: true }] });
  };
  vi.stubGlobal('fetch', answer);
  return () => reads;
}

test('an open list is read again when the hidden count changes', async () => {
  const page = draw({ hidden: [pr] });
  page.state.sync(1);
  page.toggle().click();
  await vi.waitFor(() => expect(page.items()).toHaveLength(1));
  const reads = countReads();

  page.state.sync(1);
  expect(reads()).toBe(0);
  page.state.sync(2);
  await vi.waitFor(() => expect(reads()).toBe(1));
});

test('an open list is read again when the tab is shown, a closed one is not', async () => {
  const page = draw({ hidden: [pr] });
  page.state.sync(1);
  const reads = countReads();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(reads()).toBe(0);

  page.toggle().click();
  await vi.waitFor(() => expect(reads()).toBe(1));
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(() => expect(reads()).toBe(2));

  page.toggle().click();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(reads()).toBe(2);
});
