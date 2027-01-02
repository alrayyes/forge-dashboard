import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '../../data/forges';
import { teachShippedForges } from '../../data/forges-fixture.js';
import RepositoriesSection from './RepositoriesSection.svelte';

// A group with nothing picked shows the value all the listed repos share
// (#8585). Which value that is: repositories.test.ts.

const repo = (forge: string, name: string, own = false) => ({
  forge,
  fullName: `owner/${name}`,
  url: `https://example.test/owner/${name}`,
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: own,
});

afterEach(() => {
  resetDashboardRead();
  resetForgeCapabilities();
  document.body.replaceChildren();
});

const radio = (group: string, name: RegExp) =>
  page
    .getByRole('radiogroup', { name: group, exact: true })
    .getByRole('radio', { name });

test('shows what every listed repo shares in place of All', async () => {
  teachShippedForges();
  await page.viewport(1280, 800);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [],
    issues: [],
    repos: [repo('github', 'api', true), repo('forgejo', 'infra')],
    firstRefreshDone: true,
  } as never);
  await render(RepositoriesSection);
  const search = page.getByRole('searchbox');
  await expect.element(radio('Forge', /^All/)).toBeChecked();

  await userEvent.fill(search, 'infra');
  await expect.element(radio('Forge', /^Forgejo/)).toBeChecked();
  await expect.element(radio('Forge', /^All/)).not.toBeInTheDocument();
  await expect.element(radio('Setting', /^Default/)).toBeChecked();

  // Pressing what is only shown picks nothing.
  await userEvent.click(radio('Forge', /^Forgejo/));
  await userEvent.click(radio('Setting', /^Default/));
  await userEvent.fill(search, '');
  await expect.element(radio('Forge', /^All/)).toBeChecked();
  await expect.element(radio('Setting', /^All/)).toBeChecked();
});
