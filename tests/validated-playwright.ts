// What a spec gets when it imports '@playwright/test': tsconfig.json maps that
// name here, so Playwright's own test plus a check that every mocked /api/
// response matches api/openapi.yaml (tests/mock-spec/guard.ts). The real
// package is reached as playwright/test, since the name resolves back to this
// file.
import path from 'node:path';
import { test as base } from 'playwright/test';
import {
  failureMessage,
  finishTest,
  freshProblems,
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
      if (process.env.MOCK_SPEC_RECORD && process.env.CI) {
        throw new Error(
          'MOCK_SPEC_RECORD turns the mock check off; it is not for CI.',
        );
      }
      guardContext(context);
      startTest();
      await use(undefined);
      const { problems, checked, errors } = finishTest();
      const file = path.relative(root, testInfo.file);
      const fresh = freshProblems(problems, loadBaseline()[file]);
      for (const p of problems) {
        testInfo.annotations.push({ type: 'mock-spec', description: p.key });
        testInfo.annotations.push({
          type: 'mock-spec-detail',
          description: `${p.key}: ${p.detail}`,
        });
      }
      testInfo.annotations.push({
        type: 'mock-spec-checked',
        description: String(checked),
      });
      if (errors > 0) {
        testInfo.annotations.push({
          type: 'mock-spec-error',
          description: `${errors} response(s) left unchecked`,
        });
      }
      // MOCK_SPEC_RECORD lets scripts/mock-spec-baseline.ts see every
      // mismatch instead of failing on the first.
      if (process.env.MOCK_SPEC_RECORD) return;
      if (fresh.length > 0) throw new Error(failureMessage(fresh));
    },
    { auto: true },
  ],
});
