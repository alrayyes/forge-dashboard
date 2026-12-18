import { describe, expect, test } from 'bun:test';
import { domSafeId, prKey, sameAddress } from './pull-key.js';

const pr = { forge: 'github', repo: 'o/Repo', number: 7 };

describe('pull request keys', () => {
  test('an address matches whatever the case of the repository', () => {
    expect(sameAddress({ ...pr, repo: 'O/repo' }, pr)).toBe(true);
    expect(sameAddress({ ...pr, repo: 'o/other' }, pr)).toBe(false);
    expect(sameAddress({ ...pr, number: 8 }, pr)).toBe(false);
    expect(sameAddress({ ...pr, forge: 'forgejo' }, pr)).toBe(false);
  });

  test('a key names forge, repository and number, and has a DOM-safe form', () => {
    expect(prKey(pr)).toBe('github:o/Repo#7');
    expect(domSafeId(prKey(pr))).toBe('github-o-Repo-7');
  });

  // A shared id points a locked button's aria-describedby at another pull
  // request's reason, and focus at another row's button.
  test('different keys never share a DOM-safe form', () => {
    const repos = [
      'o/r.js',
      'o/r-js',
      'o/r_js',
      'a-b/c',
      'a/b-c',
      'a/b.c',
      'a/b_hc',
      'a/b__c',
      'a/b c',
      'a/b_x20_c',
    ];
    const ids = repos.map((repo) => domSafeId(prKey({ ...pr, repo })));
    expect(new Set(ids).size).toBe(repos.length);
    for (const id of ids) expect(id).toMatch(/^[a-zA-Z0-9_-]+$/);
  });
});
