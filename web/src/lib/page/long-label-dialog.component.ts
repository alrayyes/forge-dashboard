import {
  allowedActionsFixture,
  outputFor,
  type StandInPR,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from '../../../../tests/details-body-helper';
import { fullIssue, fullPullRequest } from '../../../../tests/full-rows-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../pull-dashboard-fixture';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/long-label-dialog.spec.ts (#5931): the real page is mounted over
// a stand-in server.

const table = generated as { forges: Record<string, object> };
const health = (forge: 'github' | 'forgejo') => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
});

// What the server adds to a row, as the e2e fixtures' stand-in did on the
// spec's mocked snapshot. What the row states wins.
const answered = <T extends object>(row: T) => {
  const answer = outputFor(allowedActionsFixture, row as unknown as StandInPR);
  return fullPullRequest({
    allowedActions: answer.allowedActions,
    status: answer.status,
    kind: answer.kind,
    ...(row as T & { ci: string }),
    outOfDate: answer.outOfDate,
  });
};

// The stream never connects, as the spec's aborted request never did.
class DeadSource extends EventTarget {
  readyState = 2;
  onerror: ((e: Event) => void) | null = null;
  constructor() {
    super();
    queueMicrotask(() => {
      const failed = new Event('error');
      this.onerror?.(failed);
      this.dispatchEvent(failed);
    });
  }
  close() {}
}

// As tests/server-fixture.ts does (a reader who left the filters open), and
// with the app layout's `.wrap` around the page, which sets its width.
async function visit(page: Page, path: string) {
  window.EventSource = DeadSource as unknown as typeof EventSource;
  localStorage.setItem('forge-board-filters-open', 'yes');
  document.documentElement.setAttribute('data-filters-open', '');
  await page.goto(path);
  document.querySelector('body > main')?.classList.add('wrap');
}

// https://github.com/alrayyes/forge-dashboard/issues/3403
//
// The details dialogs draw a label as an .attr-chip. It kept white-space:
// nowrap, so a 77-character label ran past the dialog's edge on a phone.

const LONG =
  'kind/a-very-long-label-name-that-keeps-going-and-going-for-a-full-77-chars';
const NOW = new Date().toISOString();

const PR = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 1,
  title: 'Pull request 1',
  url: 'https://example.com/1',
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [{ name: LONG, color: 'cccccc' }],
  createdAt: NOW,
  updatedAt: NOW,
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
};
const ISSUE = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 2,
  title: 'Issue 2',
  url: 'https://example.com/issues/2',
  author: 'ryankes',
  labels: [{ name: LONG, color: 'cccccc' }],
  createdAt: NOW,
  updatedAt: NOW,
};

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const details = pullRequestDetailsBody({
  description: {
    text: 'Body.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: noReactions,
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  releaseNotes: null,
});

async function mock(
  page: Page,
  labels: { name: string; color: string }[] = [{ name: LONG, color: 'cccccc' }],
) {
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          ...fullDashboard([]),
          generatedAt: NOW,
          forges: [health('github')],
          pullRequests: fullDashboard([answered({ ...PR, labels })])
            .pullRequests,
          issues: [fullIssue({ ...ISSUE, labels })],
        }),
      ),
    }),
  );
  for (const [endpoint, body] of [
    ['pull-requests', details],
    ['issues', issueDetailsBody(details)],
  ] as const)
    await page.route(`**/api/v1/${endpoint}/details*`, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
      }),
    );
}

test.describe('a long label name stays inside the details dialog (#3403)', () => {
  for (const [name, path, rows, dialogName] of [
    [
      'Pull request',
      '/pull-requests.html',
      '#pr-rows',
      /^Pull request details/,
    ],
    ['Issue', '/issues.html', '#issue-rows', /^Issue details/],
  ] as const) {
    for (const [width, scheme] of [
      [320, 'light'],
      [390, 'light'],
      [820, 'light'],
      [1280, 'light'],
      [320, 'dark'],
    ] as const) {
      test(`${name} dialog: chip fits at ${width}px, ${scheme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.emulateMedia({ colorScheme: scheme });
        await mock(page);
        await visit(page, path);
        await page
          .locator(`${rows} > .row`)
          .first()
          .getByRole('button', { name: /^#\d+ / })
          .click();
        const dialog = page.getByRole('dialog', { name: dialogName });
        await expect(dialog).toBeVisible();
        const chip = dialog.locator('.attr-chip.label');
        await expect(chip).toHaveCount(1);
        const d = await dialog.boundingBox();
        const c = await chip.boundingBox();
        expect(d && c).toBeTruthy();
        if (!d || !c) return;
        expect(c.x + c.width).toBeLessThanOrEqual(d.x + d.width);
        expect(c.x).toBeGreaterThanOrEqual(d.x);
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth >
              document.documentElement.clientWidth,
          ),
        ).toBe(false);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});

// The same label is the outlined chip with the forge's colour as a dot in a
// dialog as on its row, in the app's own ink whatever the colour (axe checks
// it, #5890). The API always sends a colour, so the neutral chip is covered by
// attr-chip-model.test.ts. https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
test.describe('the dialog draws labels as outlined chips with a colour dot', () => {
  for (const [name, path, rows, dialogName] of [
    [
      'Pull request',
      '/pull-requests.html',
      '#pr-rows',
      /^Pull request details/,
    ],
    ['Issue', '/issues.html', '#issue-rows', /^Issue details/],
  ] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      for (const width of [390, 768, 1280]) {
        test(`${name} dialog: outlined chips at ${width}px, ${scheme}`, async ({
          page,
        }) => {
          await page.setViewportSize({ width, height: 800 });
          await page.emulateMedia({ colorScheme: scheme });
          await mock(page, [
            { name: 'bug', color: 'd73a4a' },
            { name: 'night', color: '0b0f14' },
          ]);
          await visit(page, path);
          await page
            .locator(`${rows} > .row`)
            .first()
            .getByRole('button', { name: /^#\d+ / })
            .click();
          const dialog = page.getByRole('dialog', { name: dialogName });
          await expect(dialog).toBeVisible();
          const chips = dialog.locator('.attr-chip.label');
          await expect(chips).toHaveCount(2);
          const look = (i: number) =>
            chips.nth(i).evaluate((el) => ({
              dot: getComputedStyle(el, '::before').backgroundColor,
              bg: getComputedStyle(el).backgroundColor,
              ink: getComputedStyle(el).color,
            }));
          const first = await look(0);
          const second = await look(1);
          expect(first.dot).toBe('rgb(215, 58, 74)');
          expect(second.dot).toBe('rgb(11, 15, 20)');
          // No fill, and the same ink for every colour.
          expect(first.bg).toBe('rgba(0, 0, 0, 0)');
          expect(second.bg).toBe('rgba(0, 0, 0, 0)');
          expect(first.ink).toBe(second.ink);
          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(results.violations).toEqual([]);
        });
      }
    }
  }
});
