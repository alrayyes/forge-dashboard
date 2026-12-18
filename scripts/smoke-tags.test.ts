import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { specTests } from './smoke-tags';

// @smoke is the real-stack set: the specs that mock nothing, so a pass means
// the page and the real server agree, plus three core journeys from specs that
// also mock.
const testsDir = path.join(import.meta.dir, '..', 'tests');
// A spec that imports the mock helper mocks too, though its text has no route call.
const mocks =
  /\.(route|routeFromHAR|routeWebSocket)\(|from '\.\/stable-rows-helper'/;

const coreJourneys = [
  'auth-single-user.spec.ts: an unauthenticated visitor is redirected to the login page',
  'auth-single-user.spec.ts: log out, then log back in with the same passkey',
  'dashboard.spec.ts: renders the board and answers real data from /api/v1/dashboard',
];

test('reads a tag on a test or on a describe around it', () => {
  expect(
    specTests(`
      test('a', { tag: ['@smoke', '@x'] }, async () => {});
      test.describe('g', { tag: '@smoke' }, () => {
        for (const n of [1]) test(\`b \${n}\`, async () => {});
      });
      test('c', { tag: '@slow' }, async () => { test.skip(true, 'why'); });
    `),
  ).toEqual([
    { title: 'a', smoke: true },
    { title: 'b ${n}', smoke: true },
    { title: 'c', smoke: false },
  ]);
});

test('@smoke is every test of an unmocked spec plus the core journeys', () => {
  const untagged: string[] = [];
  const others: string[] = [];
  for (const file of readdirSync(testsDir).sort()) {
    if (!file.endsWith('.spec.ts')) continue;
    const source = readFileSync(path.join(testsDir, file), 'utf8');
    const unmocked = !mocks.test(source);
    // A spec that mocks can only hold a smoke test if "@smoke" is in its text
    // (the rules read it as a literal), so skip parsing the rest. Parsing all
    // of them took over 5 s in a loaded full run (#7451).
    if (!unmocked && !source.includes('@smoke')) continue;
    for (const { title, smoke } of specTests(source)) {
      if (unmocked && !smoke) untagged.push(`${file}: ${title}`);
      if (!unmocked && smoke) others.push(`${file}: ${title}`);
    }
  }
  expect(untagged).toEqual([]);
  expect(others).toEqual(coreJourneys);
});
