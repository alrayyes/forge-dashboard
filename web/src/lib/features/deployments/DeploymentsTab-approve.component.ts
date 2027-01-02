import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { CONFIRM_GUARD_MS } from '#lib/data/confirm-guard.js';
import CommitHash from '#lib/ui/CommitHash.svelte';
import DeploymentsTab from './DeploymentsTab.svelte';
import {
  DEFAULT_DEPLOYMENT_FILTER,
  type DeploymentBranch,
  type DeploymentFilter,
} from './deployments.js';
import '../../../style.css';

// Approving a waiting deployment from its row (#9066): the button, the
// question, the row afterwards and what stands in the button's place.

// The approvals outlive the component, so every test waits on its own run.
let runId = 100;
let posted: unknown[] = [];
let answer = () => new Response(null, { status: 204 });

beforeEach(async () => {
  await page.viewport(1280, 800);
  vi.useFakeTimers({ toFake: ['Date'] });
  runId += 1;
  posted = [];
  answer = () => new Response(null, { status: 204 });
  vi.spyOn(window, 'fetch').mockImplementation(async (_, init) => {
    posted.push(JSON.parse(String(init?.body)));
    return answer();
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const SHA = 'd98f3c2000000000000000000000000000000000';

const branches = (
  attempt: Record<string, unknown> = {},
  names = ['staging', 'production'],
): DeploymentBranch[] => [
  {
    forge: 'github',
    fullName: 'example-org/shop-api',
    url: 'https://example.com/example-org/shop-api',
    staleSince: null,
    environments: {
      total: names.length,
      historyComplete: true,
      items: names.map((name) => ({
        name,
        attempt: {
          state: 'approval' as const,
          sha: 'd98f3c2',
          fullSha: SHA,
          runId,
          runUrl: 'https://example.com/run/7',
          canApprove: true,
          environments: names,
          ...attempt,
        },
      })),
    },
  },
];

const props = (
  given: DeploymentBranch[],
  saved: DeploymentFilter = DEFAULT_DEPLOYMENT_FILTER,
) => ({
  branches: given,
  failed: false,
  onretry: () => {},
  saved,
  onfilter: () => {},
  forges: [{ forge: 'github' }],
  forgeKinds: [{ forge: 'github', deployments: true }],
  commitHash: CommitHash,
});
const show = (given: DeploymentBranch[] = branches()) =>
  render(DeploymentsTab, props(given));

const approveButtons = () => page.getByRole('button', { name: /^Approve / });
const approveStaging = () =>
  page.getByRole('button', { name: 'Approve staging in example-org/shop-api' });
const yes = async () => {
  vi.setSystemTime(Date.now() + CONFIRM_GUARD_MS);
  await page.getByRole('button', { name: 'Yes, approve run' }).click();
};
const text = () => document.body.textContent?.replace(/\s+/g, ' ') ?? '';

test('offers Approve on each row of a run you may approve', async () => {
  show();
  await expect.element(approveButtons()).toHaveLength(2);
  await expect.element(approveStaging()).toHaveClass('row-action-approve');
  await expect
    .element(page.getByRole('link', { name: /^Open run/ }))
    .not.toBeInTheDocument();
});

test('asks first, naming every environment it deploys to', async () => {
  show();
  await approveStaging().click();
  await expect
    .poll(text)
    .toContain(
      'Approve staging and production? It deploys to every environment that’s waiting for you.',
    );
  await expect
    .element(page.getByRole('button', { name: 'Yes, approve run' }))
    .toHaveFocus();
  expect(posted).toEqual([]);
});

test('Not now sends nothing and goes back to the button', async () => {
  show();
  await approveStaging().click();
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect.element(approveStaging()).toHaveFocus();
  expect(posted).toEqual([]);
});

test('approves the run and changes its rows before the next read', async () => {
  show();
  await approveStaging().click();
  await yes();
  await expect
    .poll(text)
    .toContain(
      'staging and production were approved on example-org/shop-api. Waiting for github to start them.',
    );
  expect(posted).toEqual([
    {
      forge: 'github',
      fullName: 'example-org/shop-api',
      runId,
      expectedHeadSha: SHA,
    },
  ]);
  await expect.element(approveButtons()).toHaveLength(0);
  await expect
    .element(page.getByRole('link', { name: /^Open run/ }))
    .toHaveLength(2);
  expect(
    [...document.querySelectorAll('.dep-approved')].map((e) =>
      e.textContent?.trim(),
    ),
  ).toEqual([
    'Approved. Waiting for github to start it.',
    'Approved. Waiting for github to start it.',
  ]);
  await expect
    .element(page.getByText('Approved', { exact: true }))
    .toHaveLength(2);
  expect(document.activeElement?.className).toContain('dep-approved');
});

test('stays approved when the tab is drawn again', async () => {
  const given = branches();
  const first = await show(given);
  await approveStaging().click();
  await yes();
  await expect.element(approveButtons()).toHaveLength(0);
  first.unmount();
  show(given);
  await expect
    .element(page.getByText('Approved', { exact: true }).first())
    .toBeVisible();
  await expect.element(approveButtons()).toHaveLength(0);
});

// What the server pushes the moment it accepts, before the 204 (#9117).
const accepted = () =>
  branches({
    state: 'waiting',
    canApprove: undefined,
    environments: undefined,
  });
const waitingForApproval = {
  ...DEFAULT_DEPLOYMENT_FILTER,
  status: 'approval' as const,
};
const approvedPills = () => page.getByText('Approved', { exact: true });

test.each(['before', 'after'])(
  'keeps the rows and the focus when the server lists them waiting %s it answers',
  async (when) => {
    let respond = () => {};
    answer = () =>
      new Promise<Response>((resolve) => {
        respond = () => resolve(new Response(null, { status: 204 }));
      }) as unknown as Response;
    const given = branches();
    const screen = await render(
      DeploymentsTab,
      props(given, waitingForApproval),
    );
    await approveStaging().click();
    await yes();
    await expect.poll(() => posted).toHaveLength(1);
    const push = () => screen.rerender(props(accepted(), waitingForApproval));
    if (when === 'before') await push();
    respond();
    await expect.element(approvedPills()).toHaveLength(2);
    if (when === 'after') await push();
    await expect.element(approvedPills()).toHaveLength(2);
    expect(document.querySelectorAll('.dep-approved')).toHaveLength(2);
    const focused = document.activeElement;
    expect(focused?.className).toContain('dep-approved');
    expect(focused?.closest('li')?.textContent).toContain('staging');
  },
);

test('forgets the approval once the run is under way', async () => {
  const screen = await show(branches({}, ['staging']));
  await approveStaging().click();
  await yes();
  await expect.element(approvedPills()).toHaveLength(1);
  await screen.rerender(
    props(branches({ state: 'running', canApprove: undefined }, ['staging'])),
  );
  await expect.element(approvedPills()).not.toBeInTheDocument();
});

test('keeps a refusal on a row that can no longer be approved', async () => {
  answer = () =>
    Response.json(
      { error: 'the run has moved on', code: 'head_moved' },
      { status: 409 },
    );
  const screen = await show(branches({}, ['staging']));
  await approveStaging().click();
  await yes();
  await expect.element(page.getByRole('alert')).toBeVisible();
  await screen.rerender(
    props(
      branches({ canApprove: undefined, cannotApprove: 'not_reviewer' }, [
        'staging',
      ]),
    ),
  );
  await expect
    .element(page.getByText('You’re not one of its reviewers.'))
    .toBeVisible();
  await expect.element(page.getByRole('alert')).toBeVisible();
});

const refuse = () =>
  Response.json(
    { error: 'the run has moved on', code: 'head_moved' },
    { status: 409 },
  );
const movedOn = () => ({
  running: { state: 'running', canApprove: undefined },
  deployed: { state: 'deployed', canApprove: undefined },
  failed: { state: 'failed', canApprove: undefined },
  'at another run': { runId: runId + 1000 },
  'at another commit': { fullSha: 'abc1234000' },
  'waiting since later': { at: '2026-01-02T00:00:00Z' },
});

test.each(Object.keys(movedOn()) as (keyof ReturnType<typeof movedOn>)[])(
  'drops a refusal once the row is %s',
  async (to) => {
    answer = refuse;
    const screen = await show(branches({}, ['staging']));
    await approveStaging().click();
    await yes();
    await expect.element(page.getByRole('alert')).toBeVisible();
    await screen.rerender(props(branches(movedOn()[to], ['staging'])));
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
  },
);

// A cancelled run leaves no attempt, only what was live before.
const cancelled = () =>
  branches({}, ['staging']).map((branch) => ({
    ...branch,
    environments: {
      total: 1,
      historyComplete: true,
      items: [{ name: 'staging', live: { sha: 'aaa1111', fullSha: SHA } }],
    },
  }));

test.each([
  ['failed', () => branches({ state: 'failed' }, ['staging'])],
  ['cancelled', cancelled],
  [
    'waiting since later',
    () =>
      branches({ state: 'waiting', at: '2026-01-02T00:00:00Z' }, ['staging']),
  ],
])('drops the Approved mark once the run is %s', async (_, next) => {
  const screen = await show(branches({}, ['staging']));
  await approveStaging().click();
  await yes();
  await expect.element(approvedPills()).toHaveLength(1);
  await screen.rerender(props(next()));
  await expect.element(approvedPills()).not.toBeInTheDocument();
  expect(document.querySelector('.dep-approved')).toBeNull();
});

test('keeps the button and says why when the forge refuses', async () => {
  answer = () =>
    Response.json(
      { error: 'the run has moved on', code: 'head_moved' },
      { status: 409 },
    );
  show(branches({}, ['staging']));
  await approveStaging().click();
  await yes();
  await expect.element(page.getByRole('alert')).toBeVisible();
  expect(text()).toContain('Couldn’t approve staging on example-org/shop-api:');
  await expect.element(approveStaging()).toHaveFocus();
});

test('a run that moves while asked about is not approved', async () => {
  const screen = await show(branches({}, ['staging']));
  await approveStaging().click();
  await screen.rerender(
    props(branches({ fullSha: 'abc1234000' }, ['staging'])),
  );
  await expect
    .poll(text)
    .toContain(
      'staging changed while you were asked, so nothing was approved.',
    );
  await expect
    .element(page.getByRole('button', { name: 'Yes, approve run' }))
    .not.toBeInTheDocument();
});

test.each([
  ['not_reviewer', 'You’re not one of its reviewers.', null],
  [
    'no_linked_account',
    'Your github account isn’t linked.',
    ['Link it on Account', '/account.html#linked-accounts'],
  ],
  [
    'missing_permission',
    'The github App may not write deployments.',
    ['Allow it in Settings', '/settings.html#connections'],
  ],
] as const)('says %s and keeps Open run', async (reason, words, link) => {
  show(branches({ canApprove: undefined, cannotApprove: reason }, ['staging']));
  await expect.element(page.getByText(words, { exact: false })).toBeVisible();
  await expect.element(approveButtons()).toHaveLength(0);
  await expect
    .element(page.getByRole('link', { name: /^Open run/ }))
    .toBeVisible();
  if (link) {
    await expect
      .element(page.getByRole('link', { name: link[0] }))
      .toHaveAttribute('href', link[1]);
  }
});

test.each(['light', 'dark'])(
  'has no accessibility violations while asking, %s',
  async (theme) => {
    document.documentElement.dataset.theme = theme;
    const screen = await show([
      ...branches(),
      ...branches({ canApprove: undefined, cannotApprove: 'not_reviewer' }).map(
        (b) => ({ ...b, fullName: 'example-org/shop-web' }),
      ),
    ]);
    await approveStaging().click();
    const found = await axe.run(screen.container, {
      rules: { region: { enabled: false } },
    });
    delete document.documentElement.dataset.theme;
    expect(found.violations).toEqual([]);
  },
);

test('Approve and its question stay above the row’s own press', async () => {
  await show();
  const pressed = (el: Element) => {
    el.scrollIntoView({ block: 'center' });
    const box = el.getBoundingClientRect();
    return document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
  };
  const own = (selector: string) => {
    const el = document.querySelector(selector)!;
    expect(el.contains(pressed(el)), selector).toBe(true);
  };
  await expect.element(approveStaging()).toBeVisible();
  own('.dep-approve');

  await approveStaging().click();
  await expect
    .element(page.getByRole('button', { name: 'Not now' }))
    .toBeVisible();
  own('.needs-you-ask p');
  own('.needs-you-ask-actions button');
});
