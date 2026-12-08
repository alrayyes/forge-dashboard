import { describe, expect, test } from 'bun:test';
import type { IssueDialogItem, PullRequestItem } from '#lib/data/wire.js';
import {
  addressFocus,
  attributesSignature,
  labelsOf,
  noOutgoing,
  reopenButtonId,
} from './dialog-values.js';

const issue = { labels: [{ name: 'bug' }] } as unknown as IssueDialogItem;

describe('details dialog values', () => {
  test('ids made from a pull request key', () => {
    expect(reopenButtonId('github:o/r#1')).toBe('dlg-reopen-github-o-r-1');
    expect(
      addressFocus({
        forge: 'github',
        repo: 'o/r',
        number: 1,
      } as PullRequestItem),
    ).toBe('details-trigger-github-o-r-1');
  });

  test('no outgoing references is a new empty set each time', () => {
    expect(noOutgoing()).toEqual({ closes: [], refs: [], mentions: [] });
    expect(noOutgoing()).not.toBe(noOutgoing());
  });

  test('the signature follows the labels and the linked pull requests', () => {
    const before = attributesSignature(issue, noOutgoing());
    expect(attributesSignature({ ...issue }, noOutgoing())).toBe(before);
    expect(
      attributesSignature({ ...issue, labels: [] }, noOutgoing()),
    ).not.toBe(before);
    expect(
      attributesSignature(
        { ...issue, linkedPullRequests: [] } as IssueDialogItem,
        noOutgoing(),
      ),
    ).not.toBe(before);
  });

  test('labels alone, absent ones read as none', () => {
    expect(labelsOf(issue)).toBe('[{"name":"bug"}]');
    expect(labelsOf({} as IssueDialogItem)).toBe('[]');
  });
});
