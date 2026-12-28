// Chromium keeps a granted permission for the whole browser context, so one test
// file's grant reached the next and changed which clipboard call a Copy button
// ended in. The two tests run in this order: the first grants, the second must
// not see it.
import { describe, expect, test } from 'vitest';
import { commands } from 'vitest/browser';

const state = async (name: string) =>
  (await navigator.permissions.query({ name: name as PermissionName })).state;

describe('the clipboard permission', () => {
  test('is granted to a test that asks for it', async () => {
    await commands.allowClipboard();

    expect(await state('clipboard-read')).toBe('granted');
  });

  test('does not carry over to the next test', async () => {
    expect(await state('clipboard-read')).toBe('prompt');
  });
});
