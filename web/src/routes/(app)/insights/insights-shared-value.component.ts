import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import Insights from './+page.svelte';

// Insights' Forge group shows the one forge every charted item is on (#8585).

const realFetch = window.fetch;

const pull = (forge: string, repo: string, number: number) => ({
  forge,
  repo,
  number,
  title: `Pull ${number}`,
  url: `https://example.test/${number}`,
  author: 'somebody',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ci: 'success',
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  history.replaceState(history.state, '', location.pathname + location.search);
});

const radio = (name: RegExp) =>
  page.getByRole('radiogroup', { name: 'Forge' }).getByRole('radio', { name });

test('shows the forge the title search leaves in place of All', async () => {
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 404 }),
    )) as unknown as typeof fetch;
  teachShippedForges();
  history.replaceState(history.state, '', '#pull-requests');
  await page.viewport(1280, 844);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [
      pull('github', 'owner/app', 1),
      pull('forgejo', 'owner/infra', 2),
    ],
    issues: [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  await render(Insights);
  await expect.element(radio(/^All/)).toBeChecked();

  const title = page.getByRole('combobox', { name: 'Filter by title' });
  await userEvent.fill(title, 'Pull 2');
  await expect.element(radio(/^Forgejo/)).toBeChecked();
  await expect.element(radio(/^All/)).not.toBeInTheDocument();

  // Pressing what is only shown picks nothing.
  await userEvent.click(radio(/^Forgejo/));
  await userEvent.fill(title, '');
  await expect.element(radio(/^All/)).toBeChecked();
});
