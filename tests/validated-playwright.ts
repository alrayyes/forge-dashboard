// What a spec gets when it imports '@playwright/test': tsconfig.json maps that
// name here, so Playwright's own test plus a check that every mocked /api/
// response matches api/openapi.yaml (tests/mock-spec/guard.ts). The real
// package is reached as playwright/test, since the name resolves back to this
// file.
import path from 'node:path';
import { test as base } from 'playwright/test';
import {
  finishTest,
  guardContext,
  loadBaseline,
  startTest,
} from './mock-spec/guard';

export * from 'playwright/test';

const root = path.join(__dirname, '..');

export const test = base.extend<{ mockSpecGuard: undefined }>({
  context: async ({ context }, use) => {
    guardContext(context);
    await use(context);
  },
  browser: [
    async ({ browser }, use) => {
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (options) => {
        const context = await newContext(options);
        guardContext(context);
        return context;
      };
      await use(browser);
    },
    { scope: 'worker' },
  ],
  mockSpecGuard: [
    async ({ context }, use, testInfo) => {
      guardContext(context);
      startTest();
      await use(undefined);
      const { violations, checked } = finishTest();
      const file = path.relative(root, testInfo.file);
      const allowed = new Set(loadBaseline()[file] ?? []);
      const fresh = violations.filter((v) => !allowed.has(v.key));
      for (const v of violations) {
        testInfo.annotations.push({ type: 'mock-spec', description: v.key });
        testInfo.annotations.push({
          type: 'mock-spec-detail',
          description: `${v.key}: ${v.detail}`,
        });
      }
      testInfo.annotations.push({
        type: 'mock-spec-checked',
        description: String(checked),
      });
      if (process.env.MOCK_SPEC_RECORD) {
        // Used by scripts/mock-spec-baseline.ts to write the baseline.
        return;
      }
      if (fresh.length > 0) {
        const lines = [...new Map(fresh.map((v) => [v.key, v])).values()].map(
          (v) => `  ${v.key}\n    ${v.detail}`,
        );
        throw new Error(
          `A mock does not match api/openapi.yaml:\n${lines.join('\n')}\n` +
            'Fix the mock, or the spec if the API is meant to change.',
        );
      }
    },
    { auto: true },
  ],
});
