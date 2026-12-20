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
    clientId: '',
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
    // The Related section starts closed (#5230). Specs that read its pills
    // start with it open, unless a test has set the choice itself.
    await context.addInitScript(() => {
      try {
        if (localStorage.getItem('related-band-open') === null)
          localStorage.setItem('related-band-open', 'true');
      } catch {
        // No storage, nothing to set.
      }
    });
    await context.route(
      (url) => url.pathname === '/api/v1/setup',
      async (route) => {
        try {
          await route.fulfill({ json: linkedSetupFacts });
        } catch (error) {
          // A page that unroutes while this request is in flight takes the
          // page's interceptor off, and Playwright then falls the request back
          // to the next handler on the server (Route.removeHandler). This
          // answer arrives at a route that was already handled and is refused
          // (#5932). `unrouteAll({ behavior: 'ignoreErrors' })` only silences
          // the page's own handlers, not this context one, so it cannot cover
          // it (tried: 20 of 20 still failed). The test is over by then, so
          // there is nothing left to answer. The message is Playwright 1.65.1's
          // wording (pinned); a bump that rewords it brings back the failure
          // route-teardown.spec.ts guards against.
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
