// "Update all" on the Pull requests page (#3011). It picks the listed rows the
// server says can be brought up to date and updates each through the per-row
// Update branch, so it holds no rule of its own about what may update. Bot
// pull requests are listed on the Bots page, not here.

import { type AutoUpdate, pageSwitchLabel } from './auto-update';
import { type AllowedAction, findAction } from './data/allowed-actions';

export type UpdateRow = {
  allowedActions?: AllowedAction[];
  // A row the dashboard already keeps current on its own needs no update.
  autoUpdate?: AutoUpdate;
};

export type UpdatePlan<T extends UpdateRow> = {
  eligible: T[];
  // Rows listed, whether or not they can be updated.
  total: number;
};

type PlanOptions<T extends UpdateRow> = {
  // An update already asked for and waiting on the next snapshot.
  updating?: (item: T) => boolean;
  // A refusal locked this row's Update branch: the row shows a locked Retry
  // and no Update branch, so the count can't promise one (#5135).
  locked?: (item: T) => boolean;
  // The page draws no row controls for this row: its forge is out of budget,
  // can't be reached or is still starting. A count of rows with no button to
  // press would promise what the board doesn't show (#3971).
  controlsHidden?: (item: T) => boolean;
};

export function updateAllPlan<T extends UpdateRow>(
  items: readonly T[],
  { updating, locked, controlsHidden }: PlanOptions<T> = {},
): UpdatePlan<T> {
  const eligible = items.filter((item) => {
    const update = findAction(item, 'update_branch');
    return (
      update !== undefined &&
      !update.blocked &&
      !item.autoUpdate?.enabled &&
      !updating?.(item) &&
      !locked?.(item) &&
      !controlsHidden?.(item)
    );
  });
  return { eligible, total: items.length };
}

// The rows to update once the person has unticked some. When the plan is read
// again at confirm time, `current` drops a row that stopped being offered since
// the dialog opened, so the run never updates something the server now blocks.
export function chosenRows<T>(
  shown: readonly T[],
  left: ReadonlySet<string>,
  keyOf: (item: T) => string,
  current?: readonly T[],
): T[] {
  const stillReady = current && new Set(current.map(keyOf));
  return shown.filter((item) => {
    const key = keyOf(item);
    return !left.has(key) && (!stillReady || stillReady.has(key));
  });
}

// The control only earns its place when a listed row can be updated. A run in
// progress keeps it, so the progress count doesn't vanish mid-run.
export function showUpdateAll<T extends UpdateRow>(
  plan: UpdatePlan<T>,
  running: boolean,
): boolean {
  return plan.eligible.length > 0 || running;
}

export function updateAllLabel(count: number): string {
  // With no row to update, the press can only turn on the lasting setting, so
  // the button is named after it (#8930).
  return count > 0 ? `Update all (${count})` : `${pageSwitchLabel(false)}…`;
}

export function progressLabel(done: number, count: number): string {
  return `Updating ${done} of ${count}`;
}
