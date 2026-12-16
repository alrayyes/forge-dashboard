/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { PullRequestItem } from '../../data/wire.js';
import type { OpenDialog } from './hidden-pulls.svelte';
import { hideRow } from './hide-row';

const item = { forge: 'github', repo: 'a/b', number: 7 } as PullRequestItem;

// A page whose hide request answers `hid`, and what it was told to do about
// the dialog while it ran.
function page(hid: boolean, dialogShowsIt: boolean) {
  const seen = {
    days: 'unset' as number | undefined | 'unset',
    failures: {} as Record<string, string>,
    announced: [] as string[],
    closed: 0,
    redraws: 0,
  };
  const hide = hideRow({
    hidden: {
      hide: async (_item, days, dialog: OpenDialog) => {
        seen.days = days;
        expect(dialog.holds()).toBe(dialogShowsIt);
        dialog.fail('could not hide');
        await dialog.close();
        return hid;
      },
    },
    dialogKey: () => (dialogShowsIt ? 'github:a/b#7' : 'github:a/b#8'),
    failures: seen.failures,
    announce: (m) => seen.announced.push(m),
    close: () => {
      seen.closed++;
      return undefined;
    },
    redraw: () => {
      seen.redraws++;
    },
  });
  return { hide, seen };
}

describe('hideRow', () => {
  test('passes the days it was given to the hide request', async () => {
    const { hide, seen } = page(true, true);
    await hide(item, 3);
    expect(seen.days).toBe(3);
  });

  test('keeps a failure under the pull request key', async () => {
    const { hide, seen } = page(false, true);
    await hide(item);
    expect(seen.failures['github:a/b#7']).toBe('could not hide');
  });

  test('announces a failure', async () => {
    const { hide, seen } = page(false, true);
    await hide(item);
    expect(seen.announced).toEqual(['could not hide']);
  });

  test('closes the dialog that shows the pull request', async () => {
    const { hide, seen } = page(true, true);
    await hide(item);
    expect(seen.closed).toBe(1);
  });

  test('redraws the board when the pull request was not hidden', async () => {
    const { hide, seen } = page(false, true);
    await hide(item);
    expect(seen.redraws).toBe(1);
  });

  test('leaves the board alone when the pull request was hidden', async () => {
    const { hide, seen } = page(true, true);
    await hide(item);
    expect(seen.redraws).toBe(0);
  });

  test('holds the dialog only while it shows this pull request', async () => {
    const { hide } = page(true, false);
    await hide(item);
  });
});
