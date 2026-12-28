// Which rows the dashboard shows and which wait: the update holds. Each list
// keeps what is on screen, the newest list not yet applied and the server's
// own order apart. The page says what holds it and does the drawing.
//
// Pull requests:
//   - a row whose own content changed (CI, merge status, behind, labels,
//     title) is updated where it stands, with no mark of its own; it never
//     reorders or jumps the list;
//   - rows added, removed or reordered apply in one render, unless the pointer
//     rests on the list or a control in it has keyboard focus, in which case they wait
//     and land the moment it leaves, as on the issue list; they glide in, out
//     or along (#7897);
//   - nothing is applied while an action is in flight, a menu or another modal
//     is open, or updates are paused. A refresh the user asked for applies in
//     full unless one of the first two holds.
// The open details dialog is not a hold: the board behind it keeps updating,
// and the dialog follows its own pull request.
//
// Issues: a change that would add, remove or move rows waits while the page
// says the list is held, then lands by itself. A row whose own content changed
// is replaced where it stands. A refresh the user asked for is never held, and
// a snapshot that changes nothing renders nothing.

import { restateRecovered } from '../earlier-data';
import {
  diffItems,
  type FilterableItem,
  itemKey,
  type ListDiff,
} from '../filters';
import { choicesChange, landShown, shownList } from '../shown-list';
import { type KeyChange, keyChange } from './key-change';

export type Row = FilterableItem & {
  number: number;
  createdAt: string;
  updatedAt: string;
};

type ListPage<T> = {
  sort(items: T[]): T[];
  // Whether the filters would show this row.
  listed(item: T): boolean;
  // The board takes the shown list without drawing it.
  adopt(): void;
  announce(diff: ListDiff): void;
  // The filter choices follow the list on screen.
  offer(change: 'none' | 'titles' | 'all'): void;
  // A pass that drew nothing.
  idle(): void;
  // Rows whose content just landed in place, once they are drawn: the page
  // marks them (#7896).
  cue(changes: LandedChange<T>[]): void;
  // Draws, and plays the rows that came, went or moved while it does (#7897).
  glide(change: KeyChange, draw: () => void): void;
};

// A row that changed and is on screen with its new content: which fields
// differ, and the row as it was and as it is.
type LandedChange<T> = {
  key: string;
  fields: string[];
  before: T;
  after: T;
};

function landed<T extends Row>(
  changed: Map<string, string[]>,
  before: T[],
  after: T[],
): LandedChange<T>[] {
  const was = new Map(before.map((i) => [itemKey(i), i]));
  const now = new Map(after.map((i) => [itemKey(i), i]));
  return [...changed].flatMap(([key, fields]) => {
    const b = was.get(key);
    const a = now.get(key);
    return a && b && a !== b ? [{ key, fields, before: b, after: a }] : [];
  });
}

// The page marks what landed, if anything did.
function cueLanded<T extends Row>(
  page: ListPage<T>,
  changed: Map<string, string[]>,
  before: T[],
  after: T[],
) {
  const changes = landed(changed, before, after);
  if (changes.length) page.cue(changes);
}

export type PullRowsPage<T> = ListPage<T> & {
  // Draws the shown list. keepPage false goes back to the first page.
  draw(keepPage: boolean): void;
  paused(): boolean;
  // The pointer rests on the list, a control in it has keyboard focus, or a
  // row's pop-up is open: rows must not move under the reader.
  listHeld(): boolean;
  // A row action is in flight, or another modal is open.
  frozen(): boolean;
  // Lets the open details dialog see the newest list, held or not, and
  // answers its pull request's key.
  followDialog(latest: T[]): string | null;
  dropFailures(key: string): void;
  refreshDialogChrome(): void;
  // Whether no host of this forge kind is known to be down.
  answering(forge: string): boolean;
};

export type IssueRowsPage<T> = ListPage<T> & {
  draw(): void;
  // The first draw, which has no focus to keep.
  drawFirst(): void;
  // Keyboard focus, pointer or a row's pop-up on the list, a modal open, or
  // paused.
  holds(): boolean;
  replaceRows(items: T[]): void;
};

function lists<T extends Row>() {
  return {
    shown: shownList<T>(),
    // The newest list not yet applied.
    latest: null as T[] | null,
    // The newest list in the server's own order, so a sort change can go back
    // to "Last activity" rather than re-sorting an already re-sorted list.
    raw: [] as T[],
    // Whether the user asked for what is waiting.
    asked: false as boolean,
  };
}

type Lists<T extends Row> = ReturnType<typeof lists<T>>;

// The shown list with the newest data in each row that `take` names.
function inPlace<T extends Row>(
  shown: T[],
  latest: T[],
  take: (key: string) => boolean = () => true,
): T[] {
  const fresh = new Map(latest.map((i) => [itemKey(i), i]));
  return shown.map((i) =>
    take(itemKey(i)) ? (fresh.get(itemKey(i)) ?? i) : i,
  );
}

// One settling pass. Answers true when it drew the board.
function pass<T extends Row>(
  list: Lists<T>,
  page: ListPage<T>,
  settle: () => boolean,
): boolean {
  const before = list.shown.items;
  const wasLanded = list.shown.landed;
  const drawn = settle();
  if (!drawn) page.idle();
  if (before.length > 0 || wasLanded)
    page.offer(choicesChange(before, list.shown.items));
  return drawn;
}

function handle<T extends Row>(list: Lists<T>) {
  return {
    get shown(): { items: T[]; landed: boolean } {
      return list.shown;
    },
    get waiting(): boolean {
      return list.latest !== null;
    },
    get raw(): T[] {
      return list.raw;
    },
  };
}

function receive<T extends Row>(
  list: Lists<T>,
  page: ListPage<T>,
  items: T[],
  userAsked: boolean,
) {
  list.raw = items;
  list.latest = page.sort(items);
  list.asked = list.asked || userAsked;
}

// Applies whatever is waiting, or just re-sorts, without drawing: the caller
// draws once. For a user-driven filter, sort or page change. offer is false
// when the caller offers the choices itself, after this.
function applyWaiting<T extends Row>(
  list: Lists<T>,
  page: ListPage<T>,
  sorted: T[],
  offer: boolean,
) {
  landShown(list.shown, sorted, offer, page.offer);
  page.adopt();
  list.latest = null;
  list.asked = false;
}

export function createPullRows<T extends Row>(page: PullRowsPage<T>) {
  const list = lists<T>();
  // Pull requests whose bot request a snapshot just moved on. The row already
  // says so, so its data has to agree even while another row's action holds
  // the board.
  const botResolved = new Set<string>();
  // Where each row the user closed stood.
  const droppedAt: Record<string, number> = {};

  // A failure line is attached to its row, so it goes when the row does: when
  // the board actually drops the pull request, not when one snapshot happens
  // to leave it out while the row is still on screen.
  function retireFailuresOfRemoved(next: T[]) {
    const keep = new Set(next.map(itemKey));
    for (const p of list.shown.items)
      if (!keep.has(itemKey(p))) page.dropFailures(itemKey(p));
  }

  // A held row stops saying its forge isn't answering once it has. A row the
  // newest list dropped has only its forge's health to go by.
  function restated(rows: T[], latest: T[]): T[] {
    const newest = new Map(latest.map((i) => [itemKey(i), i]));
    return rows.map((row) => {
      const latestCopy =
        newest.get(itemKey(row)) ??
        (page.answering(row.forge) ? ({} as T) : row);
      return restateRecovered(row, latestCopy);
    });
  }

  // Rows stay where they are, but a row a bot just acted on, and the one the
  // open dialog shows, take their fresh data in place.
  function settleHeld(
    latest: T[],
    changed: Map<string, string[]>,
    dialogKey: string | null,
  ): boolean {
    const fresh = new Set(latest.map(itemKey));
    const settled = new Set(
      list.shown.items
        .map(itemKey)
        .filter(
          (k) =>
            (botResolved.has(k) || (k === dialogKey && changed.has(k))) &&
            fresh.has(k),
        ),
    );
    botResolved.clear();
    const before = list.shown.items;
    const newest = new Map(latest.map((i) => [itemKey(i), i]));
    const next = restated(
      inPlace(before, latest, (k) => settled.has(k)),
      latest,
    );
    const moved = next.some((row, at) => row !== before[at]);
    if (moved) {
      list.shown.land(next);
      page.draw(true);
      cueLanded(page, changed, before, next);
    }
    page.refreshDialogChrome();
    return moved;
  }

  // Only content changes land, each row where it stands.
  function landContent(
    latest: T[],
    changed: Map<string, string[]>,
    structural: number,
  ): boolean {
    const placed = inPlace(list.shown.items, latest);
    const next = restated(placed, latest);
    const moved =
      changed.size > 0 || next.some((row, at) => row !== placed[at]);
    if (moved) {
      const before = list.shown.items;
      list.shown.land(next);
      page.draw(true);
      cueLanded(page, changed, before, next);
    }
    if (structural === 0) list.latest = null;
    return moved;
  }

  function settle(): boolean {
    if (!list.latest) return false;
    const dialogKey = page.followDialog(list.latest);
    // A refresh the user asked for (Refresh now, or the one after their own
    // merge) lands in full even with the pointer on the list: they just
    // clicked a row, and what they are waiting to see is that row's outcome.
    const userAsked = list.asked || list.shown.items.length === 0;
    const diff = diffItems(list.shown.items, list.latest);
    const structural = diff.added + diff.removed + diff.moved;

    if (page.frozen() || (page.paused() && !userAsked))
      return settleHeld(list.latest, diff.changed, dialogKey);
    botResolved.clear();
    if (userAsked) {
      // Retiring a failure can settle the board itself, which empties
      // latest, so the snapshot is held in hand first.
      const next = list.latest;
      const before = list.shown.items;
      retireFailuresOfRemoved(next);
      list.shown.land(next);
      list.latest = null;
      list.asked = false;
      page.draw(false);
      cueLanded(page, diff.changed, before, next);
      return true;
    }
    if (structural > 0 && !page.listHeld()) {
      // Only what the filters show is announced.
      const listed = (items: T[]) => items.filter((i) => page.listed(i));
      const shownDiff = diffItems(
        listed(list.shown.items),
        listed(list.latest),
      );
      const next = list.latest;
      const before = list.shown.items;
      retireFailuresOfRemoved(next);
      list.shown.land(next);
      list.latest = null;
      page.glide(keyChange(listed(before), listed(next)), () =>
        page.draw(true),
      );
      cueLanded(page, diff.changed, before, next);
      page.announce(shownDiff);
      return true;
    }
    return landContent(list.latest, diff.changed, structural);
  }

  const reconcile = () => pass(list, page, settle);

  return Object.assign(handle(list), {
    reconcile,
    ingest(items: T[], userAsked: boolean, botChanged: Set<string>) {
      for (const k of botChanged) botResolved.add(k);
      receive(list, page, items, userAsked);
      reconcile();
    },
    applyPending(offer = true) {
      const sorted = page.sort(list.raw);
      retireFailuresOfRemoved(sorted);
      applyWaiting(list, page, sorted, offer);
    },
    // The server's order, the waiting list and the rows on screen, for a
    // change that has to reach every copy. A held board keeps older objects
    // on screen, and the open dialog reads those (#6178).
    copies: (): T[][] => [list.raw, list.latest ?? [], list.shown.items],
    // Takes a pull request the server has just closed off the board, whatever
    // holds the list back.
    dropClosed(key: string) {
      const stays = (p: T) => itemKey(p) !== key;
      droppedAt[key] = list.shown.items.findIndex((p) => !stays(p));
      list.latest = list.latest?.filter(stays) ?? null;
      list.raw = list.raw.filter(stays);
      list.shown.land(list.shown.items.filter(stays));
      page.draw(true);
    },
    // The way back from dropClosed, when the server has reopened it.
    restoreReopened(item: T) {
      const key = itemKey(item);
      const at = droppedAt[key];
      delete droppedAt[key];
      if (at === undefined || list.shown.items.some((p) => itemKey(p) === key))
        return;
      const next = list.shown.items.slice();
      next.splice(Math.min(Math.max(at, 0), next.length), 0, item);
      list.raw = [item, ...list.raw];
      list.shown.land(next);
      page.draw(true);
    },
  });
}

export function createIssueRows<T extends Row>(page: IssueRowsPage<T>) {
  const list = lists<T>();
  // Whether the board has been drawn at least once. With no issues the first
  // list has nothing to add, so without this the empty state would never show.
  let drawn = false;

  // Nothing on screen differs, but the rows off screen may. Keep them current
  // so a filter change later shows fresh data, without drawing.
  function settleUnseen(latest: T[]): boolean {
    list.shown.land(latest);
    list.latest = null;
    if (!drawn) {
      drawn = true;
      page.drawFirst();
      return true;
    }
    page.adopt();
    return false;
  }

  // Only content changes land, each row where it stands; structural changes
  // (held here) land when the hold lifts.
  function landContent(
    latest: T[],
    changed: Map<string, string[]>,
    structural: number,
  ): boolean {
    if (changed.size > 0) {
      const before = list.shown.items;
      const next = inPlace(before, latest);
      const replaced = next.filter((i) => changed.has(itemKey(i)));
      list.shown.land(next);
      page.replaceRows(replaced);
      cueLanded(page, changed, before, next);
    }
    if (structural === 0) list.latest = null;
    return changed.size > 0;
  }

  // Structural landing: draws the new rows, with motion unless the user
  // asked for the refresh.
  function landStructural(
    diff: ReturnType<typeof diffItems<T>>,
    userAsked: boolean,
    listed: (items: T[]) => T[],
  ): void {
    if (!userAsked) page.announce(diff);
    const before = list.shown.items;
    const next = list.latest as T[];
    list.shown.land(next);
    list.latest = null;
    list.asked = false;
    drawn = true;
    if (userAsked) page.draw();
    else page.glide(keyChange(listed(before), listed(next)), page.draw);
    cueLanded(page, diff.changed, before, next);
  }

  function settle(): boolean {
    if (!list.latest) return false;
    const userAsked = list.asked || list.shown.items.length === 0;
    // Only what the list would show counts: a change to an issue the filters
    // keep off screen moves nothing, so it waits for nothing.
    const listed = (items: T[]) => items.filter((i) => page.listed(i));
    const diff = diffItems(listed(list.shown.items), listed(list.latest));
    const structural = diff.added + diff.removed + diff.moved;

    if (structural === 0 && diff.changed.size === 0)
      return settleUnseen(list.latest);
    const held = !userAsked && page.holds();
    if (!held && (structural > 0 || userAsked)) {
      landStructural(diff, userAsked, listed);
      return true;
    }
    return landContent(list.latest, diff.changed, structural);
  }

  const reconcile = () => pass(list, page, settle);

  return Object.assign(handle(list), {
    reconcile,
    ingest(items: T[], userAsked: boolean) {
      receive(list, page, items, userAsked);
      reconcile();
    },
    applyPending(offer = true) {
      applyWaiting(list, page, page.sort(list.raw), offer);
    },
  });
}
