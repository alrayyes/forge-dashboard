/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { groupChoices, sortChoices } from './filters';

// Which sort and grouping options say something about the rows in view. One
// that would not is drawn disabled (#6171).

describe('groupChoices', () => {
  const row = (forge: string, repo: string) => ({ forge, repo });

  test('offers nothing for one row, none, or one repo', () => {
    expect(groupChoices([])).toEqual({ repo: false, forge: false });
    expect(groupChoices([row('github', 'a/b')])).toEqual({
      repo: false,
      forge: false,
    });
    expect(groupChoices([row('github', 'a/b'), row('github', 'a/b')])).toEqual({
      repo: false,
      forge: false,
    });
  });

  test('offers repository for two repos on one forge', () => {
    expect(groupChoices([row('github', 'a/b'), row('github', 'a/c')])).toEqual({
      repo: true,
      forge: false,
    });
  });

  test('a repo name on two forges is two repos, and two forges', () => {
    expect(groupChoices([row('github', 'a/b'), row('forgejo', 'a/b')])).toEqual(
      {
        repo: true,
        forge: true,
      },
    );
  });
});

describe('sortChoices', () => {
  test('Repository needs two repos', () => {
    expect(sortChoices(1)).toEqual({ repo: false });
    expect(sortChoices(2)).toEqual({ repo: true });
  });
});
