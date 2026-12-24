import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { hitAreaAround, PILL_HIT_AREA } from './pill-hit-area-helper';
import { test } from './server-fixture';

// The Issues page shows the pull requests that only reference an issue as
// refs pills beside the closing ones. Both pages filter on one refs relation
// that covers a close as well as a plain ref; there is no separate closing
// filter. Mocks /api/v1/dashboard and the details endpoint only.
// https://github.com/alrayyes/forge-dashboard/issues/3612
// https://github.com/alrayyes/forge-dashboard/issues/3655
// https://github.com/alrayyes/forge-dashboard/issues/3657

const REPO = 'acme/app';
const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const issueLink = (number: number, relation: 'closes' | 'refs') => ({
  repo: REPO,
  number,
  relation,
  tracked: true,
  url: `https://example.com/i/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
});

const prLink = (number: number, draft = false) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci: 'success',
  checks: { passed: 1, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
  runAwaitingApproval: 'not_waiting',
});

function pr(
  number: number,
  title: string,
  closesIssues: unknown[] = [],
  refsIssues: unknown[] = [],
) {
  return {
    forge: 'github',
    repo: REPO,
    number,
    title,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: ago(60),
    updatedAt: ago(100 - number),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    closesIssues,
    refsIssues,
    shippedIn: [],
    mentionsIssues: [],
  };
}

function issue(
  number: number,
  title: string,
  linked: unknown[] = [],
  referenced: unknown[] = [],
) {
  return {
    forge: 'github',
    repo: REPO,
    number,
    title,
    url: `https://example.com/issues/${number}`,
    author: 'alrayyes',
    labels: [],
    createdAt: ago(number),
    updatedAt: ago(number),
    linkedPullRequests: linked,
    referencedByPullRequests: referenced,
    shippedIn: [],
    mentionedByPullRequests: [],
  };
}

// Issue 21 has a closing pull request, 22 a referencing one, 23 both, 24 none.
const ISSUES = [
  issue(21, 'Has a fix coming', [prLink(1)]),
  issue(22, 'Only mentioned by work', [], [prLink(2)]),
  issue(23, 'Fixed and referenced', [prLink(1)], [prLink(2), prLink(3)]),
  issue(24, 'Nobody on it'),
  issue(25, 'Draft fix and a reference', [prLink(5, true)], [prLink(2)]),
];
// Pull request 1 closes, 2 references, 3 references and closes, 4 neither.
const PRS = [
  pr(1, 'Fixes a bug', [issueLink(21, 'closes')]),
  pr(2, 'Part of a larger change', [], [issueLink(22, 'refs')]),
  pr(
    3,
    'Fixes one and touches another',
    [issueLink(23, 'closes')],
    [issueLink(22, 'refs')],
  ),
  pr(4, 'Standalone change'),
];

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const details = pullRequestDetailsBody({
  description: {
    text: 'The **pull request** text.',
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

async function open(
  page: Page,
  path: string,
  issues: unknown[] = ISSUES,
  prs: unknown[] = PRS,
) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: prs,
          issues,
          openIssueCount: issues.length,
          repos: [],
          hiddenDrafts: 0,
          ...countFields(navCountsFor(prs as never, issues.length)),
        }),
      ),
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(details),
    }),
  );
  await page.goto(path);
  // The segments are in the markup before the script wires them.
  await expect(page.locator('.row').first()).toBeVisible();
}

const rowOf = (page: Page, title: string) =>
  page.locator('#issue-rows .row', { hasText: title });
const refPills = (page: Page, title: string) =>
  rowOf(page, title).locator('.refs-pill');
const closePills = (page: Page, title: string) =>
  rowOf(page, title).locator('.linked-pr:not(.refs-pill)');

// What a pill is drawn with, retried by the caller until it is styled.
const lookOf = (locator: ReturnType<typeof refPills>) => () =>
  locator.first().evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      background: s.backgroundColor,
      border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
      fontStyle: s.fontStyle,
      color: s.color,
    };
  });

const bar = (page: Page) => page.locator('.filter-bar > .refs-group');
const choice = (page: Page, value: 'any' | 'yes' | 'closes' | 'refs' | 'no') =>
  bar(page).locator(`[data-ref="${value}"]`);
const prTitles = (page: Page) => page.locator('#pr-rows > .row .title-text');
const issueTitles = (page: Page) =>
  page.locator('#issue-rows > .row .title-text');

test.describe('the refs pill on an issue row', () => {
  test('sits beside the closing pill, each says its relation and is named for a screen reader', async ({
    page,
  }) => {
    await open(page, '/issues.html');

    await expect(closePills(page, 'Fixed and referenced')).toHaveText(/^#1/);
    await expect(refPills(page, 'Fixed and referenced')).toHaveText([
      /^#2/,
      /^#3/,
    ]);
    await expect(
      refPills(page, 'Fixed and referenced').first(),
    ).toHaveAccessibleName(
      /^Refs #2.*, pull request, references, does not close this issue$/,
    );
    await expect(closePills(page, 'Fixed and referenced')).toHaveAccessibleName(
      /^Closed by #1.*, pull request, closes this issue$/,
    );
    await expect(refPills(page, 'Nobody on it')).toHaveCount(0);
    await expect(refPills(page, 'Has a fix coming')).toHaveCount(0);
    // Drawn like the closing pill: the word carries the difference.
    const look = lookOf(refPills(page, 'Only mentioned by work'));
    await expect
      .poll(look)
      .toEqual(await lookOf(closePills(page, 'Has a fix coming'))());
  });

  test('a draft reference keeps the dashed draft border', async ({ page }) => {
    await open(page, '/issues.html', [
      issue(31, 'Draft reference', [prLink(1)], [prLink(5, true)]),
    ]);
    const draft = refPills(page, 'Draft reference');

    await expect(draft).toHaveText(/^#5 draft/);
    const lead = page
      .locator('#issue-rows .row')
      .filter({ hasText: 'Draft reference' })
      .locator('.linked-pr-lead');
    await expect(lead).toHaveText(['Closed by', 'Refs']);
    await expect(lead.first()).toHaveCSS('font-weight', '700');
    await expect(draft).toHaveCSS('border-top-style', 'dashed');
    await expect(closePills(page, 'Draft reference')).toHaveCSS(
      'border-top-style',
      'solid',
    );
  });

  for (const width of [1280, 390])
    for (const scheme of ['light', 'dark'] as const)
      test(`stays inside its row and readable at ${width}px in ${scheme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.emulateMedia({ colorScheme: scheme });
        // The longest a pill gets: another repository, a draft, and a
        // pipeline with a count in every state.
        const far = (number: number) => ({
          ...prLink(number, true),
          repo: 'acme/a-very-long-repository-name-that-cannot-fit-a-phone-row',
          ci: 'pending',
          checks: { passed: 128, running: 64, waiting: 32, failed: 16 },
        });
        await open(page, '/issues.html', [
          issue(32, 'Long reference', [far(4243)], [far(4242), prLink(2)]),
        ]);
        const row = rowOf(page, 'Long reference');
        await expect(row.locator('.refs-pill')).toHaveCount(2);
        await expect(row.locator('.linked-pr')).toHaveText([
          /^acme\/a-very-long-repository-name.*#4243 draft Running$/,
          /^acme\/a-very-long-repository-name.*#4242 draft Running$/,
          /^#2 Passed$/,
        ]);

        const edges = await row.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return [...el.querySelectorAll('.linked-pr')].map((pill) => {
            const own = pill.getBoundingClientRect();
            return own.left >= box.left && own.right <= box.right;
          });
        });
        expect(edges).toEqual([true, true, true]);
        // axe's color-contrast rule is WCAG 1.4.3's 4.5:1 for text this size.
        const results = await new AxeBuilder({ page })
          .include('#issue-rows .linked-pr')
          .withRules(['color-contrast', 'label-content-name-mismatch'])
          .analyze();
        expect(results.violations).toEqual([]);
        // axe can't resolve the ground of a word sitting on a pill's fill (the
        // fill overlaps it) and files it as incomplete. ci-pill-contrast.test.ts
        // holds each state's ink on its fill to 4.5:1; anything else still fails.
        const unresolved = results.incomplete.flatMap((rule) =>
          rule.nodes.filter(
            (node) => !node.target.join(' ').includes('.filled > .ci-track'),
          ),
        );
        expect(unresolved).toEqual([]);
      });

  test('keeps the fourth number behind a +N, worded for references', async ({
    page,
  }) => {
    await open(page, '/issues.html', [
      issue(
        30,
        'Many references',
        [],
        [prLink(2), prLink(3), prLink(4), prLink(5)],
      ),
    ]);
    const more = rowOf(page, 'Many references').getByRole('button', {
      name: /^1 more/,
    });

    await expect(refPills(page, 'Many references')).toHaveCount(3);
    await expect(more).toHaveText('+1');
  });

  test('a refs pill says in its name that it does not close the issue', async ({
    page,
  }) => {
    await open(page, '/issues.html');
    const pill = refPills(page, 'Fixed and referenced').first();
    await expect(pill).toHaveAccessibleName(/does not close/);
    await expect(
      rowOf(page, 'Fixed and referenced')
        .locator('.linked-pr:not(.refs-pill)')
        .first(),
    ).toHaveAccessibleName(/, closes this issue$/);
  });

  test('a refs pill shows its explanation on keyboard focus, and Escape dismisses it', async ({
    page,
  }) => {
    await open(page, '/issues.html');
    const pill = refPills(page, 'Fixed and referenced').first();
    const tip = pill.locator('xpath=following-sibling::*[@role="tooltip"]');
    const sentence = 'References this issue, does not close it';
    await expect(tip).toBeHidden();
    const before = await pill.boundingBox();

    await pill.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(pill).toBeFocused();
    await expect(tip).toBeVisible();
    await expect(tip).toHaveText(sentence);
    await expect(pill).toHaveAttribute(
      'aria-describedby',
      (await tip.getAttribute('id')) ?? 'missing',
    );
    await expect(pill).toHaveAccessibleDescription(sentence);
    // The pill itself doesn't move or grow when the tip shows.
    expect(await pill.boundingBox()).toEqual(before);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(pill).toBeFocused();

    // Leaving and coming back shows it again.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(pill).toBeFocused();
    await expect(tip).toBeVisible();
  });

  test('is in the issue pop-up under Referenced by, with no axe violations', async ({
    page,
  }) => {
    await open(page, '/issues.html');
    await rowOf(page, 'Fixed and referenced')
      .getByRole('button', { name: /Fixed and referenced/ })
      .first()
      .click();

    const popup = page.getByRole('dialog', { name: /^Issue details/ });
    await expect(popup).toBeVisible();
    await expect(popup.locator('.related-label')).toContainText([
      'Referenced by',
    ]);
    await expect(popup.locator('.refs-pill')).toHaveCount(2);
    await expect(popup.locator('.related-hint')).toHaveCount(0);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('opens the pull request dialog in place and returns focus on Escape', async ({
    page,
  }) => {
    await open(page, '/issues.html');
    const pill = refPills(page, 'Only mentioned by work');

    await pill.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
    await expect(dialog).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/issues.html');

    await page.keyboard.press('Escape');

    await expect(dialog).toBeHidden();
    await expect(pill).toBeFocused();
  });

  test('has a 44 px hit area on a phone, no sideways scroll and no axe violations in both themes', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, '/issues.html');
      const pill = refPills(page, 'Fixed and referenced').first();
      await expect(pill).toBeVisible();

      // Retries until the pseudo-element has a laid-out size of 44px or more.
      await expect
        .poll(
          () =>
            pill.evaluate((el) => {
              const after = getComputedStyle(el, '::after');
              return Math.min(
                Number.parseFloat(after.width) || 0,
                Number.parseFloat(after.height) || 0,
              );
            }),
          { message: scheme },
        )
        .toBeGreaterThanOrEqual(44);
      const scrolls = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(scrolls, `${scheme} scrolls sideways`).toBe(false);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations, scheme).toEqual([]);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });
});

test.describe('Pull requests: references an issue', () => {
  test('References an issue and References no issue split the list', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html');
    await expect(prTitles(page)).toHaveCount(4);

    await choice(page, 'yes').click();
    await expect(prTitles(page)).toHaveCount(3);
    await expect(page.locator('#pr-rows')).toContainText('Fixes a bug');
    await expect(page.locator('#pr-rows')).toContainText('Part of a larger');
    await expect(page.locator('#pr-rows')).not.toContainText(
      'Standalone change',
    );
    await expect(choice(page, 'yes')).toHaveAttribute('aria-checked', 'true');

    await choice(page, 'no').click();
    await expect(prTitles(page)).toHaveCount(1);
    await expect(page.locator('#pr-rows')).toContainText('Standalone change');

    await choice(page, 'any').click();
    await expect(prTitles(page)).toHaveCount(4);
  });

  // A browser test because the pick goes through the saved filters on the
  // server, the chip and a reload together; matching and counts are unit tested.
  test('Closes and Refs only split the linked pull requests, and persist', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html');
    await expect(choice(page, 'closes')).toContainText('2');
    await expect(choice(page, 'refs')).toContainText('1');

    await choice(page, 'closes').click();
    await expect(prTitles(page)).toHaveCount(2);
    await expect(page.locator('#pr-rows')).not.toContainText(
      'Part of a larger',
    );

    const saved = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.request().method() !== 'GET',
    );
    await choice(page, 'refs').click();
    await saved;
    await page.reload();
    await expect(choice(page, 'refs')).toHaveAttribute('aria-checked', 'true');
    await expect(prTitles(page)).toHaveCount(1);
    await expect(page.locator('#pr-rows')).toContainText('Part of a larger');
  });

  test('offers no separate closing filter, and ignores an old saved closing choice', async ({
    page,
  }) => {
    await page.route(
      '**/api/v1/settings/filter-state',
      async (route: Route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            shared: {},
            pr: { closes: 'yes' },
            issue: { closedBy: 'no' },
            view: {},
          }),
        });
      },
    );
    await open(page, '/pull-requests.html');

    await expect(page.locator('.link-group')).toHaveCount(0);
    await expect(page.getByText('Closing issue')).toHaveCount(0);
    await expect(prTitles(page)).toHaveCount(4);
    await expect(
      page.getByRole('button', { name: /^Remove filter/ }),
    ).toHaveCount(0);
    await expect(page.locator('#held-picks')).toBeEmpty();
  });

  test('the pick survives a reload and Clear filters resets it', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html');
    const saved = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.request().method() !== 'GET',
    );
    await choice(page, 'yes').click();
    await saved;
    await page.reload();
    await expect(choice(page, 'yes')).toHaveAttribute('aria-checked', 'true');
    await expect(prTitles(page)).toHaveCount(3);

    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(choice(page, 'any')).toHaveAttribute('aria-checked', 'true');
    await expect(prTitles(page)).toHaveCount(4);
  });

  test('on a 390px phone it is in the Filters sheet with 44px choices and no axe violations', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await open(page, '/pull-requests.html');
    await expect(bar(page)).toBeHidden();

    await page.getByRole('button', { name: /^Filters/ }).click();
    const sheet = page.locator('dialog#filter-sheet .refs-group');
    for (const value of ['any', 'yes', 'closes', 'refs', 'no']) {
      // The shared 32px pill with its 44px target around it (#1753, #5870).
      const pill = sheet.locator(`[data-ref="${value}"]`);
      expect((await pill.boundingBox())?.width).toBeGreaterThanOrEqual(44);
      expect(await hitAreaAround(pill)).toEqual(PILL_HIT_AREA);
    }
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);

    await sheet.locator('[data-ref="no"]').click();
    await page.keyboard.press('Escape');
    await expect(prTitles(page)).toHaveCount(1);
    await expect(
      page.getByRole('button', { name: 'Remove filter: References no issue' }),
    ).toBeVisible();
  });

  test('on a phone the Issues page chip names the pick and removes it', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await open(page, '/issues.html');
    await page.getByRole('button', { name: /^Filters/ }).click();
    await page
      .locator('dialog#filter-sheet .refs-group [data-ref="yes"]')
      .click();
    await page.keyboard.press('Escape');
    await expect(issueTitles(page)).toHaveCount(4);

    await page
      .getByRole('button', {
        name: 'Remove filter: Has a referencing pull request',
      })
      .click();
    await expect(issueTitles(page)).toHaveCount(5);
  });
});

test.describe('Issues: has a referencing pull request', () => {
  test('Closes and Refs only split the referenced issues, and persist', async ({
    page,
  }) => {
    await open(page, '/issues.html');
    await choice(page, 'closes').click();
    await expect(issueTitles(page)).toHaveCount(3);
    await expect(page.locator('#issue-rows')).not.toContainText(
      'Only mentioned by work',
    );

    const saved = page.waitForResponse(isSave);
    await choice(page, 'refs').click();
    await saved;
    await expect(issueTitles(page)).toHaveCount(1);
    await expect(page.locator('#issue-rows')).toContainText(
      'Only mentioned by work',
    );

    await page.reload();
    await expect(choice(page, 'refs')).toHaveAttribute('aria-checked', 'true');
    await expect(issueTitles(page)).toHaveCount(1);
  });

  test('the two choices split the list', async ({ page }) => {
    await open(page, '/issues.html');
    await expect(issueTitles(page)).toHaveCount(5);

    await choice(page, 'yes').click();
    await expect(issueTitles(page)).toHaveCount(4);
    await expect(page.locator('#issue-rows')).toContainText('Has a fix coming');
    await expect(page.locator('#issue-rows')).toContainText(
      'Only mentioned by work',
    );
    await expect(page.locator('#issue-rows')).not.toContainText('Nobody on it');

    await choice(page, 'no').click();
    await expect(issueTitles(page)).toHaveCount(1);
    await expect(page.locator('#issue-rows')).toContainText('Nobody on it');
  });

  test('stays offered when nothing matches, and the two pages keep their own pick', async ({
    page,
  }) => {
    await open(page, '/issues.html');
    const saved = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.request().method() !== 'GET',
    );
    await choice(page, 'yes').click();
    await saved;

    await page.goto('/pull-requests.html');
    await expect(choice(page, 'any')).toHaveAttribute('aria-checked', 'true');
    await expect(prTitles(page)).toHaveCount(4);
  });

  test('a choice nothing backs is dimmed but can be pressed, and both are plain once backed (#7363)', async ({
    page,
  }) => {
    await open(page, '/issues.html', [
      issue(24, 'Nobody on it'),
      issue(25, 'Nor on this'),
    ]);
    await expect(choice(page, 'yes')).toHaveAttribute('data-no-match', 'true');
    await expect(choice(page, 'yes')).toBeEnabled();
    await expect(choice(page, 'no')).not.toHaveAttribute(
      'data-no-match',
      'true',
    );

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await open(page, '/issues.html', [
      issue(22, 'Referenced', [], [prLink(2)]),
      issue(24, 'Nobody on it'),
    ]);
    await expect(choice(page, 'yes')).toBeVisible();
    await expect(choice(page, 'yes')).not.toHaveAttribute(
      'data-no-match',
      'true',
    );
    await expect(choice(page, 'no')).toBeVisible();
  });
});

// One test loops both pages, both themes and both widths: the filter bar is
// the same code in each, so eight tests only paid for eight page loads.
test('the pull request and issue filter bars have no axe violations in light and dark at 390 and 1280px with the pick on', async ({
  page,
}) => {
  for (const width of [390, 1280]) {
    for (const scheme of ['light', 'dark'] as const) {
      for (const path of ['/pull-requests.html', '/issues.html']) {
        const where = `${path} at ${width}px in ${scheme}`;
        await page.setViewportSize({ width, height: 800 });
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, path);
        if (width === 390) {
          await page.getByRole('button', { name: /^Filters/ }).click();
          const sheet = page.locator('dialog#filter-sheet .refs-group');
          await sheet.locator('[data-ref="yes"]').click();
          for (const value of ['any', 'yes', 'closes', 'refs', 'no']) {
            expect(
              await hitAreaAround(sheet.locator(`[data-ref="${value}"]`)),
              where,
            ).toEqual(PILL_HIT_AREA);
          }
        } else {
          await choice(page, 'yes').click();
          await expect(choice(page, 'yes'), where).toHaveAttribute(
            'aria-checked',
            'true',
          );
        }
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(results.violations, where).toEqual([]);
      }
    }
  }
});

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const isSave = (r: { url(): string; request(): { method(): string } }) =>
  r.url().includes('/api/v1/settings/filter-state') &&
  r.request().method() !== 'GET';

test.describe('a saved closing choice from before the merge', () => {
  test('is not sent back when the state is saved again, with no axe violations', async ({
    page,
  }) => {
    await page.route(
      '**/api/v1/settings/filter-state',
      async (route: Route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            shared: {},
            pr: { closes: 'yes' },
            issue: { closedBy: 'no' },
            view: {},
          }),
        });
      },
    );
    await open(page, '/pull-requests.html');
    await expect(prTitles(page)).toHaveCount(4);

    const put = page.waitForRequest(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.method() === 'PUT',
    );
    await choice(page, 'yes').click();
    const body = (await put).postDataJSON() as {
      pr: Record<string, unknown>;
      issue: Record<string, unknown>;
    };

    expect(body.pr.refs).toBe('yes');
    expect(body.pr).not.toHaveProperty('closes');
    expect(body.issue).not.toHaveProperty('closedBy');
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });
});

// Two bot pull requests and two release ones, one of each referencing. Each
// referencing one only references an issue: a plain link, no closing keyword.
const mixed = [
  ...PRS,
  {
    ...pr(5, 'Bump a library', [], [issueLink(22, 'refs')]),
    author: 'dependabot[bot]',
    kind: 'dependency',
  },
  { ...pr(6, 'Bump another library'), kind: 'dependency' },
  {
    ...pr(7, 'Release 2.0.0', [], [issueLink(21, 'refs')]),
    kind: 'release',
  },
  { ...pr(8, 'Release 2.1.0'), kind: 'release' },
];

test.describe('the references pick made on Pull requests', () => {
  async function pickOnPullRequests(page: Page) {
    await open(page, '/pull-requests.html', ISSUES, mixed);
    const saved = page.waitForResponse(isSave);
    await choice(page, 'yes').click();
    await saved;
  }

  test('shows on the Bots page and Any clears it there', async ({ page }) => {
    await pickOnPullRequests(page);
    await page.goto('/bots.html');
    await expect(prTitles(page).first()).toBeVisible();

    await expect(choice(page, 'yes')).toHaveAttribute('aria-checked', 'true');
    await expect(prTitles(page)).toHaveText(['#5 Bump a library']);
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);

    const cleared = page.waitForResponse(isSave);
    await choice(page, 'any').click();
    await cleared;
    await expect(prTitles(page)).toHaveCount(2);

    await page.goto('/pull-requests.html');
    await expect(choice(page, 'any')).toHaveAttribute('aria-checked', 'true');
  });

  test('shows on the Releases page and Clear filters clears it there', async ({
    page,
  }) => {
    await pickOnPullRequests(page);
    await page.goto('/releases.html');
    await expect(prTitles(page).first()).toBeVisible();

    await expect(choice(page, 'yes')).toHaveAttribute('aria-checked', 'true');
    await expect(prTitles(page)).toHaveText(['#7 Release 2.0.0']);
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);

    const cleared = page.waitForResponse(isSave);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await cleared;
    await expect(prTitles(page)).toHaveCount(2);

    await page.goto('/pull-requests.html');
    await expect(choice(page, 'any')).toHaveAttribute('aria-checked', 'true');
  });
});
