// An accepted Enable or Cancel auto-merge (#6428), drawn at once. The board
// re-read that follows is a forced fetch from the forges and can take seconds,
// and one answered inside the server's cooldown repeats the old snapshot.
import type { AllowedAction } from '#lib/data/allowed-actions.js';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';

function impose(item: PullRequestItem, on: boolean) {
  const [from, to] = on
    ? (['auto_merge', 'cancel_auto_merge'] as const)
    : (['cancel_auto_merge', 'auto_merge'] as const);
  item.autoMergeEnabled = on;
  item.allowedActions = item.allowedActions?.map(
    (a: AllowedAction): AllowedAction =>
      a.action === from ? { ...a, action: to } : a,
  );
  if (on) return;
  delete item.autoMerge;
  delete item.autoMergeHeldBy;
}

export function createAutoMergeChoice(page: {
  /** When the server built the snapshot on the page. */
  generatedAt: () => string | null;
  /** The lists on the page that hold a copy of the rows. */
  lists: () => PullRequestItem[][];
  /** Draws the rows and the open dialog again. */
  redraw: () => void;
}) {
  // By pull request: what was accepted, and the newest moment a snapshot can
  // carry and still be from before it.
  const choices: Record<string, { on: boolean; until: number }> = {};

  function accept(item: PullRequestItem, on: boolean, answer: Response) {
    const key = prKey(item);
    // The Date header drops the milliseconds.
    const answered = Date.parse(answer.headers.get('Date') ?? '') + 999;
    const shown = Date.parse(page.generatedAt() ?? '');
    choices[key] = { on, until: Math.max(answered || 0, shown || 0) };
    impose(item, on);
    for (const list of page.lists())
      for (const p of list) if (prKey(p) === key) impose(p, on);
    page.redraw();
  }

  function withChoices(
    pulls: PullRequestItem[],
    generatedAt: string,
  ): PullRequestItem[] {
    return pulls.map((p) => {
      const key = prKey(p);
      const choice = choices[key];
      if (!choice) return p;
      if (Date.parse(generatedAt) > choice.until) {
        delete choices[key];
        return p;
      }
      const next = { ...p };
      impose(next, choice.on);
      return next;
    });
  }

  return { accept, withChoices };
}
