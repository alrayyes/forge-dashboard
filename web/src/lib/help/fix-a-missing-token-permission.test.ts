/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { replacementsFor, USER_DOCS } from './docs-list';

// "Fix a missing token permission" quotes the fallback sentence a refused
// action shows. It is read from the code that sends and draws it, so a wording
// change fails here until the page says the same.
const SLUG = 'fix-a-missing-token-permission';
const root = join(import.meta.dir, '..', '..', '..', '..');
const flat = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8').replace(
  /\s+/g,
  ' ',
);
const source = (path: string) => readFileSync(join(root, path), 'utf8');

describe('the Fix a missing token permission page', () => {
  test('is a page of the merge group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('merge');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('quotes the fallback the server and the page both use', () => {
    const sentence =
      'Missing permission — reconnect the account or check the App permissions in Settings.';
    expect(source('internal/dashboard/action_refusal.go')).toContain(sentence);
    expect(source('web/src/lib/data/rate-limit.ts')).toContain(sentence);
    expect(flat).toContain(`\`${sentence}\``);
  });

  test('names the Update branch button and the Workflows permission', () => {
    const refusal = source('internal/dashboard/action_refusal.go');
    expect(refusal).toContain('The app needs the Workflows permission');
    expect(flat).toContain('Workflows permission');
    expect(source('web/src/lib/feedback.ts')).toContain('Update branch');
    expect(flat).toContain('**Update branch**');
  });
});
