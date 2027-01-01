import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { UnacceptedAccount } from '#lib/data/unaccepted-permissions.js';
import { dialogAxe } from '../../dialogs/dialog-axe';
import AdvisoriesDialog from './AdvisoriesDialog.svelte';

// The dialog says why it may list only some kinds of alert (#8044).

const realFetch = window.fetch;

const lacking: UnacceptedAccount = {
  forge: 'github',
  account: 'demo-lab',
  url: 'https://example.com/apps/board/installations/new',
  permissions: [
    { name: 'secret_scanning_alerts', required: 'read' },
    { name: 'security_events', required: 'read' },
    { name: 'repository_advisories', required: 'read' },
  ],
};

const axeFor = dialogAxe(
  () => page.getByTestId('advisories-dialog').element() as HTMLDialogElement,
);

async function open(unaccepted: UnacceptedAccount[], fullName: string) {
  const screen = await render(AdvisoriesDialog, { unaccepted });
  screen.component.open({
    forge: 'github',
    fullName,
    branch: 'main',
    advisories: {
      state: 'known',
      count: 0,
      highest: 'low',
      url: 'u',
    } as never,
  });
  await expect.element(page.getByTestId('advisories-empty')).toBeVisible();
}

const note = () => page.getByTestId('advisories-unaccepted');
const text = (at: ReturnType<typeof page.getByTestId>) =>
  at.query()?.textContent?.replace(/\s+/g, ' ') ?? '';

beforeEach(() => {
  window.fetch = (() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          state: 'known',
          url: 'https://example.com/a',
          readAt: new Date().toISOString(),
          advisories: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )) as unknown as typeof fetch;
  document.documentElement.setAttribute('data-theme', 'light');
});

afterEach(() => {
  axeFor.reset();
  window.fetch = realFetch;
  document.querySelector('dialog')?.close();
  document.documentElement.removeAttribute('data-theme');
});

test('names what the account of the repository has not accepted', async () => {
  await open([lacking], 'demo-lab/app');

  await expect
    .poll(() => text(note()))
    .toMatch(
      /Only dependency advisories are listed\. demo-lab hasn't accepted the permissions for leaked secrets, code scanning and reports\./,
    );
  const link = note().getByRole('link', { name: /How to accept them/ });
  await expect.element(link).toHaveAttribute('href', lacking.url);
  await expect.element(link).toHaveAttribute('target', '_blank');
  expect(await axeFor.clean()).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

test('says nothing about a repository of another account', async () => {
  await open([lacking], 'acme/app');

  await expect.element(note()).not.toBeInTheDocument();
});
