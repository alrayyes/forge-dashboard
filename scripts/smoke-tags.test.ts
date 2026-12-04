import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// `playwright test --grep @smoke` is the quick check of a build. The set is
// three journeys on purpose: widening it makes the quick check slow, so a new
// tag has to change this list in the same commit.
const tests = path.resolve(import.meta.dir, '../tests');
const tagged = /test\(\s*'([^']+)',\s*\{\s*tag: '@smoke',?\s*\}/g;

test('exactly the three core journeys carry @smoke', () => {
  const found: string[] = [];
  for (const file of readdirSync(tests).filter((f) => f.endsWith('.spec.ts'))) {
    const source = readFileSync(path.join(tests, file), 'utf8');
    for (const m of source.matchAll(tagged)) found.push(`${file}: ${m[1]}`);
  }
  expect(found.sort((a, b) => a.localeCompare(b))).toEqual([
    'auth-single-user.spec.ts: an unauthenticated visitor is redirected to the login page',
    'auth-single-user.spec.ts: log out, then log back in with the same passkey',
    'dashboard.spec.ts: renders the board and answers real data from /api/v1/dashboard',
  ]);
});
