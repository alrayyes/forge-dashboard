// One forge's entry in a mocked `forges` list, with `capabilities` filled in.
//
// A spec that mocks /api/v1/dashboard or the Main branches page builds each
// forge entry here instead of writing it by hand, so a field the schema makes
// required (api/openapi.yaml, ForgeHealth) is added in one place. The
// capabilities come from tests/generated/forge-capabilities.json, which a Go
// test builds from the server's own table and fails on when the table changes
// and the file isn't regenerated.
import { expect, type Page } from '@playwright/test';
import table from './generated/forge-capabilities.json';

export type Forge = keyof typeof table.forges;

type ForgeHealthOverrides = Record<string, unknown>;

// A spec states a forge's budgets with `graphqlBudget` and `restBudget`, the
// numbers only, and the helper builds the `rateLimits` list from them. A spec
// that wants the list exactly as written gives `rateLimits` itself.
const budgetsOf = (over: ForgeHealthOverrides) =>
  (
    [
      ['graphql', over.graphqlBudget],
      ['rest', over.restBudget],
    ] as const
  )
    .filter(([, limit]) => !!limit)
    .map(([name, limit]) => ({ name, ...(limit as object) }));

// The help link the server puts on each budget (RateLimitBudgets). Forgejo has
// none.
const HELP_URLS: Partial<Record<Forge, string>> = {
  github:
    'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api',
};

// An up forge with one repository. `over` replaces any field, including
// `capabilities` as a whole, for a spec that states exactly what was answered.
// Budgets built here then carry only the `helpUrl` the spec gives.
export const forgeHealth = (forge: Forge, over: ForgeHealthOverrides = {}) => {
  const { graphqlBudget: _g, restBudget: _r, helpUrl, ...rest } = over;
  const help =
    helpUrl ?? ('capabilities' in over ? undefined : HELP_URLS[forge]);
  const health = {
    forge,
    reachable: true,
    repoCount: 1,
    capabilities: { ...table.forges[forge] },
    ...rest,
  };
  const rateLimits = budgetsOf(over);
  // A spec says a forge has no limit with `rateLimitKind: 'unlimited'`.
  if (!('rateLimitKind' in over)) {
    Object.assign(health, {
      rateLimitKind:
        rateLimits.length > 0 ||
        (Array.isArray(over.rateLimits) && over.rateLimits.length > 0)
          ? 'limited'
          : 'unreported',
    });
  }
  return rateLimits.length > 0 && !('rateLimits' in over)
    ? {
        ...health,
        rateLimits: rateLimits.map((b) => ({
          ...b,
          ...(help ? { helpUrl: help } : {}),
        })),
      }
    : health;
};

// Opens the details of the live status in the card header and returns the
// dialog, which says what the rate limit banner used to (#6350).
export async function openForgeStatus(page: Page) {
  await page.locator('.live-status-button').click();
  const dialog = page.getByRole('dialog', { name: 'Forge status' });
  await expect(dialog).toBeVisible();
  return dialog;
}
