import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dialogAxe } from '#lib/dialogs/dialog-axe.js';
import CommitHash from '#lib/ui/CommitHash.svelte';
import DeploymentHistoryDialog from './DeploymentHistoryDialog.svelte';
import type { DeploymentHistory } from './deployment-history.js';
import '../../../style.css';

const signIn = vi.hoisted(() => ({ goToSignIn: vi.fn() }));
vi.mock('#lib/data/sign-in.js', async (original) => ({
  ...(await original<typeof import('#lib/data/sign-in.js')>()),
  goToSignIn: signIn.goToSignIn,
}));

// The dialog itself: what it reads when opened, each entry's words, and how it
// closes. The read is deployment-history.test.ts's.

beforeEach(() => page.viewport(1280, 900));
afterEach(() => vi.restoreAllMocks());

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const entry = (
  state: 'success' | 'failed',
  tag: string,
  over: Record<string, unknown> = {},
) => ({
  state,
  live: false,
  tag,
  sha: '7d02fa3',
  fullSha: '7d02fa3000000000000000000000000000000000',
  at: ago(20),
  actor: { login: 'sam-example' },
  runUrl: 'https://example.com/run/7',
  ...over,
});

const history: DeploymentHistory = {
  environment: 'production',
  historyUrl: 'https://example.com/history',
  more: true,
  items: [
    entry('failed', 'v2.5.0'),
    entry('success', 'v2.4.1', { live: true, at: ago(2 * 24 * 60) }),
    entry('success', 'v2.4.0', { runUrl: undefined, at: ago(6 * 24 * 60) }),
  ],
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const stubRead = (...replies: (Response | Promise<Response>)[]) => {
  const spy = vi.spyOn(window, 'fetch');
  for (const r of replies) spy.mockReturnValueOnce(Promise.resolve(r));
  return spy;
};

async function open() {
  const opener = document.createElement('button');
  opener.textContent = 'production';
  document.body.append(opener);
  onTestEnd.push(() => opener.remove());
  const screen = await render(DeploymentHistoryDialog, {
    commitHash: CommitHash,
  });
  opener.focus();
  screen.component.open({
    forge: 'github',
    fullName: 'example-org/shop-api',
    environment: 'production',
    repoUrl: 'https://example.com/example-org/shop-api',
    opener,
  });
  return { screen, opener };
}

const onTestEnd: (() => void)[] = [];
afterEach(() => {
  for (const end of onTestEnd.splice(0)) end();
});

const dialog = () =>
  page.getByRole('dialog', { name: 'Deployments to production' });
const entries = () => dialog().getByRole('listitem');

test('reads the history when opened, and says so meanwhile', async () => {
  let land: (r: Response) => void = () => {};
  const spy = stubRead(new Promise<Response>((r) => (land = r)));
  await open();
  await expect.element(dialog()).toBeVisible();
  await expect.element(page.getByText('Loading deployments')).toBeVisible();
  await expect.element(page.getByText('example-org/shop-api')).toBeVisible();
  expect(spy).toHaveBeenCalledTimes(1);
  land(reply(history));
  await expect.element(entries()).toHaveLength(3);
});

test('lists each deployment, and marks the live one', async () => {
  stubRead(reply(history));
  await open();
  await expect.element(entries()).toHaveLength(3);
  expect(entries().nth(0).element().textContent).toContain('Failed');
  expect(entries().nth(0).element().textContent).toContain('v2.5.0');
  expect(entries().nth(0).element().textContent).toContain('failed 20m ago');
  expect(entries().nth(0).element().textContent).toContain('sam-example');
  expect(entries().nth(1).element().textContent).toContain('Live now');
  expect(entries().nth(1).element().textContent).toContain('deployed 2d ago');
  expect(
    dialog()
      .element()
      .textContent?.match(/Live now/g),
  ).toHaveLength(1);
  await expect
    .element(
      entries()
        .nth(0)
        .getByRole('link', { name: /^Commit 7d02fa3/ }),
    )
    .toHaveAttribute(
      'href',
      'https://example.com/example-org/shop-api/commit/7d02fa3000000000000000000000000000000000',
    );
  await expect
    .element(
      entries()
        .nth(0)
        .getByRole('link', { name: /^Open run/ }),
    )
    .toHaveAttribute('href', 'https://example.com/run/7');
  await expect
    .element(
      entries()
        .nth(2)
        .getByRole('link', { name: /^Open on github/i }),
    )
    .toHaveAttribute('href', 'https://example.com/history');
  await expect
    .element(dialog().getByRole('link', { name: /All deployments on github/i }))
    .toHaveAttribute('href', 'https://example.com/history');
});

test('says when there are none', async () => {
  stubRead(reply({ ...history, more: false, items: [] }));
  await open();
  await expect
    .element(page.getByText('No deployments of production yet.'))
    .toBeVisible();
});

test('offers a retry when the read fails', async () => {
  stubRead(reply({ error: 'Not on your board.' }, 404), reply(history));
  await open();
  await expect.element(dialog().getByRole('alert')).toBeVisible();
  expect(dialog().getByRole('alert').element().textContent).toContain(
    'Not on your board.',
  );
  await dialog().getByRole('button', { name: 'Retry' }).click();
  await expect.element(entries()).toHaveLength(3);
});

test('closes by its button and by Escape, giving focus back', async () => {
  stubRead(reply(history), reply(history));
  const { screen, opener } = await open();
  await dialog().getByRole('button', { name: 'Close' }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(document.activeElement).toBe(opener);
  screen.component.open({
    forge: 'github',
    fullName: 'example-org/shop-api',
    environment: 'production',
    repoUrl: 'https://example.com/example-org/shop-api',
    opener,
  });
  await expect.element(entries()).toHaveLength(3);
  await userEvent.keyboard('{Escape}');
  await expect.element(dialog()).not.toBeInTheDocument();
  expect(document.activeElement).toBe(opener);
});

test.each([
  [390, 844, 'light'],
  [390, 844, 'dark'],
  [768, 1024, 'light'],
  [768, 1024, 'dark'],
  [1280, 900, 'light'],
  [1280, 900, 'dark'],
])('fits and passes axe at %i by %i, %s', async (width, height, theme) => {
  await page.viewport(width, height);
  document.documentElement.dataset.theme = theme;
  onTestEnd.push(() => delete document.documentElement.dataset.theme);
  stubRead(reply(history));
  await open();
  await expect.element(entries()).toHaveLength(3);
  const box = dialog().element();
  expect(box.getBoundingClientRect().width).toBeLessThanOrEqual(width);
  for (const el of box.querySelectorAll('*')) {
    if (el.scrollWidth > el.clientWidth + 1) {
      expect(getComputedStyle(el).overflowX).not.toMatch(/auto|scroll/);
    }
  }
  expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
  const axe = dialogAxe(() => box as HTMLDialogElement);
  expect(await axe.clean()).toEqual([]);
  expect(await axe.contrastClean()).toEqual([]);
});

test('keeps focus in the dialog through a retry', async () => {
  let land: (r: Response) => void = () => {};
  stubRead(
    reply({ error: 'Not on your board.' }, 404),
    new Promise<Response>((r) => (land = r)),
  );
  await open();
  const retry = dialog().getByRole('button', { name: 'Retry' });
  await expect.element(retry).toBeVisible();
  (retry.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');
  const status = dialog().getByRole('status');
  await expect.element(status).toHaveTextContent('Loading deployments');
  expect(document.activeElement).toBe(status.element());
  land(reply(history));
  await expect.element(entries()).toHaveLength(3);
  expect(dialog().element().contains(document.activeElement)).toBe(true);
});

test('announces loading through a status that was there before it', async () => {
  let land: (r: Response) => void = () => {};
  stubRead(new Promise<Response>((r) => (land = r)));
  const { screen } = await open();
  const status = dialog().getByRole('status');
  await expect.element(status).toHaveTextContent('Loading deployments');
  const region = status.element();
  expect(region.closest('[aria-busy="true"]')).toBeNull();
  land(reply(history));
  await expect.element(entries()).toHaveLength(3);
  expect(region.isConnected).toBe(true);
  expect(region.textContent?.trim()).toBe('');
  await screen.unmount();
});

test('goes to sign in when the session has ended', async () => {
  stubRead(reply({ error: 'Sign in.' }, 401));
  await open();
  await vi.waitFor(() => expect(signIn.goToSignIn).toHaveBeenCalledTimes(1));
  await expect.element(dialog().getByRole('alert')).not.toBeInTheDocument();
});
