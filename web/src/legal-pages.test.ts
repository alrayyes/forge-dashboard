/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The disclaimer and privacy pages are static prose, so what they claim is
// checked in their source.
// https://github.com/alrayyes/forge-dashboard/issues/6165

const page = (name: string) =>
  readFileSync(
    join(import.meta.dir, 'routes/(app)', name, '+page.svelte'),
    'utf8',
  )
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ');

describe.each(['disclaimer', 'privacy'])('the %s page', (name) => {
  test('does not call the app read-only', () => {
    expect(page(name)).not.toMatch(/read-only|doesn't modify anything/i);
  });

  test('says which buttons change a repository', () => {
    expect(page(name)).toContain('only when you press a button');
    for (const action of [
      'merge',
      'update',
      'rerun',
      'auto-merge',
      'close',
      'reopen',
      'comment',
    ])
      expect(page(name)).toContain(action);
  });
});

describe('the privacy page', () => {
  test('says the session cookie is Secure only over HTTPS', () => {
    expect(page('privacy')).toMatch(/Secure when you reach the app over HTTPS/);
  });

  test.each([
    'theme',
    'filter',
    'local storage',
    'session storage',
    'OAuth',
    'GitHub App',
    'passkey',
    'API token',
    'request log',
  ])('covers %s', (subject) => {
    expect(page('privacy').toLowerCase()).toContain(subject.toLowerCase());
  });
});
