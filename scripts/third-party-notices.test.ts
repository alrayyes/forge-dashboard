import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Forgejo's logo is CC BY-SA 4.0, so every copy of its drawing owes its author
// and licence a credit, in the source and in the third-party notices.

const ROOT = join(import.meta.dir, '..');
const NOTICES = join(ROOT, 'THIRD-PARTY-NOTICES.md');
// How the vendored path data begins.
const FORGEJO_LOGO = 'M16.7773 0c1.6018 0';

const copies = readdirSync(join(ROOT, 'web', 'src'), {
  recursive: true,
  encoding: 'utf8',
})
  .filter((name) => /\.(svelte|ts)$/.test(name))
  .map((name) => join('web', 'src', name))
  .filter((path) =>
    readFileSync(join(ROOT, path), 'utf8').includes(FORGEJO_LOGO),
  );

const notices = existsSync(NOTICES) ? readFileSync(NOTICES, 'utf8') : '';

test('the vendored Forgejo logo is found', () => {
  expect(copies.length).toBeGreaterThan(0);
});

test.each(copies)('%s credits the logo it vendors', (path) => {
  const source = readFileSync(join(ROOT, path), 'utf8');
  expect(source).toContain('Caesar Schinas');
  expect(source).toContain('CC BY-SA 4.0');
});

test.each(copies)('the notices list the copy in %s', (path) => {
  expect(notices).toContain(path);
});

test('the notices name the author and link the licence', () => {
  expect(notices).toContain('Caesar Schinas');
  expect(notices).toContain('https://creativecommons.org/licenses/by-sa/4.0/');
});
