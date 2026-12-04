import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { smokeTagged } from './smoke-tags';

// `./tests/run-local.sh --grep @smoke` is the quick check of a build. The set
// is three journeys on purpose: widening it makes the quick check slow, so a
// new tag has to change this list in the same commit.
const tests = path.resolve(import.meta.dir, '../tests');

test('a tag in an array is found', () => {
  expect(
    smokeTagged(`test('a', { tag: ['@smoke', '@x'] }, async () => {});`),
  ).toEqual(['a']);
});

test('a tag on a describe is found', () => {
  expect(
    smokeTagged(`test.describe('group', { tag: '@smoke' }, () => {});`),
  ).toEqual(['group']);
});

test('a test without the tag is not found', () => {
  expect(smokeTagged(`test('a', { tag: '@slow' }, async () => {});`)).toEqual(
    [],
  );
});

test('exactly the three core journeys carry @smoke', () => {
  const found: string[] = [];
  for (const file of readdirSync(tests).filter((f) => f.endsWith('.spec.ts'))) {
    const source = readFileSync(path.join(tests, file), 'utf8');
    for (const title of smokeTagged(source)) found.push(`${file}: ${title}`);
  }
  expect(found.sort((a, b) => a.localeCompare(b))).toEqual([
    'auth-single-user.spec.ts: an unauthenticated visitor is redirected to the login page',
    'auth-single-user.spec.ts: log out, then log back in with the same passkey',
    'dashboard.spec.ts: renders the board and answers real data from /api/v1/dashboard',
  ]);
});
