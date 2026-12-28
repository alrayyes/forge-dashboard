/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { withoutMigrationFooter } from './release-notes';

const line =
  'Released on GitLab as [demo/project 1.2.3] on 2026-01-02 by @demo-a.';

describe('the GitLab migration footer', () => {
  test('is cut with the rule before it', () => {
    expect(withoutMigrationFooter(`Notes.\n\n---\n\n${line}`)).toBe('Notes.');
  });

  test('is cut from CRLF text with trailing blank lines', () => {
    expect(withoutMigrationFooter(`Notes.\r\n\r\n---\r\n${line}\r\n\r\n`)).toBe(
      'Notes.',
    );
  });

  test('leaves nothing when it is all there is', () => {
    expect(withoutMigrationFooter(`---\n${line}`)).toBe('');
  });

  test.each([
    ['there is no rule', `Notes.\n\n${line}`],
    ['text follows it', `Notes.\n\n---\n${line}\nMore.`],
    [
      'the wording differs',
      `Notes.\n\n---\n${line.replace('GitLab', 'Gitea')}`,
    ],
    [
      'the date is not a date',
      `Notes.\n\n---\n${line.replace('2026-01-02', 'today')}`,
    ],
    ['the full stop is missing', `Notes.\n\n---\n${line.slice(0, -1)}`],
    ['more shares its line', `Notes.\n\n---\nAlso ${line}`],
  ])('stays when %s', (_, notes) => {
    expect(withoutMigrationFooter(notes)).toBe(notes);
  });
});
