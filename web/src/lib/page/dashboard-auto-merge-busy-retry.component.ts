import { fullPullRequest } from '../../../../tests/full-rows-helper';
import { beforeOpening, board, forgeHealth } from './moved-spec-server';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/auto-merge-busy-retry.spec.ts (#5931): the real Pull
// requests page is mounted over a stand-in server.
//
// #6574: arming or cancelling auto-merge while the server is merging that pull
// request answers 409 not_mergeable. The row says why and stays usable, so a
// second press after the merge finished sends the request.

test.beforeEach(({ page }) => beforeOpening(page));

const now = new Date().toISOString();
const BUSY =
  'This pull request is being merged right now. Try again once that finishes.';

const IDLE = {
  autoMergeEnabled: false,
  ci: 'pending',
  mergeStatus: 'blocked',
  allowedActions: [
    {
      action: 'merge',
      blocked: { code: 'checks_pending', message: 'Waiting for CI to finish' },
    },
    { action: 'close' },
    { action: 'auto_merge' },
  ],
};

const ARMED = {
  autoMergeEnabled: true,
  mergeStatus: 'blocked',
  autoMerge: { state: 'waiting', code: '', message: 'Waiting.' },
  allowedActions: [
    {
      action: 'merge',
      blocked: { code: 'checks_pending', message: 'Waiting for CI to finish' },
    },
    { action: 'close' },
    { action: 'cancel_auto_merge' },
  ],
};

async function serve(
  page: Page,
  state: Record<string, unknown>,
  path: 'auto-merge' | 'auto-merge/cancel',
) {
  const pr = fullPullRequest({
    forge: 'forgejo',
    repo: 'alrayyes/dotfiles',
    number: 42,
    title: 'Add structured logging',
    url: 'https://example.com/42',
    author: 'ryankes',
    draft: false,
    ci: 'pending',
    labels: [],
    createdAt: now,
    updatedAt: now,
    behind: false,
    kind: 'regular',
    ...state,
  } as { ci: string });
  const answers: number[] = [];
  for (const glob of ['**/api/v1/dashboard*', '**/api/v1/dashboard/refresh*'])
    await page.route(glob, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          board({
            generatedAt: now,
            forges: [forgeHealth('forgejo')],
            pullRequests: [pr],
            issues: [],
          }),
        ),
      }),
    );
  // 409 once, then accepted.
  await page.route(`**/api/v1/pull-requests/${path}`, (route: Route) => {
    if (answers.length === 0) {
      answers.push(409);
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: BUSY,
          message: BUSY,
          code: 'not_mergeable',
        }),
      });
    }
    answers.push(204);
    return route.fulfill({ status: 204 });
  });
  return answers;
}

const cases = [
  { name: 'enable', state: IDLE, path: 'auto-merge' as const },
  { name: 'cancel', state: ARMED, path: 'auto-merge/cancel' as const },
];

for (const c of cases) {
  test(`a busy 409 on ${c.name} says why and the switch works again`, async ({
    page,
  }) => {
    const answers = await serve(page, c.state, c.path);
    await page.goto('/pull-requests.html');
    const toggle = page
      .locator('#pr-rows .row')
      .first()
      .getByRole('switch', { name: 'Auto-merge' });
    await toggle.click();
    await expect.poll(() => answers).toEqual([409]);
    await expect(page.locator('#feedback-toasts')).toContainText(BUSY);
    await expect(toggle).not.toHaveAttribute('aria-disabled', 'true');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

    await toggle.click();
    await expect.poll(() => answers).toEqual([409, 204]);
  });
}
