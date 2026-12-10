import AxeBuilder from '@axe-core/playwright';
import { expect, type Route } from '@playwright/test';
import { actionsFooter, openActionsDialog } from './actions-dialog-helper';
import {
  allowedActionsFor,
  kindFor,
  statusFor,
} from './allowed-actions-stand-in';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

declare global {
  interface Window {
    __emit: (name: string, data: unknown) => void;
  }
}

// What the server answers for a raw row: the stand-in table lookup.
const withActions = <T extends Parameters<typeof allowedActionsFor>[0]>(
  pr: T,
) => ({
  ...pr,
  allowedActions: allowedActionsFor(pr),
  status: statusFor(pr),
  kind: kindFor(pr),
});

// #6698: while auto-merge is armed GitHub reports viewerCanEnableAutoMerge as
// false, so the armed row carries autoMergeAllowed: false. Once a cancel is
// recorded the server drops that stale flag, and the row offers Enable
// auto-merge at once instead of a few seconds later. The server's allowed
// actions come from the stand-in table, so the mock states only raw fields.

const now = new Date().toISOString();

const armed = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'Add structured logging',
  url: 'https://example.com/42',
  author: 'claude',
  draft: false,
  ci: 'pending',
  labels: [],
  createdAt: now,
  updatedAt: now,
  mergeStatus: 'blocked',
  autoMergeEnabled: true,
  autoMergeAllowed: false,
};

// What the server sends right after the cancel: auto-merge off, and the stale
// per-viewer flag gone.
const cancelled = {
  ...armed,
  autoMergeEnabled: false,
  autoMergeAllowed: undefined,
};

const SIZES = [
  { name: '390', width: 390, height: 844 },
  { name: '1280', width: 1280, height: 900 },
];

for (const scheme of ['light', 'dark'] as const) {
  for (const size of SIZES) {
    test(`Enable auto-merge is offered within a second of Cancel in ${scheme} at ${size.name}px, no axe violations`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.addInitScript(() => {
        class StubEventSource {
          listeners = new Map<string, (e: { data: string }) => void>();
          constructor() {
            (window as unknown as { __es: StubEventSource }).__es = this;
          }
          close() {}
          addEventListener(name: string, fn: (e: { data: string }) => void) {
            this.listeners.set(name, fn);
          }
        }
        (window as unknown as { EventSource: unknown }).EventSource =
          StubEventSource;
        window.__emit = (name, data) =>
          (window as unknown as { __es: StubEventSource }).__es.listeners.get(
            name,
          )?.({ data: JSON.stringify(data) });
      });
      const current = withActions(armed);
      await page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github')],
              pullRequests: [current],
              issues: [],
            }),
          ),
        }),
      );
      await page.route('**/api/v1/pull-requests/auto-merge/cancel', (route) =>
        route.fulfill({ status: 204 }),
      );
      await page.goto('/pull-requests.html');
      await page.waitForFunction(
        () =>
          (
            window as unknown as { __es?: { listeners: Map<string, unknown> } }
          ).__es?.listeners.has('subject') === true,
      );

      const row = page.locator('#pr-rows .row').first();
      const dialog = await openActionsDialog(row);
      const footer = actionsFooter(dialog);
      await expect(
        footer.getByRole('button', { name: 'Enable auto-merge' }),
      ).toHaveCount(0);
      await footer
        .getByRole('button', { name: 'Cancel auto-merge', exact: true })
        .click();

      // The server's own row for the cancelled pull request arrives next, as
      // the stream sends it. A row that still said auto-merge isn't allowed
      // would take the button away again.
      await page.evaluate(
        (pullRequest) =>
          window.__emit('subject', {
            kind: 'pullRequest',
            forge: 'github',
            repo: 'alrayyes/forge-dashboard',
            number: 42,
            removed: false,
            pullRequest,
          }),
        withActions(cancelled),
      );

      // Within a second, never missing for a few seconds.
      await expect(
        footer.getByRole('button', { name: 'Enable auto-merge', exact: true }),
      ).toBeVisible({ timeout: 1000 });
      await expect(dialog).not.toContainText(
        "Auto-merge isn't allowed for this pull request",
      );

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}
