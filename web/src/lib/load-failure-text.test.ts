import { describe, expect, test } from 'bun:test';
import { loadFailureText } from './load-failure-text';

describe('loadFailureText', () => {
  test('is plain text with the error, forge, repository, branch and version', () => {
    expect(
      loadFailureText({
        error:
          "Couldn't load the pipeline jobs for o/r: github: GET /repos/o/r/commits: Not Found",
        forge: 'GitHub',
        repository: 'o/r',
        branch: 'main',
        version: '16.17.0',
      }),
    ).toBe(
      [
        "Couldn't load the pipeline jobs for o/r: github: GET /repos/o/r/commits: Not Found",
        'Forge: GitHub',
        'Repository: o/r',
        'Branch: main',
        'App version: 16.17.0',
      ].join('\n'),
    );
  });

  test('names a pull request where there is no branch, and leaves out what is unknown', () => {
    expect(
      loadFailureText({
        error: 'Could not load the details.',
        forge: 'Forgejo',
        repository: 'o/r',
        pullRequest: 12,
      }),
    ).toBe(
      [
        'Could not load the details.',
        'Forge: Forgejo',
        'Repository: o/r',
        'Pull request: #12',
      ].join('\n'),
    );
    expect(loadFailureText({ error: 'The read failed.' })).toBe(
      'The read failed.',
    );
  });

  test('never carries an instance address', () => {
    const text = loadFailureText({
      error:
        'Get "https://git.example.com:3000/api/v1/repos/o/r": dial tcp 10.0.0.5:3000: refused, see http://10.0.0.5/x',
      repository: 'o/r',
    });
    expect(text).not.toContain('git.example.com');
    expect(text).not.toContain('http');
    expect(text).toContain('[address]');
  });
});
