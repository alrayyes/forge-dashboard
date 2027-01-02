// How the page hands the header's bulk actions what only it knows (#6994).
// The three per-row actions, the lock each leaves on a row and the board's
// redraw stay the page's; this composes them into `createBulkActions`'
// options. Every dependency is read when a run asks, never when this is
// built, so the page can pass things it declares further down.

import type { Bot } from '../../bot-rebase-all';
import { dependabotActionKey } from '../../data/dependabot-action';
import { restBudgetOf } from '../../data/forge-lock';
import {
  type BulkKind,
  type BulkPage,
  type BulkRow,
  createBulkActions,
} from './bulk-actions.js';

type Lock = { phase?: string; reason?: string; code?: string };
type Locks = Record<string, Lock | undefined>;

export type BulkWiring<Row extends BulkRow> = {
  buttons: BulkPage<Row>['buttons'];
  dialogs: BulkPage<Row>['dialogs'];
  key: (item: Row) => string;
  say: BulkPage<Row>['say'];
  notify: BulkPage<Row>['notify'];
  quietly: BulkPage<Row>['quietly'];
  focusElsewhere: () => void;
  // Redraws the board, keeping focus; `finished` draws it once a rerun is over.
  redraw: () => void;
  finished: () => void;
  forges: () => Parameters<typeof restBudgetOf>[0];
  // The maps each action leaves its refusal in.
  locks: {
    update: () => Locks;
    rerun: () => Locks;
    renovate: () => Locks;
    dependabot: () => Locks;
  };
  queue: BulkPage<Row>['queue'];
  keep: BulkPage<Row>['keep'];
  rebase: {
    requested: (item: Row) => boolean;
    askDependabot: (item: Row) => Promise<boolean>;
    askRenovate: (item: Row) => Promise<boolean>;
  };
  update: BulkPage<Row>['update'];
  rerun: {
    lockReason: BulkPage<Row>['rerun']['lockReason'];
    // Queued for the reset, or still being asked for.
    queued: (item: Row) => boolean;
    requesting: (item: Row) => boolean;
    probe: BulkPage<Row>['rerun']['probe'];
    ask: BulkPage<Row>['rerun']['ask'];
  };
};

export function wireBulkActions<Row extends BulkRow>(w: BulkWiring<Row>) {
  const lockOf = (kind: BulkKind, item: Row): Lock | undefined => {
    const key = w.key(item);
    if (kind === 'update') return w.locks.update()[key];
    if (kind === 'rerun') return w.locks.rerun()[key];
    return (
      w.locks.renovate()[key] ??
      w.locks.dependabot()[dependabotActionKey(key, 'rebase')]
    );
  };
  return createBulkActions<Row>({
    buttons: w.buttons,
    dialogs: w.dialogs,
    key: w.key,
    say: w.say,
    notify: w.notify,
    quietly: w.quietly,
    focusElsewhere: w.focusElsewhere,
    redraw: w.redraw,
    budget: (forge) => restBudgetOf(w.forges(), forge),
    lock: lockOf,
    queue: w.queue,
    keep: w.keep,
    rebase: {
      requested: w.rebase.requested,
      ask: (item, bot: Bot) =>
        bot === 'dependabot'
          ? w.rebase.askDependabot(item)
          : w.rebase.askRenovate(item),
    },
    update: w.update,
    rerun: {
      lockReason: w.rerun.lockReason,
      queued: (item) => w.rerun.requesting(item) || w.rerun.queued(item),
      probe: w.rerun.probe,
      ask: w.rerun.ask,
      finished: w.finished,
    },
  });
}
