import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { installFakeStream, pushStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { branchFields } from './nav-counts-helper';
import { test } from './server-fixture';
import { setTheme } from './theme-helper';

// A GitHub row's advisories pill opens a dialog with the repository's open
// advisories: a list sorted by severity, and a detail view for the row picked.
// https://github.com/alrayyes/forge-dashboard/issues/2610

const REPO = 'acme/critical';

function branch() {
  return {
    forge: 'github',
    fullName: REPO,
    url: `https://example.com/${REPO}`,
    branch: 'main',
    status: 'passed',
    commit: {
      sha: 'd98f3c2',
      subject: 'fix: a change',
      author: 'sre-dev',
      committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
    },
    failingJobs: [],
    finishedAt: null,
    durationSeconds: null,
    runUrl: `https://example.com/${REPO}/actions/runs/1`,
    checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
    latestRelease: null,
    staleSince: null,
    advisories: {
      state: 'known',
      count: 4,
      highest: 'critical',
      url: `https://example.com/${REPO}/security/dependabot`,
    },
  };
}

const daysAgo = (n: number) =>
  new Date(Date.now() - n * 86_400_000).toISOString();

function advisory(n: number, severity: string, over: object = {}) {
  return {
    number: n,
    state: 'open',
    severity,
    summary: `Flaw number ${n} in a dependency`,
    ghsaId: `GHSA-aaaa-bbbb-${n}`,
    cveId: `CVE-2026-000${n}`,
    package: `pkg-${n}`,
    ecosystem: 'pip',
    scope: 'runtime',
    relationship: 'direct',
    manifestPath: 'requirements.txt',
    openedAt: daysAgo(n),
    vulnerableVersions: '< 2.0.0',
    patchedVersion: '2.0.0',
    cvss: {
      score: 9.1,
      vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
    },
    weaknesses: [{ id: 'CWE-79', name: 'Cross-site Scripting' }],
    description: 'Some **bold** text and a [link](https://example.org/x).',
    references: [
      'https://nvd.nist.gov/vuln/detail/CVE-1',
      'javascript:alert(1)',
    ],
    url: `https://example.com/${REPO}/security/dependabot/${n}`,
    ...over,
  };
}

const LIST = {
  state: 'known',
  url: `https://example.com/${REPO}/security/dependabot`,
  advisories: [
    advisory(1, 'critical'),
    advisory(2, 'high'),
    advisory(3, 'high'),
    advisory(4, 'low'),
  ],
};

async function open(page: Page, answer: (route: Route) => Promise<void>) {
  await installFakeStream(page);
  await page.route('**/api/v1/main-branches/advisories*', answer);
  await page.route('**/api/v1/main-branches', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        mainBranchesBody({
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
          generatedAt: new Date().toISOString(),
          counts: {
            failed: 0,
            passed: 1,
            running: 0,
            cancelled: 0,
            awaitingApproval: 0,
            none: 0,
            total: 1,
          },
          branches: [branch()],
        }),
      ),
    }),
  );
  await page.goto('/');
  await page.getByTestId('main-branch-advisories').click();
  await expect(page.getByTestId('advisories-dialog')).toBeVisible();
}

const json =
  (body: object, status = 200) =>
  (route: Route) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });

async function noViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations, label).toEqual([]);
}

const noOverflow = async (page: Page, label: string) => {
  const dialog = page.getByTestId('advisories-dialog');
  const over = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(over, label).toBeLessThanOrEqual(0);
};

test.describe('Branches page advisories dialog', () => {
  // Every row's text column starts at one x: the severity badges differ in
  // width, so the column sits a gap past the widest badge, not past its own.
  // https://github.com/alrayyes/forge-dashboard/issues/3278
  const MIXED = {
    ...LIST,
    advisories: [
      advisory(1, 'critical'),
      advisory(2, 'high'),
      advisory(3, 'medium'),
      advisory(4, 'low', {
        summary: `A very long summary ${'that keeps wrapping '.repeat(12)}`,
      }),
    ],
  };

  for (const theme of ['light', 'dark']) {
    for (const width of [390, 820, 1280]) {
      test(`the text column lines up in every row, ${theme} at ${width}px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, json(MIXED));
        if (theme === 'dark') {
          await setTheme(page, 'dark');
          await page.reload();
          await page.getByTestId('main-branch-advisories').click();
          await expect(page.getByTestId('advisories-dialog')).toBeVisible();
        }
        const rows = page.getByTestId('advisory-row');
        await expect(rows).toHaveCount(4);

        const edges = await rows.evaluateAll((els) =>
          els.map((row) => {
            const badge = row.querySelector('.adv-sev') as HTMLElement;
            const main = row.querySelector('.adv-row-main') as HTMLElement;
            const box = row.getBoundingClientRect();
            return {
              text: main.getBoundingClientRect().left,
              textRight: main.getBoundingClientRect().right,
              badgeRight: badge.getBoundingClientRect().right,
              rowRight: box.right,
            };
          }),
        );
        const widest = Math.max(...edges.map((e) => e.badgeRight));
        for (const e of edges) {
          expect(Math.abs(e.text - (widest + 12))).toBeLessThanOrEqual(0.5);
          expect(e.textRight).toBeLessThanOrEqual(e.rowRight);
        }
        await noOverflow(page, `${theme} ${width}`);
      });
    }
  }

  test('lists the advisories by severity, with the facts a row needs', async ({
    page,
  }) => {
    let asked = '';
    await open(page, (route) => {
      asked = route.request().url();
      return json(LIST)(route);
    });

    expect(asked).toContain('forge=github');
    expect(asked).toContain('fullName=acme%2Fcritical');
    const rows = page.getByTestId('advisory-row');
    await expect(rows).toHaveCount(4);
    await expect(rows.first()).toContainText('Critical');
    await expect(rows.first()).toContainText('Flaw number 1 in a dependency');
    await expect(rows.first()).toContainText('pkg-1 · pip');
    await expect(rows.first()).toContainText('requirements.txt');
    await expect(rows.first()).toContainText(/Opened \d+ \w+ ago/);
    await expect(page.getByTestId('advisory-open-on-forge')).toHaveAttribute(
      'href',
      `https://example.com/${REPO}/security/dependabot`,
    );
  });

  test('a severity chip narrows the list and says which is pressed', async ({
    page,
  }) => {
    await open(page, json(LIST));

    await page.getByTestId('advisory-filter-high').click();
    await expect(page.getByTestId('advisory-row')).toHaveCount(2);
    await expect(page.getByTestId('advisory-filter-high')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByTestId('advisory-filter-medium')).toHaveCount(0);
  });

  test('a row opens its detail, Back is first and returns to the same row and filter', async ({
    page,
  }) => {
    await open(page, json(LIST));
    await page.getByTestId('advisory-filter-high').click();

    await page.locator('[data-number="3"]').click();
    const back = page.getByTestId('advisory-back');
    await expect(back).toBeFocused();
    await expect(back).toHaveAccessibleName('Back to advisories');
    const detail = page.getByTestId('advisory-detail');
    await expect(detail).toContainText('pkg-3');
    await expect(detail).toContainText('< 2.0.0');
    await expect(detail).toContainText('9.1 (Critical)');
    await expect(detail).toContainText('CWE-79 Cross-site Scripting');
    await expect(page.locator('.adv-description strong')).toHaveText('bold');
    await expect(
      page.getByRole('link', { name: /nvd\.nist\.gov/ }),
    ).toHaveCount(1);
    await expect(page.locator('a[href^="javascript:" i]')).toHaveCount(0);

    await back.click();
    await expect(page.locator('[data-number="3"]')).toBeFocused();
    await expect(page.getByTestId('advisory-row')).toHaveCount(2);
    await expect(page.getByTestId('advisory-filter-high')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('Escape closes the dialog and focus goes back to the pill', async ({
    page,
  }) => {
    await open(page, json(LIST));

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('advisories-dialog')).toBeHidden();
    await expect(page.getByTestId('main-branch-advisories')).toBeFocused();
  });

  test('a list with none says so', async ({ page }) => {
    await open(page, json({ state: 'known', advisories: [] }));
    await expect(page.getByTestId('advisories-empty')).toBeVisible();
    await noViolations(page, 'empty');
  });

  test('a list GitHub would not give says why, and a failed read can be retried', async ({
    page,
  }) => {
    await open(
      page,
      json({ state: 'unknown', reason: 'refused', advisories: [] }),
    );
    await expect(page.getByTestId('advisories-unknown')).toContainText(
      'Dependabot alerts permission',
    );
    await page.keyboard.press('Escape');

    let calls = 0;
    await page.unroute('**/api/v1/main-branches/advisories*');
    await page.route('**/api/v1/main-branches/advisories*', (route) => {
      calls += 1;
      return calls === 1
        ? json({ error: 'boom' }, 502)(route)
        : json(LIST)(route);
    });
    await page.getByTestId('main-branch-advisories').click();
    await expect(page.getByRole('alert')).toContainText('boom');
    await page.getByTestId('advisories-retry').click();
    await expect(page.getByTestId('advisory-row')).toHaveCount(4);
  });

  test('has no axe violations and no overflow, list and detail, both themes at 1280 and 390px', async ({
    page,
  }) => {
    await open(page, json(LIST));
    await page.keyboard.press('Escape');

    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      await page.reload();
      for (const size of [
        { width: 1280, height: 800 },
        { width: 390, height: 800 },
      ]) {
        await page.setViewportSize(size);
        const label = `${theme} ${size.width}px`;
        await page.getByTestId('main-branch-advisories').click();
        await expect(page.getByTestId('advisory-row')).toHaveCount(4);
        await noViolations(page, `list ${label}`);
        await noOverflow(page, `list ${label}`);

        await page.locator('[data-number="1"]').click();
        await expect(page.getByTestId('advisory-detail')).toBeVisible();
        await expect(page.locator('.adv-description strong')).toBeVisible();
        await noViolations(page, `detail ${label}`);
        await noOverflow(page, `detail ${label}`);
        await page.keyboard.press('Escape');
      }
    }
    await setTheme(page, 'light');
  });

  test('a long code line in the description scrolls inside its own box at 390 and 820px', async ({
    page,
  }) => {
    // https://github.com/alrayyes/forge-dashboard/issues/3210
    const code = 'x'.repeat(210);
    const long = {
      ...LIST,
      advisories: [
        advisory(1, 'critical', {
          description: `Run this:\n\n\`\`\`\n${code}\n\`\`\`\n`,
        }),
      ],
    };
    await open(page, json(long));

    for (const width of [390, 820]) {
      await page.setViewportSize({ width, height: 800 });
      await page.locator('[data-number="1"]').click();
      const pre = page.locator('.adv-description pre');
      await expect(pre).toBeVisible();
      await expect(pre).toHaveCSS('overflow-x', 'auto');

      const m = await pre.evaluate((el) => {
        const body = el.closest('.adv-body') as HTMLElement;
        const box = el.getBoundingClientRect();
        const parent = (
          el.parentElement as HTMLElement
        ).getBoundingClientRect();
        return {
          scroll: el.scrollWidth,
          client: el.clientWidth,
          inside: box.right <= parent.right + 0.5,
          bodyOver: body.scrollWidth - body.clientWidth,
        };
      });
      expect(m.scroll, `pre scrolls ${width}px`).toBeGreaterThan(m.client);
      expect(m.inside, `pre inside its box ${width}px`).toBe(true);
      expect(m.bodyOver, `body sideways ${width}px`).toBeLessThanOrEqual(0);

      await pre.focus();
      await page.keyboard.press('Shift');
      await expect(pre, `focus outline ${width}px`).not.toHaveCSS(
        'outline-style',
        'none',
      );
      await page.getByTestId('advisory-back').click();
    }
  });
});

// The dialog follows the board: a row that says its advisories moved makes it
// read the kept list again (#6992).
test('an open advisories dialog follows a changed row on the stream', async ({
  page,
}) => {
  let left = LIST.advisories;
  const asked: string[] = [];
  await open(page, async (route) => {
    asked.push(route.request().url());
    await json({ ...LIST, advisories: left })(route);
  });
  const rows = page.getByTestId('advisory-row');
  await expect(rows).toHaveCount(4);

  left = LIST.advisories.slice(1);
  const row = branch();
  row.advisories = { ...row.advisories, count: 3, highest: 'high' };
  await pushStream(page, {
    ...branchFields({
      generatedAt: new Date(Date.now() + 1000).toISOString(),
      branches: [row],
    }),
  });

  await expect(rows).toHaveCount(3);
  expect(asked.at(-1)).not.toContain('refresh=true');
});
