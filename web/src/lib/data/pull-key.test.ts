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
});
