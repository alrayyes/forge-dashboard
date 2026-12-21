import { describe, expect, test } from 'bun:test';
import { loadFailureText } from './load-failure-text';

describe('loadFailureText', () => {
  test('ends with the time the failure was shown, as a UTC instant (#7470)', () => {
    expect(
      loadFailureText({
        error: 'Not Found',
        version: '16.17.0',
        at: new Date('2026-12-15T10:11:12.345Z'),
      }),
    ).toBe(
      [
        'Not Found',
        'App version: 16.17.0',
        'Time: 2026-12-15T10:11:12.345Z',
      ].join('\n'),
    );
  });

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

  test.each([
    [
      'Get "https://git.example.com:3000/api/v1/repos/o/r": dial tcp 10.0.0.5:3000: refused, see http://10.0.0.5/x',
      'Get "[address]": dial tcp [address]: refused, see [address]',
    ],
    [
      'dial tcp 10.0.0.5:3000: connect: connection refused',
      'dial tcp [address]: connect: connection refused',
    ],
    [
      'lookup git.example.com on 127.0.0.53:53: no such host',
      'lookup [address] on [address]: no such host',
    ],
    [
      'lookup forgejo on 127.0.0.53:53: no such host',
      'lookup [address] on [address]: no such host',
    ],
    [
      'dial tcp [2001:db8::1]:3000: i/o timeout',
      'dial tcp [address]: i/o timeout',
    ],
    ['dial tcp ::1: refused', 'dial tcp [address]: refused'],
    ['dial tcp 2001:db8:0:0:0:0:0:1: refused', 'dial tcp [address]: refused'],
    ['Get forgejo:3000: refused', 'Get [address]: refused'],
    ['git.example.com: Not Found', '[address]: Not Found'],
  ])('never carries an instance address: %s', (error, expected) => {
    expect(loadFailureText({ error })).toBe(expected);
  });

  test('leaves the words, paths and times around an address alone', () => {
    const error =
      'github: GET /repos/o/r/commits: Not Found at 12:04:16 (status 404)';
    expect(loadFailureText({ error })).toBe(error);
  });

  test('scrubs an email and every extra fact line, and puts the facts after the error', () => {
    expect(
      loadFailureText({
        error: 'x',
        forge: 'GitHub',
        facts: [
          'Mail ops@example.com about https://git.example.com/a',
          'Plain',
        ],
      }),
    ).toBe('x\nMail [address] about [address]\nPlain\nForge: GitHub');
  });
});

test('a Time line a caller wrote itself is not repeated by the shown time (#8173)', () => {
  const text = loadFailureText({
    error: 'Error 500',
    exact: ['Time: 2026-12-15T10:11:12.000Z'],
    version: '1.2.3',
    at: new Date('2026-12-15T10:11:12.004Z'),
  });
  expect(text.split('\n').filter((l) => l.startsWith('Time:'))).toEqual([
    'Time: 2026-12-15T10:11:12.000Z',
  ]);
});
