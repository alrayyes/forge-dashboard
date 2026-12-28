// The server hides a pull request and counts what it hid; the page asks, says
// what happened in a status message that stays until the next one, and lists
// the hidden ones with a Restore. Hiding is reversible, so there is no confirm
// step (#841).
import { flushSync } from 'svelte';
import type { Loose, Retyped, Schema } from '../../data/api.js';
import { prKey } from '../../data/pull-key.js';
import { goToSignIn } from '../../data/sign-in.js';
import { applyHidden, type StreamSnapshot } from '../../data/subject-events.js';
import type { PullRequestItem } from '../../data/wire.js';
import { hiddenLens } from '../../hidden-list-lens.js';
import {
  hideFailedMessage,
  hidMessage,
  restoredMessage,
  restoreFailedMessage,
} from '../../hidden-pull-requests.js';
import { emptyFooter, type Footer, hiddenFooter } from './footer.js';

// What hiding needs of a pull request is required. The hidden read is the
// dashboard's own, so it carries the whole row as the server holds it; the
// rest is optional here and the row draws what is there (#6483).
type Hiding = 'repo' | 'number' | 'title' | 'hidden' | 'hiddenUntil';
export type HiddenPull = Pick<Schema<'PullRequest'>, Hiding> &
  Partial<Omit<PullRequestItem, Hiding | 'forge'>> & { forge: string };

// The board's rows and the feed's snapshot, as far as hiding needs them.
type Rows = { dropClosed: (key: string) => void };
type Feed = {
  amend: (change: (snapshot: StreamSnapshot) => StreamSnapshot) => void;
};
// The page's filters and sort, which the group follows (#6513).
type Filters = Parameters<typeof hiddenLens>[0];
// Asked for when read: the page makes its filter state after it connects.
type Context = { rows?: Rows; feed?: Feed; filters?: () => Filters };

// The pull request's details dialog, as far as hiding needs it.
export type OpenDialog = {
  // Whether it shows the pull request being hidden, asked once the server has
  // answered.
  holds: () => boolean;
  // A failure said inside the dialog, where it can be reached and heard.
  fail: (message: string) => void;
  close: () => Promise<unknown> | undefined;
};

// The read-only dialog of one pull request, as far as its footer needs it.
export type FooterDialog = {
  // Whether it still shows that pull request.
  holds: () => boolean;
  render: (footer: Footer) => void;
  close: () => Promise<unknown> | undefined;
  // The row a restored pull request comes back as.
  rowId: string;
};

type HideRef = Loose<'PullRequestActionRequest', { forge: string }>;
type HideBody = Loose<'PullRequestHideRequest', { forge: string }>;

function hideRefOf(item: HiddenPull): HideRef {
  return { forge: item.forge, fullName: item.repo, number: item.number };
}

async function postHide(
  path: 'hide' | 'unhide',
  body: HideRef | HideBody,
): Promise<boolean> {
  try {
    const res = await fetch(`/api/v1/pull-requests/${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (res.status === 401) {
      goToSignIn();
      return false;
    }
    return res.status === 204;
  } catch {
    return false;
  }
}

// What the components draw. Every change is flushed, since the page reads and
// focuses what is drawn in the same turn.
export class HiddenPulls {
  count = $state(0);
  // Whether the server has said how many are hidden: 0 means none only then.
  known = $state(false);
  open = $state(false);
  // Whether a read of the hidden ones is under way.
  reading = $state(false);
  status = $state.raw<{ text: string; undo?: () => void } | null>(null);
  list = $state.raw<HiddenPull[]>([]);
  // The open rows the page's filters leave, for the heading under the group.
  openCount = $state(0);
  // Bumped on each draw of the page, so the group's columns follow its.
  drawn = $state(0);
  // Bumped when the page's filters or sort may have changed.
  #lens = $state(0);
  #filters: (() => Filters) | undefined;
  // The group as drawn: the hidden ones the active filters let through, in
  // the page's sort (#6513).
  shown = $derived.by(() => {
    void this.#lens;
    const next = this.#filters
      ? hiddenLens(this.#filters(), this.list)
      : this.list;
    // The page asks again on every render and stream snapshot. The same rows
    // in the same order are the same array, so nothing is redrawn and focus
    // on a Restore stays put.
    const same =
      next.length === this.#drawn.length &&
      next.every((pr, i) => pr === this.#drawn[i]);
    if (!same) this.#drawn = next;
    return this.#drawn;
  });
  #drawn: readonly HiddenPull[] = [];
  // Takes the row off or puts it back as soon as the server has answered, then
  // asks for the board again, which can take much longer (#6431).
  #moved: (item: HiddenPull, hidden: boolean) => Promise<void> = async () => {};

  #stopShown: (() => void) | undefined;

  // Opens the dialog of one in the list, which takes focus back to `triggerId`.
  show: (item: HiddenPull, triggerId: string) => void = () => {};

  connect(
    refresh: () => Promise<void>,
    show = this.show,
    { rows, feed, filters }: Context = {},
  ) {
    this.#filters = filters;
    this.#moved = (item, hidden) => {
      const { hidden: _, hiddenUntil: __, ...shown } = item;
      if (hidden) rows?.dropClosed(prKey(item));
      feed?.amend((snapshot) => applyHidden(snapshot, shown, hidden));
      return refresh();
    };
    this.show = show;
  }

  // The footer of a read-only dialog: nothing, unless its pull request is
  // hidden.
  footer(item: HiddenPull, dialog: FooterDialog, failure?: string) {
    dialog.render(
      item.hidden
        ? hiddenFooter(
            item.hiddenUntil,
            () => void this.#restoreFrom(item, dialog),
            failure,
          )
        : emptyFooter(),
    );
  }

  // As with Hide, a successful Restore closes the dialog first, so what is
  // said on the page behind it is heard.
  async #restoreFrom(item: HiddenPull, dialog: FooterDialog) {
    if (!(await postHide('unhide', hideRefOf(item)))) {
      if (!dialog.holds()) return this.say(restoreFailedMessage(item));
      const redrawn = (footer: Footer) => {
        dialog.render(footer);
        footer.actions[0]?.focus();
      };
      this.footer(
        item,
        { ...dialog, render: redrawn },
        restoreFailedMessage(item),
      );
      return;
    }
    if (dialog.holds()) await dialog.close();
    this.say(restoredMessage(item));
    const reread = this.#moved(item, false);
    this.#focusRestored(dialog.rowId);
    if (this.open) await this.#load();
    // The list may only now have lost the entry that held focus.
    if (document.activeElement === document.body)
      this.#focusRestored(dialog.rowId);
    await reread;
  }

  // The entry the dialog was opened from is leaving the list.
  #focusRestored(rowId: string) {
    [rowId, 'hidden-prs-toggle', 'title-filter', 'filters-button']
      .map((id) => document.getElementById(id))
      .find((el) => el && el.getClientRects().length > 0)
      ?.focus();
  }

  // The page drew its list again, so its filters or sort may have changed.
  refilter(open = this.openCount) {
    this.openCount = open;
    // Nothing reads the group in this turn, so it is drawn when Svelte next
    // flushes, not inside the page's own draw.
    this.drawn++;
    if (this.open) this.#lens++;
  }

  sync(count: number) {
    const changed = count !== this.count;
    this.count = count;
    this.known = true;
    if (count === 0) {
      this.open = false;
      this.#stopShown?.();
      this.#stopShown = undefined;
    }
    flushSync();
    // The list is what the server says is hidden, so a change of the count
    // means a change made elsewhere (#6434).
    if (changed && this.open) void this.#load();
  }

  setOpen(open: boolean) {
    this.open = open;
    // The page's filters may have changed while the group was closed.
    if (open) this.#lens++;
    flushSync();
    this.#stopShown?.();
    this.#stopShown = undefined;
    if (!open) return;
    void this.#load();
    // A tab shown again may have missed changes made elsewhere.
    const onShown = () => {
      if (!document.hidden) void this.#load();
    };
    document.addEventListener('visibilitychange', onShown);
    this.#stopShown = () =>
      document.removeEventListener('visibilitychange', onShown);
  }

  /** Stops listening for the tab being shown again. */
  destroy() {
    this.#stopShown?.();
    this.#stopShown = undefined;
  }

  // One message at a time. An Undo rides along when there is something to
  // undo; the Hidden list has the same restore, so nothing depends on reaching
  // it in time.
  say(text: string, undo?: () => void) {
    this.status = { text, undo };
    flushSync();
  }

  async hide(item: HiddenPull, days: number | undefined, dialog: OpenDialog) {
    const ref = hideRefOf(item);
    const body = (days ? { ...ref, days } : ref) satisfies HideBody;
    if (!(await postHide('hide', body))) {
      if (dialog.holds()) dialog.fail(hideFailedMessage(item));
      else this.say(hideFailedMessage(item));
      return false;
    }
    // The Undo is on the page behind the modal, out of reach. So a successful
    // Hide closes the dialog first (the pull request is leaving the board
    // anyway), and the status line and its Undo are spoken and focused where
    // the user can reach them.
    if (dialog.holds()) await dialog.close();
    this.say(hidMessage(item), () => void this.restore(item));
    const reread = this.#moved(item, true);
    // The row this was reached from is gone, so focus moves to the one thing
    // left to act on, which is the Undo.
    document.querySelector<HTMLElement>('#hide-status button')?.focus();
    if (this.open) void this.#load();
    await reread;
    return true;
  }

  async restore(item: HiddenPull) {
    if (!(await postHide('unhide', hideRefOf(item)))) {
      this.say(restoreFailedMessage(item));
      return;
    }
    this.say(restoredMessage(item));
    const reread = this.#moved(item, false);
    if (this.open) void this.#load();
    await reread;
  }

  // The hidden ones come from the same endpoint, asked for with includeHidden,
  // so there is no second list to keep in step.
  async #load() {
    this.reading = true;
    const data: Retyped<
      'Dashboard',
      { pullRequests?: HiddenPull[] | null }
    > | null = await fetch('/api/v1/dashboard?includeHidden=true', {
      headers: { Accept: 'application/json' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null);
    this.reading = false;
    if (!data) return;
    this.list = (data.pullRequests || []).filter((p) => p.hidden);
    flushSync();
  }
}
