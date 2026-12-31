import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  checkFulfill,
  failureMessage,
  finishTest,
  freshProblems,
  startTest,
} from '../tests/mock-spec/guard';
import { type Baseline, collect, merge, stale } from './mock-spec-baseline';

const root = path.join(import.meta.dir, '..');

describe('baseline update', () => {
  const report = {
    suites: [
      {
        suites: [
          {
            specs: [
              {
                file: 'a.spec.ts',
                tests: [
                  {
                    annotations: [
                      { type: 'mock-spec', description: 'GET /x 200 schema' },
                      { type: 'mock-spec-checked', description: '3' },
                    ],
                  },
                  {
                    annotations: [
                      { type: 'mock-spec', description: 'GET /x 200 schema' },
                    ],
                  },
                ],
              },
              { file: 'b.spec.ts', tests: [{ annotations: [] }] },
            ],
          },
        ],
      },
    ],
  };

  test('collects each violation once per spec file it ran', () => {
    const { ran, found } = collect(report);
    expect([...ran].sort((a, b) => a.localeCompare(b))).toEqual([
      'tests/a.spec.ts',
      'tests/b.spec.ts',
    ]);
    expect(merge({}, found, ran)).toEqual({
      'tests/a.spec.ts': ['GET /x 200 schema'],
    });
  });

  test('drops an entry a fixed mock no longer produces, keeps unseen files', () => {
    const old: Baseline = {
      'tests/b.spec.ts': ['GET /gone 200 schema'],
      'tests/c.spec.ts': ['GET /kept 200 schema'],
    };
    const { ran, found } = collect(report);
    expect(merge(old, found, ran)['tests/b.spec.ts']).toBeUndefined();
    expect(merge(old, found, ran)['tests/c.spec.ts']).toEqual([
      'GET /kept 200 schema',
    ]);
  });
});

describe('merge and deleted specs', () => {
  test('drops the entries of a spec file that no longer exists', () => {
    const old: Baseline = {
      'tests/c.spec.ts': ['GET /kept 200 schema'],
      'tests/gone.spec.ts': ['GET /old 200 schema'],
    };
    const next = merge(old, {}, new Set(), (f) => f !== 'tests/gone.spec.ts');
    expect(next['tests/gone.spec.ts']).toBeUndefined();
    expect(next['tests/c.spec.ts']).toEqual(['GET /kept 200 schema']);
  });
});

describe('stale entries', () => {
  test('lists an entry a spec that ran no longer produces', () => {
    const ran = new Set(['tests/a.spec.ts', 'tests/b.spec.ts']);
    const old: Baseline = {
      'tests/a.spec.ts': [
        'GET /x 200 schema /a type',
        'GET /y 200 schema /b type',
      ],
      'tests/c.spec.ts': ['GET /z 200 schema /c type'],
    };
    const found: Baseline = {
      'tests/a.spec.ts': ['GET /x 200 schema /a type'],
    };
    expect(stale(old, found, ran)).toEqual([
      'tests/a.spec.ts: GET /y 200 schema /b type',
    ]);
  });
});

describe('the guard', () => {
  const route = (url: string, method = 'GET') => ({
    request: () => ({ method: () => method, url: () => url }),
  });
  const wrongVersion = { version: 123 };

  test('a wrong body is a fresh problem and fails with the operation named', async () => {
    startTest();
    await checkFulfill(route('http://h/api/version'), { json: wrongVersion });
    const { problems } = finishTest();
    const fresh = freshProblems(problems, []);
    expect(fresh.length).toBeGreaterThan(0);
    expect(failureMessage(fresh)).toContain('GET /api/version 200 schema');
  });

  test('a baselined problem passes and any other on that operation fails', async () => {
    startTest();
    await checkFulfill(route('http://h/api/version'), { json: wrongVersion });
    const { problems } = finishTest();
    const allowedKey = 'GET /api/version 200 schema /apiVersion required';
    // Only the listed problem is allowed: the wrong type of `version` is new.
    expect(freshProblems(problems, [allowedKey]).map((p) => p.key)).toEqual([
      'GET /api/version 200 schema /version type',
    ]);
    // Everything it produced listed: nothing is fresh.
    expect(
      freshProblems(
        problems,
        problems.map((p) => p.key),
      ),
    ).toEqual([]);
  });

  test('a correct body, an image and a 5xx leave nothing to report', async () => {
    startTest();
    await checkFulfill(route('http://h/api/version'), {
      json: { apiVersion: 'v1', supportedVersions: ['v1'], version: '1' },
    });
    await checkFulfill(route('http://h/api/v1/images'), {
      status: 500,
      body: 'down',
    });
    expect(finishTest().problems).toEqual([]);
  });
});

describe.each(['mock-spec-baseline.json', 'mock-spec-component-baseline.json'])(
  'the committed %s',
  (name) => {
    const baseline: Baseline = JSON.parse(
      readFileSync(path.join(root, 'tests', name), 'utf8'),
    );

    test('lists only files that exist, sorted and without repeats', () => {
      expect(Object.keys(baseline)).toEqual(
        Object.keys(baseline).sort((a, b) => a.localeCompare(b)),
      );
      for (const [file, keys] of Object.entries(baseline)) {
        expect(existsSync(path.join(root, file))).toBe(true);
        expect(keys).toEqual(
          [...new Set(keys)].sort((a, b) => a.localeCompare(b)),
        );
      }
    });
  },
);

// vitest.setup.component.ts reports stale entries only when every test in a
// file passed, since a -t filter and a declared skip look the same to it. So a
// file with entries declares no skips, or they would never be reported.
const SKIP =
  /\b(?:test|it|describe)(?:\.\w+)*\.(?:skip|skipIf|runIf|todo)\b|\bskip\(|\bskip:\s*true/;

describe('the component baseline cannot go stale unseen', () => {
  test('the skip pattern sees each way to leave a test out', () => {
    for (const line of [
      "test.skip('x', () => {});",
      'test.runIf(specific)(',
      'describe.skipIf(ci)(',
      "it.concurrent.todo('x');",
      'context.skip();',
      "test('x', { skip: true }, () => {});",
    ]) {
      expect(SKIP.test(line)).toBe(true);
    }
    expect(SKIP.test("test.for([1])('x', () => {});")).toBe(false);
  });

  test('no file with baseline entries skips a test', () => {
    const listed: Baseline = JSON.parse(
      readFileSync(
        path.join(root, 'tests/mock-spec-component-baseline.json'),
        'utf8',
      ),
    );
    const offenders = Object.keys(listed).filter((f) =>
      SKIP.test(readFileSync(path.join(root, f), 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});

// from '…', require('…') and import('…'), in either kind of quote.
const BYPASS =
  /(?:\bfrom\s*|\brequire\(\s*|\bimport\(\s*)(['"])(?:playwright(?:-core)?(?:\/[\w./-]*)?|(?:\.{1,2}\/)+node_modules\/@playwright\/test[\w./-]*)\1/;

describe('the check cannot be bypassed', () => {
  test('the bypass pattern sees every way to import Playwright itself', () => {
    for (const line of [
      "import { chromium } from 'playwright';",
      'import { chromium } from "playwright-core";',
      "import { test } from 'playwright/test';",
      "const pw = require('playwright');",
      'const pw = await import("playwright-core");',
      "import { test } from '../node_modules/@playwright/test';",
    ]) {
      expect(BYPASS.test(line)).toBe(true);
    }
    expect(BYPASS.test("import { test } from '@playwright/test';")).toBe(false);
  });

  test('@playwright/test and playwright are pinned to the same version', () => {
    const dev = JSON.parse(
      readFileSync(path.join(root, 'package.json'), 'utf8'),
    ).devDependencies;
    expect(dev.playwright).toBe(dev['@playwright/test']);
  });

  test('no file under tests/ reaches Playwright around the alias', () => {
    const offenders = readdirSync(path.join(root, 'tests'), {
      recursive: true,
    })
      .map(String)
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => !f.startsWith('mock-spec/'))
      .filter((f) => f !== 'validated-playwright.ts')
      .filter((f) =>
        BYPASS.test(readFileSync(path.join(root, 'tests', f), 'utf8')),
      );
    expect(offenders).toEqual([]);
  });

  test('tsconfig maps @playwright/test to the validating wrapper', () => {
    const tsconfig = JSON.parse(
      readFileSync(path.join(root, 'tsconfig.json'), 'utf8'),
    );
    expect(tsconfig.compilerOptions.paths['@playwright/test']).toEqual([
      './tests/validated-playwright.ts',
    ]);
  });
});
