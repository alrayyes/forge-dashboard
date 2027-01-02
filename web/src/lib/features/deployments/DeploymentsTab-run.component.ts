import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import CommitHash from '#lib/ui/CommitHash.svelte';
import DeploymentsTab from './DeploymentsTab.svelte';
import {
  DEFAULT_DEPLOYMENT_FILTER,
  type DeploymentBranch,
} from './deployments.js';
import '../../../style.css';

// Opening a deployment's run from its status pill (#9065).

beforeEach(() => page.viewport(1280, 800));
afterEach(() => vi.restoreAllMocks());

const SHA = 'd98f3c2000000000000000000000000000000000';
const live = (run: object) => ({
  sha: 'd98f3c2',
  fullSha: SHA,
  ...run,
});

const branches: DeploymentBranch[] = [
  {
    forge: 'github',
    fullName: 'example-org/shop-api',
    url: 'https://example.com/example-org/shop-api',
    staleSince: null,
    environments: {
      total: 2,
      historyComplete: true,
      items: [
        {
          name: 'production',
          live: live({ runId: 41, runUrl: 'https://example.com/run/41' }),
        },
        { name: 'staging', live: live({}) },
      ],
    },
  },
];

const show = (onchecks = vi.fn()) => {
  const screen = render(DeploymentsTab, {
    branches,
    failed: false,
    onretry: () => {},
    saved: DEFAULT_DEPLOYMENT_FILTER,
    onfilter: () => {},
    forges: [{ forge: 'github' }],
    forgeKinds: [{ forge: 'github', deployments: true }],
    commitHash: CommitHash,
    onchecks,
  });
  return { screen, onchecks };
};

const row = (environment: string) =>
  page.getByRole('listitem').filter({ hasText: environment });
const pill = (environment: string) =>
  row(environment).getByRole('button', { name: /^Deployed/ });

test('the pill of a row with a run opens that run', async () => {
  const { onchecks } = show();
  await pill('production').click();
  expect(onchecks).toHaveBeenCalledOnce();
  const [target] = onchecks.mock.calls[0]!;
  expect(target).toMatchObject({
    repo: { forge: 'github', fullName: 'example-org/shop-api' },
    runUrl: 'https://example.com/run/41',
    opener: pill('production').element(),
  });
});

test('the pill opens from the keyboard', async () => {
  const { onchecks } = show();
  (pill('production').element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');
  expect(onchecks).toHaveBeenCalledOnce();
});

test('a row with no run has no button and offers the forge', async () => {
  show();
  await expect.element(row('staging')).toBeVisible();
  await expect.element(pill('staging')).not.toBeInTheDocument();
  await expect
    .element(row('staging').getByRole('link', { name: /^Open on github/i }))
    .toBeVisible();
});

test.each(['light', 'dark'])(
  'has no accessibility violations with a pill that opens, %s',
  async (theme) => {
    document.documentElement.dataset.theme = theme;
    const { screen } = show();
    await expect.element(pill('production')).toBeVisible();
    const found = await axe.run((await screen).container, {
      rules: { region: { enabled: false } },
    });
    delete document.documentElement.dataset.theme;
    expect(found.violations).toEqual([]);
  },
);
