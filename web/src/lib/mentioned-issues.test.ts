/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  type MentionedIssue,
  mentionDialogName,
  mentionPillTitle,
} from './mentioned-issues';

// The pill a pull request dialog draws for a ticket it mentions. The server
// reads the text and says whether the dashboard tracks the ticket; this only
// words the pill. The page wiring is mentioned-tickets.spec.ts.

const mention = (overrides: Partial<MentionedIssue> = {}): MentionedIssue => ({
  repo: 'alrayyes/app',
  number: 12,
  url: 'https://github.com/alrayyes/app/issues/12',
  pageUrl: '/issues.html?issue=github/alrayyes/app/12',
  state: 'unknown',
  tracked: true,
  ...overrides,
});

// #5089: not on the board, but its repository is tracked, so the pill opens
// the dialog and says so.
describe('mentionDialogName of an unlisted ticket', () => {
  test('says one of a tracked repository opens its details', () => {
    expect(
      mentionDialogName(mention({ tracked: false }), 'alrayyes/app', true),
    ).toBe('Mentions: #12, opens its details');
  });
});

describe('mentionDialogName', () => {
  test('leads with the relation and says where the pill goes', () => {
    expect(mentionDialogName(mention(), 'Alrayyes/App')).toBe(
      'Mentions: #12, opens the issue',
    );
    expect(
      mentionDialogName(
        mention({ repo: 'alrayyes/lib', tracked: false }),
        'alrayyes/app',
      ),
    ).toBe('Mentions: alrayyes/lib#12, opens on the forge');
  });
});

describe('mentionPillTitle', () => {
  test('is the title, then what the pill does', () => {
    expect(mentionPillTitle(mention({ title: 'Show titles' }))).toBe(
      'Show titles\nMentioned here, does not close it',
    );
  });

  test('is nothing without a title, as before', () => {
    expect(mentionPillTitle(mention())).toBeUndefined();
    expect(mentionPillTitle(mention({ title: ' ' }))).toBeUndefined();
  });
});
