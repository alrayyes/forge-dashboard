/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveSlug } from '#lib/help/docs-list.js';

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

  test('does not claim every change needs a button press', () => {
    expect(page(name)).not.toMatch(/only when you press/i);
  });

  test('says what the app changes without a press', () => {
    expect(page(name)).toMatch(/creates and edits its webhooks/);
    expect(page(name)).toContain('rebase bots');
  });

  test('says which buttons change a repository', () => {
    for (const action of [
      'merge',
      'update',
      'rerun',
      'cancel a run',
      'recreate',
      'auto-merge',
      'close',
      'reopen',
      'comment',
    ])
      expect(page(name)).toContain(action);
  });
});

// The licence opens on a page of the board, so neither page sends a reader to
// a code host, and Privacy points into Help for the webhook credentials.
// https://github.com/alrayyes/forge-dashboard/issues/6659
describe('the licence link', () => {
  const raw = (...parts: string[]) =>
    readFileSync(join(import.meta.dir, ...parts), 'utf8');

  test('on the disclaimer page opens the licence page, not github.com', () => {
    const source = raw('routes/(app)/disclaimer', '+page.svelte');
    expect(source).not.toContain('github.com');
    expect(source).toMatch(/<a\s+href="\/licence\.html"[^>]*>\s*AGPL-3\.0/);
  });

  test('the licence page is a text page that shows the shipped licence', () => {
    const source = raw('routes/(app)/licence', '+page.svelte');
    expect(source).toContain('import TextPage');
    expect(source).toContain('from "virtual:licence"');
    expect(source).not.toContain('github.com');
  });
});

describe('the privacy page webhook link', () => {
  const source = readFileSync(
    join(import.meta.dir, 'routes/(app)/privacy/+page.svelte'),
    'utf8',
  );
  const href = source.match(/href="(\/help\/[^"]+)"/)?.[1];

  test('points into Help, not at a file on a code host', () => {
    expect(href).toBeDefined();
    expect(source).not.toContain('github.com');
  });

  test('names a Help page that exists', () => {
    expect(resolveSlug(href?.replace('/help/', '') ?? '')?.kind).toBe('doc');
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
