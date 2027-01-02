import { beforeOpening, board, forgeHealth } from './moved-spec-server';
import {
  AxeBuilder,
  expect,
  type Locator,
  openActionsDialog,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/print-reason-once.spec.ts (#5931): the real Pull
// requests page is mounted over a stand-in server.

test.beforeEach(({ page }) => beforeOpening(page));

// A conflict, a conflict check and a conflict the forge has not confirmed each
// print their reason once, as real text: no repeat in the pill, the status
// block, the footer and the Out of date chip, and no hover-only "i".
// https://github.com/alrayyes/forge-dashboard/issues/4531

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

function pr(number: number, title: string, over: Record<string, unknown> = {}) {
  return {
    forge: 'forgejo',
    repo: 'example/app',
    number,
    title,
    url: `https://example.com/pull/${number}`,
    author: 'someone',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'conflicting',
    behind: true,
    kind: 'regular',
    ...over,
  };
}

const CONFLICT_NEXT = 'Resolve it on the forge to unlock Merge';
const confirmed = pr(1, 'Confirmed conflict', {
  conflictConfirmed: true,
  conflictFiles: ['a.txt'],
  status: { code: 'conflict', message: 'Merge conflict', next: CONFLICT_NEXT },
  allowedActions: [
    {
      action: 'merge',
      blocked: {
        code: 'conflict',
        message: 'Merge conflict',
        next: CONFLICT_NEXT,
      },
    },
    {
      action: 'update_branch',
      blocked: {
        code: 'conflict',
        message: 'Conflicts need fixing by hand — resolve them on the forge.',
      },
    },
    { action: 'close' },
  ],
});

const UNCONFIRMED_NEXT =
  'The forge hasn’t confirmed it. Update the branch to find out';
const unconfirmed = pr(2, 'Unconfirmed conflict', {
  conflictConfirmed: false,
  status: {
    code: 'conflict',
    message: 'Conflict not confirmed',
    next: UNCONFIRMED_NEXT,
  },
  allowedActions: [
    {
      action: 'merge',
      blocked: {
        code: 'conflict',
        message: 'Conflict not confirmed',
        next: UNCONFIRMED_NEXT,
      },
    },
    {
      action: 'update_branch',
      blocked: { code: 'conflict', message: 'Conflicts need fixing by hand' },
    },
    { action: 'close' },
  ],
});

const checking = pr(3, 'Checking conflicts', {
  mergeStatus: 'checking',
  behind: false,
  status: {
    code: 'checks_pending',
    message: 'Checking for conflicts',
  },
  allowedActions: [
    {
      action: 'merge',
      blocked: {
        code: 'checks_pending',
        message: 'Checking for conflicts',
      },
    },
    { action: 'close' },
  ],
});

async function open(page: Page, prs: object[]) {
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        board({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('forgejo')],
          pullRequests: prs,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(prs.length);
}

const row = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', { hasText: title });

// tests/actions-dialog-helper.ts, which imports Playwright.
const actionsFooter = (dialog: Locator) => dialog.locator('.details-footer');

const axe = (page: Page) =>
  new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();

// Nothing to reveal: no tooltip bubble, no info button.
async function expectNoHoverOnly(scope: Locator) {
  await expect(scope.getByRole('tooltip')).toHaveCount(0);
  await expect(scope.locator('.info')).toHaveCount(0);
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test.describe(`${scheme}, ${width}px`, () => {
      test.beforeEach(async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 900 });
      });

      test('a confirmed conflict is printed once in the pop-up, with no Out of date chip', async ({
        page,
      }) => {
        await open(page, [confirmed]);
        const dialog = await openActionsDialog(row(page, 'Confirmed'));

        // The header's chip names the state; the reason stays in the note.
        await expect(dialog.locator('.merge-pill')).toHaveText('Conflict');
        // The red note is the one place the conflict is printed, and the
        // footer holds no Merge to lock.
        await expect(dialog.locator('.details-conflict')).toBeVisible();
        await expect(dialog.getByText('Out of date')).toHaveCount(0);
        await expect(dialog.getByText('Conflict with')).toHaveCount(1);
        await expect(dialog.getByText('tap Open on')).toHaveCount(1);
        await expect(
          dialog.getByText('Conflicts need fixing by hand'),
        ).toHaveCount(0);
        await expectNoHoverOnly(dialog);
        await expect(
          dialog.getByRole('button', { name: 'Merge', exact: true }),
        ).toHaveCount(0);
        // No update widget on a conflict (#7280).
        await expect(
          dialog.getByRole('button', { name: 'Update branch' }),
        ).toHaveCount(0);
        expect((await axe(page)).violations).toEqual([]);
      });

      test('Forgejo checking for conflicts is one line, with no pill saying it again', async ({
        page,
      }) => {
        await open(page, [checking]);
        const r = row(page, 'Checking conflicts');
        await expect(r.getByText('Checking for conflicts')).toBeVisible();
        await expect(r.locator('.merge-pill')).toHaveCount(0);
        await expect(r.getByText('Checking for conflicts')).toHaveCount(1);
        await expect(
          r.getByRole('button', { name: 'Merge', exact: true }),
        ).toHaveCount(0);

        const dialog = await openActionsDialog(r);
        await expect(dialog.getByText('Checking for conflicts')).toHaveCount(1);
        await expect(dialog.locator('.merge-pill')).toHaveCount(0);
        expect((await axe(page)).violations).toEqual([]);
      });

      test('an unconfirmed conflict prints its reason beside the locked buttons, with no "i"', async ({
        page,
      }) => {
        await open(page, [unconfirmed]);
        const r = row(page, 'Unconfirmed conflict');
        await expect(r.locator('.merge-pill.unconfirmed')).toHaveText(
          'Conflict not confirmed',
        );
        // Real text from the first paint: no tap to open it.
        await expect(r.locator('.merge-where')).toBeVisible();
        await expect(r.locator('.merge-where')).toContainText(
          'No merge or update has been refused with a conflict yet',
        );
        await expect(
          r.getByRole('button', { name: 'Conflict not confirmed' }),
        ).toHaveCount(0);
        await expectNoHoverOnly(r);
        for (const name of ['Merge', 'Update branch']) {
          const button = r.getByRole('button', { name, exact: true });
          if ((await button.count()) === 0) continue;
          await expect(button).toHaveAccessibleDescription(
            /No merge or update has been refused/,
          );
        }
        expect((await axe(page)).violations).toEqual([]);

        const dialog = await openActionsDialog(r);
        await expect(dialog.locator('.merge-where')).toBeVisible();
        await expectNoHoverOnly(dialog);
        await expect(
          actionsFooter(dialog).getByRole('button', {
            name: 'Merge',
            exact: true,
          }),
        ).toHaveAccessibleDescription(/No merge or update has been refused/);
        // The pop-up's Update is described by the same printed words.
        await expect(
          dialog.getByRole('button', { name: 'Update branch', exact: true }),
        ).toHaveAccessibleDescription(/No merge or update has been refused/);
        await expect(
          actionsFooter(dialog).getByRole('button', { name: 'Update branch' }),
        ).toHaveCount(1);
        expect((await axe(page)).violations).toEqual([]);
      });
    });
  }
}
