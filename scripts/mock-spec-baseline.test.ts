import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { type Baseline, collect, merge } from './mock-spec-baseline';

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

describe('the committed baseline', () => {
  const baseline: Baseline = JSON.parse(
    readFileSync(path.join(root, 'tests', 'mock-spec-baseline.json'), 'utf8'),
  );

  test('lists only specs that exist, sorted and without repeats', () => {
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
});

describe('the check cannot be bypassed', () => {
  test('no file under tests/ reaches Playwright around the alias', () => {
    const offenders = readdirSync(path.join(root, 'tests'), {
      recursive: true,
    })
      .map(String)
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => !f.startsWith('mock-spec/'))
      .filter((f) => f !== 'validated-playwright.ts')
      .filter((f) =>
        /from '(?:playwright(?:-core)?(?:\/test)?|[./]*\/?node_modules\/@playwright\/test)'/.test(
          readFileSync(path.join(root, 'tests', f), 'utf8'),
        ),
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
