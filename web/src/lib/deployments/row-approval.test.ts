import { describe, expect, test } from 'bun:test';
import type { DeploymentRow } from './deployments.js';
import { heldRunOf, refusalOf, rowsDeployedBy } from './row-approval.js';

const row = (
  environment: string,
  over: Record<string, unknown> = {},
  deployment: Record<string, unknown> = {},
): DeploymentRow => ({
  key: `github:example-org/shop-api:${environment}`,
  forge: 'github',
  fullName: 'example-org/shop-api',
  repoUrl: 'https://example.com/example-org/shop-api',
  environment,
  state: 'approval',
  deployment: {
    sha: 'd98f3c2',
    fullSha: 'd98f3c2000',
    runId: 7,
    runUrl: 'https://example.com/run/7',
    canApprove: true,
    environments: ['production', 'staging'],
    ...deployment,
  },
  version: { text: 'd98f3c2', tag: false },
  historyComplete: true,
  staleSince: null,
  ...over,
});

describe('heldRunOf', () => {
  test('asks about the run by every environment it deploys to', () => {
    expect(heldRunOf(row('staging'))).toEqual({
      runId: 7,
      label: 'production and staging',
      headSha: 'd98f3c2000',
      headOwner: undefined,
      deploymentUrl: 'https://example.com/run/7',
      jobs: [],
    });
  });

  test('names the row’s own environment when the server lists none', () => {
    const one = row('staging', {}, { environments: undefined });
    expect(heldRunOf(one)?.label).toBe('staging');
  });

  test('keeps a deployment’s question when the run has no page', () => {
    const bare = row('staging', {}, { runUrl: undefined });
    expect(heldRunOf(bare)?.deploymentUrl).toBe(
      'https://example.com/example-org/shop-api',
    );
  });

  test.each([
    ['the server says no', row('staging', {}, { canApprove: undefined })],
    ['there is no run', row('staging', {}, { runId: undefined })],
    ['it waits for something else', row('staging', { state: 'waiting' })],
  ])('asks nothing when %s', (_, given) => {
    expect(heldRunOf(given)).toBeNull();
  });
});

describe('refusalOf', () => {
  const refused = (cannotApprove: string) =>
    refusalOf(row('staging', {}, { canApprove: undefined, cannotApprove }));

  test('says who may not, and what to do about the rest', () => {
    expect(refused('not_reviewer')).toEqual({
      text: 'You’re not one of its reviewers.',
    });
    expect(refused('no_linked_account')).toEqual({
      text: 'Your github account isn’t linked.',
      href: '/account.html#linked-accounts',
      link: 'Link it on Account',
    });
    expect(refused('missing_permission')).toEqual({
      text: 'The github App may not write deployments.',
      href: '/settings.html#connections',
      link: 'Allow it in Settings',
    });
  });

  test('says nothing where you can approve, or nothing was sent', () => {
    expect(refusalOf(row('staging'))).toBeNull();
    expect(refusalOf(row('staging', {}, { canApprove: undefined }))).toBeNull();
  });
});

test('one approval deploys to the run’s other waiting rows', () => {
  const asked = row('staging');
  const rows = [
    asked,
    row('production'),
    row('canary'),
    row('production', { key: 'other', fullName: 'example-org/other' }),
    row('production', { key: 'older' }, { runId: 6 }),
  ];
  expect(rowsDeployedBy(rows, asked).map((r) => r.key)).toEqual([
    'github:example-org/shop-api:staging',
    'github:example-org/shop-api:production',
  ]);
});
