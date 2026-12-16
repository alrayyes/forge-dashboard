// Hiding one pull request from its row (#841): what the page does around the
// request. A failure is kept under the pull request's key and spoken, the
// dialog that shows it is closed, and the board is redrawn when nothing was
// hidden, so the row comes back as it was.
import { prKey } from '../../data/pull-key.js';
import type { PullRequestItem } from '../../data/wire.js';
import type { OpenDialog } from './hidden-pulls.svelte.js';

export type HideRowPage = {
  hidden: {
    hide: (
      item: PullRequestItem,
      days: number | undefined,
      dialog: OpenDialog,
    ) => Promise<boolean>;
  };
  // The key of the pull request the details dialog shows, if it is open.
  dialogKey: () => string | null | undefined;
  // Where a failure is kept for the row, by pull request key.
  failures: Record<string, string>;
  announce: (message: string) => void;
  close: () => Promise<unknown> | undefined;
  redraw: () => void;
};

export function hideRow(page: HideRowPage) {
  return async (item: PullRequestItem, days?: number) => {
    const key = prKey(item);
    const hid = await page.hidden.hide(item, days, {
      holds: () => page.dialogKey() === key,
      fail: (message) => {
        page.failures[key] = message;
        page.announce(message);
      },
      close: page.close,
    });
    if (!hid) page.redraw();
  };
}
