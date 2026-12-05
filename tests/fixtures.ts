import { test as base } from '@playwright/test';
import {
  allowedActionsFixture,
  installAllowedActionsStandIn,
  outputFor,
} from './allowed-actions-stand-in';

export const linkedSetupFacts = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo/installations/new',
    authorized: true,
    account: 'octo-demo',
    installations: [
      { id: 1, accountLogin: 'octo-demo', saved: true, suspended: false },
    ],
    installationsUnavailable: false,
    repositoryCount: 3,
  },
  forgejo: {
    redirectUri:
      'https://board.example.com/api/v1/connections/forgejo/callback',
    scopes: ['write:repository', 'write:issue', 'read:user'],
    instanceUrl: '',
    linked: false,
    account: '',
    repositoryCount: 0,
    reachable: true,
    choices: null as { instanceUrl: string } | null,
  },
};

// The test every spec imports. It is Playwright's own, plus one thing: each
// browser context gets the stand-in for the server's `allowedActions` on
// mocked snapshots (see allowed-actions-stand-in.ts, #805), and an answer for
// GET /api/v1/setup that says a forge is linked.
//
// Why the second one: the test server has no forge linked, and a board with
// none sends every page to /setup (#4026), so without it every other spec
// would be redirected off the page it is testing. The cost is that it hides
// the gate from every spec but one: first-login-setup.spec.ts has real-server
// tests that let /api/v1/setup through (page.route with route.continue(), which
// wins over this context route) and prove the redirect end to end. A change to
// the gate is only covered by those, never by a spec that imports this file.
export const test = base.extend({
  context: async ({ context }, use) => {
    await context.addInitScript(
      `(${installAllowedActionsStandIn.toString()})(${JSON.stringify(allowedActionsFixture)}, ${outputFor.toString()})`,
    );
    await context.route(
      (url) => url.pathname === '/api/v1/setup',
      async (route) => {
        try {
          await route.fulfill({ json: linkedSetupFacts });
        } catch (error) {
          // `page.unrouteAll({ behavior: 'wait' })` turns the page's request
          // interception off, and the browser lets a request in flight go
          // through on its own before this answer lands (#5932). The test is
          // over by then, so there is nothing left to answer.
          if (
            !(
              error instanceof Error &&
              error.message.includes('already handled')
            )
          ) {
            throw error;
          }
        }
      },
    );
    await use(context);
  },
});

export type {
  APIRequestContext,
  Locator,
  Page,
  Route,
} from '@playwright/test';
export { expect } from '@playwright/test';
