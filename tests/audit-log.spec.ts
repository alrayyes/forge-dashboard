import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The Audit log page built to the #7072 mockups: two tabs with their own
// filters, linked targets that open the item dialog in place, a By column that
// is never empty, and the address that carries the view.
// https://github.com/alrayyes/forge-dashboard/issues/7472

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const TRACKED = 'acme/widgets';
const TRACKED_URL = `https://github.com/${TRACKED}`;

const forgeCall = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  at: new Date(Date.now() - id * 60_000).toISOString(),
  type: 'forge_call',
  severity: 'info',
  subject: 'merge',
  code: 'done',
  attrs: {
    forge: 'github',
    repo: TRACKED,
    number: String(id),
    initiator: 'user',
  },
  ...over,
});

const request = (id: number) => ({
  id: 100 + id,
  at: new Date(Date.now() - id * 60_000).toISOString(),
  type: 'request',
  severity: id % 2 ? 'info' : 'warn',
  subject: '/api/v1/pulls/merge',
  method: 'POST',
  status: id % 2 ? 200 : 409,
  durationMs: 840,
  actor: 'ryan',
});

// The server answers each type with its own events and remembers the queries.
async function serve(
  page: Page,
  forge = [forgeCall(1), forgeCall(2)],
  requests = [request(1), request(2)],
  facets: ((q: URLSearchParams) => unknown) | null = null,
  // What the pull request dialog's read answers: open, merged or closed.
  pullState = 'open',
) {
  const asked: URLSearchParams[] = [];
  // The filter counts: refused (400) unless a test gives them, so the pills of
  // the older tests stay plain.
  await page.route('**/api/v1/server-events/facets*', (route: Route) =>
    facets
      ? route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            facets(new URL(route.request().url()).searchParams),
          ),
        })
      : route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'counts are off in this test' }),
        }),
  );
  await page.route('**/api/v1/server-events*', (route: Route) => {
    const q = new URL(route.request().url()).searchParams;
    asked.push(q);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        events: q.get('type') === 'request' ? requests : forge,
        cut: false,
      }),
    });
  });
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard([]),
        repos: [
          {
            forge: 'github',
            fullName: TRACKED,
            url: TRACKED_URL,
            hasWebhook: false,
            canManageWebhooks: false,
            ignored: false,
            ignoredPRs: false,
            ignoredIssues: false,
            autoUpdateBranch: false,
            rebaseBots: false,
          },
        ],
      }),
    }),
  );
  // A followed forge link goes nowhere real.
  await page
    .context()
    .route('https://github.com/**', (route: Route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: 'forge' }),
    );
  await page.route('**/api/v1/issues/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...issueDetailsBody({
          ...pullRequestDetailsBody({
            description: {
              text: 'Dummy text',
              format: 'markdown',
              truncated: false,
              edited: false,
              reactions: {
                thumbsUp: { count: 0, logins: [] },
                thumbsDown: { count: 0, logins: [] },
              },
            },
            comments: [],
            commentCount: 0,
            commentsTruncated: false,
            releaseNotes: null,
          }),
        }),
        ...(pullState === 'open'
          ? { state: 'open' }
          : {
              // A pull request that is over reads as closed, merged or not;
              // the pull request inside says which.
              kind: 'pullRequest',
              state: 'closed',
              pullRequest: {
                reviewCommentCount: 0,
                reviewCommentsTruncated: false,
                title: `A ${pullState} change`,
                state: pullState,
                author: null,
              },
            }),
      }),
    }),
  );
  return asked;
}

async function open(page: Page, search = '') {
  await page.goto(`/audit-log.html${search}`);
  await expect(page.getByRole('table')).toBeVisible();
}

// Event takes several choices (toggle buttons in a group); the rest take one
// (a radio group, #8335).
const pill = (page: Page, group: string, name: string) =>
  group === 'Event'
    ? page.getByRole('group', { name: group }).getByRole('button', { name })
    : page
        .getByRole('radiogroup', { name: group })
        .getByRole('radio', { name });

test.describe('the audit log (#7472)', () => {
  test('a plain click on a target opens its dialog here', async ({ page }) => {
    await serve(page);
    await open(page);
    await page
      .getByRole('link', { name: `${TRACKED}#1` })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/audit-log.html');
  });

  test('a modified click follows the forge link', async ({ page }) => {
    await serve(page);
    await open(page);
    const link = page.getByRole('link', { name: `${TRACKED}#1` }).first();
    await expect(link).toHaveAttribute('href', `${TRACKED_URL}/issues/1`);
    const popup = page.context().waitForEvent('page');
    await link.click({ modifiers: ['ControlOrMeta'] });
    await popup;
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a middle click follows the forge link', async ({ page }) => {
    await serve(page);
    await open(page);
    const popup = page.context().waitForEvent('page');
    await page
      .getByRole('link', { name: `${TRACKED}#1` })
      .first()
      .click({ button: 'middle' });
    await popup;
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a target in an untracked repository is plain text', async ({
    page,
  }) => {
    await serve(page, [
      forgeCall(1, {
        attrs: { forge: 'github', repo: 'stranger/elsewhere', number: '4' },
      }),
    ]);
    await open(page);
    await expect(page.getByText('stranger/elsewhere#4')).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'stranger/elsewhere#4' }),
    ).toHaveCount(0);
  });

  test('the Event cell is a pill: icon hidden, short label, one line', async ({
    page,
  }) => {
    await serve(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    const pill = page.locator('tbody .event-pill').first();
    await expect(pill).toHaveText('Merged');
    await expect(pill.locator('svg')).toHaveAttribute('aria-hidden', 'true');
    await expect(pill).toHaveCSS('white-space', 'nowrap');
  });

  test('neither view has an empty By column', async ({ page }) => {
    await serve(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    for (const tab of ['Forge actions', 'API requests']) {
      await page.getByRole('tab', { name: tab }).click();
      await expect(page.getByRole('tab', { name: tab })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      const cells = page.locator('tbody td.by');
      await expect(cells.first()).toBeVisible();
      for (const text of await cells.allInnerTexts()) {
        expect(text.trim()).not.toBe('');
      }
    }
  });

  test('Clear filters shows off the default and resets only this tab', async ({
    page,
  }) => {
    await serve(page);
    await open(page);
    const clear = page.getByRole('button', { name: 'Clear filters' });
    await expect(clear).toHaveCount(0);
    await pill(page, 'Outcome', 'Warnings and errors').click();
    await expect(clear).toHaveCount(1);
    await page.getByRole('tab', { name: 'API requests' }).click();
    await expect(clear).toHaveCount(0);
    await page.getByRole('tab', { name: 'Forge actions' }).click();
    await clear.click();
    await expect(clear).toHaveCount(0);
    await expect(pill(page, 'Outcome', 'Any')).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  test('Back after a filter change leaves the tab, not the filter', async ({
    page,
  }) => {
    const asked = await serve(page);
    await open(page);
    await pill(page, 'Outcome', 'Warnings and errors').click();
    await page.getByRole('tab', { name: 'API requests' }).click();
    await expect(page).toHaveURL(/tab=requests/);
    await page.goBack();
    await expect(
      page.getByRole('tab', { name: 'Forge actions' }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/outcome=warnings/);
    await expect.poll(() => asked.at(-1)?.get('type')).toBe('forge_call');
  });

  test('a custom range in the address filters the rows after a reload', async ({
    page,
  }) => {
    const asked = await serve(page);
    await open(page, '?when=custom&from=2026-12-01T08:00&to=2026-12-02T09:30');
    expect(asked[0].get('since')).toBe(
      new Date('2026-12-01T08:00').toISOString(),
    );
    expect(asked[0].get('until')).toBe(
      new Date('2026-12-02T09:30').toISOString(),
    );
  });

  test('times follow a timezone saved through Settings (#7473)', async ({
    page,
  }) => {
    // The save goes through the real Settings control. The server's saved
    // zone is faked from the PUT body, since other specs write the real one.
    let saved = '';
    await page.route('**/api/v1/settings/timezone', (route: Route) => {
      const req = route.request();
      if (req.method() === 'PUT') {
        saved = (req.postDataJSON() as { timezone: string }).timezone;
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ timezone: saved }),
      });
    });
    // Let the page's own first read land, or it can overwrite the pick.
    const first = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/settings/timezone') &&
        res.request().method() === 'GET',
    );
    await page.goto('/settings.html#display');
    await first;
    const put = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/settings/timezone') &&
        res.request().method() === 'PUT',
    );
    await page.getByLabel('Time zone').selectOption('Pacific/Auckland');
    expect((await put).ok()).toBe(true);
    await expect(page.getByLabel('Time zone')).toHaveValue('Pacific/Auckland');
    await serve(page, [forgeCall(1, { at: '2026-12-01T23:30:15.000Z' })]);
    await open(page);
    // 23:30 UTC is 12:30 the next day in Auckland, whatever the browser's zone.
    await expect(page.getByRole('table')).toContainText('12:30:15');
    await expect(page.getByRole('table')).toContainText('Wed 2 Dec');
    await expect(page.locator('caption')).toHaveText(
      'Times in Pacific/Auckland, newest first.',
    );
  });

  test('with no timezone saved the page names none', async ({ page }) => {
    await serve(page);
    await open(page);
    await expect(page.locator('caption')).toHaveText(
      'Times in your timezone, newest first.',
    );
  });

  test('the arrow opens the event and its target replaces it (#7073)', async ({
    page,
  }) => {
    await serve(page);
    await open(page);
    await page
      .getByRole('button', { name: /^Open event/ })
      .first()
      .click();
    const event = page.getByRole('dialog').first();
    await expect(event).toBeVisible();
    await event
      .getByRole('link', { name: `${TRACKED}#1` })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(page.locator('dialog.ae-dialog[open]')).toHaveCount(0);
  });

  // The target of an event about a pull request that is over opens its dialog
  // as well as an open one does (#7073).
  for (const state of ['merged', 'closed']) {
    test(`the target of an event about a ${state} pull request opens its dialog`, async ({
      page,
    }) => {
      await serve(page, [forgeCall(1), forgeCall(2)], [], null, state);
      await open(page);
      await page
        .getByRole('button', { name: /^Open event/ })
        .first()
        .click();
      await page
        .locator('dialog.ae-dialog[open]')
        .getByRole('link', { name: `${TRACKED}#1` })
        .click();
      const details = page.locator('dialog[open]:not(.ae-dialog)');
      await expect(page.locator('dialog[open]')).toHaveCount(1);
      await expect(details).toContainText(`A ${state} change`);
      await expect(
        details.getByText(state === 'merged' ? 'Merged' : 'Closed', {
          exact: true,
        }),
      ).toBeVisible();
      await expect(details).toContainText(`${TRACKED}`);
    });
  }

  test('a cancelled run opens the checks of its pull request, from the event dialog and the row', async ({
    page,
  }) => {
    const cancel = forgeCall(1, {
      subject: 'cancel_run',
      attrs: {
        forge: 'github',
        repo: TRACKED,
        number: '1',
        run: '9001',
        initiator: 'user',
      },
    });
    await serve(page, [cancel], []);
    await open(page);
    const checks = page.getByRole('dialog', { name: 'Pipeline checks' });

    await page
      .getByRole('link', { name: `${TRACKED}#1` })
      .first()
      .click();
    await expect(checks).toBeVisible();
    await expect(checks).toContainText(`${TRACKED}#1`);
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await page.keyboard.press('Escape');

    await page
      .getByRole('button', { name: /^Open event/ })
      .first()
      .click();
    await page
      .locator('dialog.ae-dialog[open]')
      .getByRole('link', { name: `${TRACKED}#1` })
      .click();
    await expect(checks).toBeVisible();
    await expect(page.locator('dialog[open]')).toHaveCount(1);
  });

  test('a modified click on the target of a cancelled run still follows the forge link', async ({
    page,
  }) => {
    await serve(
      page,
      [
        forgeCall(1, {
          subject: 'cancel_run',
          attrs: {
            forge: 'github',
            repo: TRACKED,
            number: '1',
            run: '9001',
            initiator: 'user',
          },
        }),
      ],
      [],
    );
    await open(page);
    const link = page.getByRole('link', { name: `${TRACKED}#1` }).first();
    await expect(link).toHaveAttribute('href', `${TRACKED_URL}/issues/1`);
    const popup = page.context().waitForEvent('page');
    await link.click({ modifiers: ['ControlOrMeta'] });
    await popup;
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  for (const size of [1280, 768, 390]) {
    test(`axe finds nothing in the event dialog (${size}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: size, height: 900 });
      await serve(page);
      await page.goto('/audit-log.html');
      await page
        .getByRole('button', { name: /^Open event/ })
        .first()
        .click();
      await expect(page.locator('dialog.ae-dialog[open]')).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(AXE_TAGS)
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    test(`axe finds nothing on either tab (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await serve(page);
      await open(page);
      for (const tab of ['Forge actions', 'API requests']) {
        await page.getByRole('tab', { name: tab }).click();
        await expect(page.getByRole('table')).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(AXE_TAGS)
          .analyze();
        expect(results.violations).toEqual([]);
      }
    });
  }
});

test.describe('the audit log on a phone (#7074)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const cards = (page: Page) => page.getByTestId('audit-card');

  async function openPhone(page: Page, search = '') {
    await page.goto(`/audit-log.html${search}`);
    await expect(cards(page).first()).toBeVisible();
  }

  test('one card per event and nothing scrolls sideways', async ({ page }) => {
    await serve(page);
    await openPhone(page);
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(cards(page)).toHaveCount(2);
    const widths = await page.evaluate(() => ({
      doc: [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ],
      body: [document.body.scrollWidth, document.body.clientWidth],
    }));
    expect(widths.doc[0]).toBeLessThanOrEqual(widths.doc[1]);
    expect(widths.body[0]).toBeLessThanOrEqual(widths.body[1]);
  });

  test('Time, Outcome and Event stay on one line', async ({ page }) => {
    await serve(page);
    await openPhone(page);
    const card = cards(page).first();
    for (const cell of [
      card.locator('.time'),
      card.locator('.pill'),
      card.locator('.event-pill'),
    ]) {
      const { height, lineHeight, pad } = await cell.evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          height: el.getBoundingClientRect().height,
          lineHeight: Number.parseFloat(style.lineHeight) || 20,
          pad:
            Number.parseFloat(style.paddingTop) +
            Number.parseFloat(style.paddingBottom) +
            Number.parseFloat(style.borderTopWidth) +
            Number.parseFloat(style.borderBottomWidth),
        };
      });
      expect(height).toBeLessThanOrEqual(lineHeight + pad + 1);
    }
    // The Event pill names the event and hides its icon from assistive tech.
    const pill = card.locator('.event-pill');
    await expect(pill).toHaveText('Merged');
    await expect(pill.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  // The longest labels the page can draw, one of each tone.
  const longest = [
    forgeCall(1, { subject: 'renovate_rebase' }),
    forgeCall(2, { subject: 'auto_merge' }),
    forgeCall(3, { subject: 'retarget', severity: 'warn' }),
    forgeCall(4, { subject: 'rerun_branch_checks' }),
    forgeCall(5, { subject: 'update_branch' }),
    forgeCall(6, { subject: 'merge' }),
  ];
  const longRequest = {
    ...request(1),
    method: 'DELETE',
    subject: '/api/v1/repos/{owner}/{repo}/pulls/{index}/merge',
  };

  // Wrapping and cutting are both wrong: each cell is one line, and the label
  // inside the pill shows whole.
  async function expectWhole(page: Page) {
    const bad = await page.evaluate(() => {
      const out: string[] = [];
      for (const card of document.querySelectorAll(
        '[data-testid="audit-card"]',
      )) {
        for (const sel of ['.time', '.pill', '.event-pill']) {
          const el = card.querySelector(sel);
          if (!el) continue;
          const style = getComputedStyle(el);
          const lineHeight = Number.parseFloat(style.lineHeight) || 20;
          const pad =
            Number.parseFloat(style.paddingTop) +
            Number.parseFloat(style.paddingBottom) +
            Number.parseFloat(style.borderTopWidth) +
            Number.parseFloat(style.borderBottomWidth);
          const h = el.getBoundingClientRect().height;
          if (h > lineHeight + pad + 1) out.push(`${sel} wraps (${h}px)`);
        }
        const label = card.querySelector('.event-label');
        const pill = card.querySelector('.event-pill');
        if (label && label.scrollWidth > label.clientWidth)
          out.push(`label cut: ${label.textContent?.trim()}`);
        if (pill && pill.scrollWidth > pill.clientWidth)
          out.push(`pill cut: ${pill.textContent?.trim()}`);
      }
      return out;
    });
    expect(bad).toEqual([]);
  }

  test('the longest labels stay on one line and are not cut', async ({
    page,
  }) => {
    await serve(page, longest, [longRequest]);
    await openPhone(page);
    await expect(cards(page)).toHaveCount(longest.length);
    await expectWhole(page);
    const labels = await cards(page).locator('.event-label').allInnerTexts();
    expect(labels.map((l) => l.trim())).toContain('Renovate rebase requested');
    // A long route pattern is cut with an ellipsis, never let out of the card.
    await page.getByRole('tab', { name: 'API requests' }).click();
    await expect(cards(page)).toHaveCount(1);
    const fit = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="audit-card"]');
      const pill = card?.querySelector('.event-pill');
      const style = pill ? getComputedStyle(pill) : null;
      const room =
        (style ? Number.parseFloat(style.lineHeight) || 20 : 20) +
        (style
          ? Number.parseFloat(style.paddingTop) +
            Number.parseFloat(style.paddingBottom) +
            Number.parseFloat(style.borderTopWidth) +
            Number.parseFloat(style.borderBottomWidth)
          : 0);
      return {
        doc: [
          document.documentElement.scrollWidth,
          document.documentElement.clientWidth,
        ],
        body: [document.body.scrollWidth, document.body.clientWidth],
        card: [card?.scrollWidth ?? 0, card?.clientWidth ?? 0],
        pillRight: pill?.getBoundingClientRect().right ?? 0,
        cardRight: card?.getBoundingClientRect().right ?? 0,
        pillHeight: pill?.getBoundingClientRect().height ?? 0,
        room,
        title: pill?.getAttribute('title'),
      };
    });
    expect(fit.doc[0]).toBeLessThanOrEqual(fit.doc[1]);
    expect(fit.body[0]).toBeLessThanOrEqual(fit.body[1]);
    expect(fit.card[0]).toBeLessThanOrEqual(fit.card[1]);
    expect(fit.pillRight).toBeLessThanOrEqual(fit.cardRight);
    expect(fit.pillHeight).toBeLessThanOrEqual(fit.room + 1);
    expect(fit.title).toBe('/api/v1/repos/{owner}/{repo}/pulls/{index}/merge');
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`axe covers every pill tone (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await serve(page, longest);
      await openPhone(page);
      await expect(page.locator('.event-pill.ev-accent').first()).toBeVisible();
      await expect(page.locator('.event-pill.ev-merged').first()).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(AXE_TAGS)
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }

  test('every tap target is at least 44px, with the sheet open too', async ({
    page,
  }) => {
    await serve(page);
    await openPhone(page);
    const small = () =>
      page.evaluate(() =>
        [
          ...document.querySelectorAll(
            'button:not(.sr-only), a[href], [role="tab"]',
          ),
        ]
          .filter((el) => el.getClientRects().length > 0)
          .map((el) => {
            const r = el.getBoundingClientRect();
            // A filter pill's hit area reaches 7px past its box (style.css).
            const extra = el.classList.contains('filter-pill') ? 14 : 0;
            return {
              name: (el.textContent ?? '').trim() || el.tagName,
              w: r.width,
              h: r.height + extra,
            };
          })
          .filter((t) => t.w < 43.5 || t.h < 43.5),
      );
    expect(await small()).toEqual([]);
    await page.getByRole('button', { name: /^Filters/ }).click();
    await expect(
      page.getByRole('button', { name: 'Clear filters' }),
    ).toBeVisible();
    expect(await small()).toEqual([]);
  });

  test('closing the filter sheet without Show results changes nothing', async ({
    page,
  }) => {
    const asked = await serve(page);
    await openPhone(page);
    const reads = asked.length;
    await page.getByRole('button', { name: /^Filters/ }).click();
    await pill(page, 'Outcome', 'Warnings and errors').click();
    await page.getByRole('button', { name: 'Close filters' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(asked.length).toBe(reads);
    await expect(page).not.toHaveURL(/outcome=/);
    // Applying does.
    await page.getByRole('button', { name: /^Filters/ }).click();
    await pill(page, 'Outcome', 'Warnings and errors').click();
    await page.getByRole('button', { name: 'Show results' }).click();
    await expect(page).toHaveURL(/outcome=warnings/);
    await expect(page.getByRole('button', { name: /^Filters/ })).toContainText(
      '1',
    );
  });

  test('the event dialog fills the screen', async ({ page }) => {
    await serve(page);
    await openPhone(page);
    await page
      .getByRole('link', { name: `${TRACKED}#1` })
      .first()
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(389);
    expect(box?.height).toBeGreaterThanOrEqual(843);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`axe finds nothing on the cards and the sheet (${scheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await serve(page);
      await openPhone(page);
      let results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(results.violations).toEqual([]);
      await page.getByRole('button', { name: /^Filters/ }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(results.violations).toEqual([]);
    });
  }
});

test.describe('the Target filter (#7570)', () => {
  const target = (page: Page) => page.getByRole('combobox', { name: 'Target' });

  test('the keyboard picks a repository and the request carries it', async ({
    page,
  }) => {
    const asked = await serve(page);
    await open(page);
    await target(page).focus();
    await page.keyboard.type('wid');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    expect(asked.every((q) => q.get('repo') === null)).toBe(true);
    await target(page).focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect.poll(() => asked.at(-1)?.get('repo')).toBe(TRACKED);
    await expect(target(page)).toHaveValue(TRACKED);
    await expect(page).toHaveURL(/repo=/);
  });

  test('API requests keep their own repository as r_repo', async ({ page }) => {
    const asked = await serve(page);
    await open(page, `?tab=requests&r_repo=${encodeURIComponent(TRACKED)}`);
    await expect(target(page)).toHaveValue(TRACKED);
    expect(asked[0].get('repo')).toBe(TRACKED);
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const size of [
      { width: 1280, height: 900 },
      { width: 390, height: 844 },
    ]) {
      test(`axe finds nothing with Target open (${scheme}, ${size.width}px)`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        await page.emulateMedia({ colorScheme: scheme });
        await serve(page);
        await page.goto('/audit-log.html');
        if (size.width < 500) {
          await page.getByRole('button', { name: /^Filters/ }).click();
        }
        await target(page).click();
        await expect(page.getByRole('option').first()).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(AXE_TAGS)
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }

  for (const scheme of ['light', 'dark'] as const) {
    for (const size of [
      { width: 1280, height: 900 },
      { width: 390, height: 844 },
    ]) {
      test(`axe finds nothing when no repository matches (${scheme}, ${size.width}px)`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        await page.emulateMedia({ colorScheme: scheme });
        await serve(page);
        await page.goto('/audit-log.html');
        if (size.width < 500) {
          await page.getByRole('button', { name: /^Filters/ }).click();
        }
        await target(page).click();
        await page.keyboard.type('zzz-no-such-repo');
        await expect(page.getByText('No repository matches')).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(AXE_TAGS)
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});

test.describe('the Event hint and count (#7611)', () => {
  for (const scheme of ['light', 'dark'] as const) {
    for (const size of [
      { width: 1280, height: 900 },
      { width: 390, height: 844 },
    ]) {
      test(`axe finds nothing with two groups chosen (${scheme}, ${size.width}px)`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        await page.emulateMedia({ colorScheme: scheme });
        await serve(page);
        await page.goto('/audit-log.html');
        if (size.width < 500) {
          await page.getByRole('button', { name: /^Filters/ }).click();
        }
        const group = page.getByRole('group', { name: 'Event' });
        await group.getByRole('button', { name: 'Merging' }).click();
        await group.getByRole('button', { name: 'Close and reopen' }).click();
        await expect(group).toHaveAccessibleDescription(
          'Choose one or more 2 chosen',
        );
        const results = await new AxeBuilder({ page })
          .withTags(AXE_TAGS)
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});

// Dummy counts: 40 events, 10 of them warnings or errors, 6 of those Merging.
const lists = (over: Record<string, [string, number][]>) => {
  const f = (k: string) =>
    (over[k] ?? []).map(([value, count]) => ({ value, count }));
  return {
    severity: f('severity'),
    subject: f('subject'),
    initiator: f('initiator'),
    repo: f('repo'),
    window: f('window'),
  };
};
const warned = (q: URLSearchParams) =>
  q.get('minSeverity') === 'warn' || q.getAll('subject').includes('close');
const counts = (q: URLSearchParams) =>
  warned(q)
    ? lists({
        severity: [
          ['warn', 8],
          ['error', 2],
        ],
        subject: [
          ['merge', 6],
          ['checks_rerun', 4],
        ],
        initiator: [
          ['user', 5],
          ['auto_merge', 4],
          ['none', 1],
        ],
        repo: [
          ['example-org/shop', 7],
          ['example-org/billing', 2],
          ['example-org/docs', 0],
        ],
        window: [
          ['1h', 2],
          ['24h', 10],
          ['7d', 10],
        ],
      })
    : lists({
        severity: [
          ['info', 30],
          ['warn', 8],
          ['error', 2],
        ],
        subject: [
          ['merge', 6],
          ['close', 3],
          ['checks_rerun', 4],
        ],
        initiator: [
          ['user', 20],
          ['auto_merge', 15],
          ['none', 5],
        ],
        repo: [
          ['example-org/shop', 20],
          ['example-org/billing', 10],
          ['example-org/docs', 10],
        ],
        window: [
          ['1h', 5],
          ['24h', 40],
          ['7d', 40],
        ],
      });

test.describe('the filters narrow each other (#7610)', () => {
  test('the counts follow the other filters and zero choices stay pressable', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const asked = await serve(page, [forgeCall(1)], [], counts);
    await page.goto('/audit-log.html');
    await expect(pick(page, 'Outcome', 'Warnings and errors')).toContainText(
      '10',
    );
    await expect(pick(page, 'Outcome', 'Any')).toHaveText(/^Any\s*$/);
    await pick(page, 'Outcome', 'Warnings and errors').click();
    const none = pick(page, 'Event', 'Close and reopen');
    await expect(none).toHaveAttribute('data-no-match', 'true');
    await expect(none).toHaveAttribute(
      'title',
      'Nothing matches with the other filters',
    );
    await none.click();
    await expect(none).toHaveAttribute('aria-pressed', 'true');
    await expect(none).toContainText('matches nothing');
    expect(asked.some((q) => q.get('minSeverity') === 'warn')).toBe(true);
  });

  test('the labels share one column and the Target box is 448px wide', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await serve(page, [forgeCall(1)], [], counts);
    await page.goto('/audit-log.html');
    await expect(pick(page, 'Event', 'Merging')).toContainText('6');
    const xs = await page.evaluate(() =>
      [...document.querySelectorAll('.filter-card .filter-group')].map(
        (g) =>
          (
            g.querySelector('.filter-pills') as HTMLElement
          ).getBoundingClientRect().x,
      ),
    );
    expect(new Set(xs.map(Math.round)).size).toBe(1);
    const box = await page
      .getByRole('combobox', { name: 'Target' })
      .boundingBox();
    expect(Math.round(box?.width ?? 0)).toBe(448);
  });

  test('Target leaves out what has nothing and says how many', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await serve(page, [forgeCall(1)], [], counts);
    await page.goto('/audit-log.html');
    await pick(page, 'Outcome', 'Warnings and errors').click();
    await page.getByRole('combobox', { name: 'Target' }).click();
    const list = page.getByRole('listbox', { name: 'Target' });
    await expect(list.getByRole('option')).toHaveCount(2);
    await expect(list).toContainText(
      '2 more repositories have nothing with the other filters',
    );
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const size of [
      { width: 1280, height: 900 },
      { width: 390, height: 844 },
    ]) {
      test(`axe finds nothing with counts and a ruled-out choice (${scheme}, ${size.width}px)`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        await page.emulateMedia({ colorScheme: scheme });
        await serve(page, [forgeCall(1)], [], counts);
        await page.goto('/audit-log.html?repo=example-org%2Fdocs');
        if (size.width < 500) {
          await page.getByRole('button', { name: /^Filters/ }).click();
        }
        await pick(page, 'Outcome', 'Warnings and errors').click();
        await pick(page, 'Event', 'Close and reopen').click();
        await expect(pick(page, 'Event', 'Close and reopen')).toContainText(
          'matches nothing',
        );
        await page.getByRole('combobox', { name: 'Target' }).click();
        const results = await new AxeBuilder({ page })
          .withTags(AXE_TAGS)
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});

function pick(page: Page, group: string, name: string) {
  const choice = { name: new RegExp(`^${name}( \\d+| matches nothing)?$`) };
  return group === 'Event'
    ? page.getByRole('group', { name: group }).getByRole('button', choice)
    : page.getByRole('radiogroup', { name: group }).getByRole('radio', choice);
}
