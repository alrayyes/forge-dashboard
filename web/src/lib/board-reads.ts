// How the board gets its snapshots (#6990): the feed, applying what it brings,
// the forced re-reads and the drafts choice that goes out with each read. What
// a snapshot changes on the page stays with the page's own handler.

import { createDashboardFeed, type FeedPage } from './data/dashboard-feed.js';
import { keptRows } from './data/kept-snapshot.js';
import { releasesState } from './releases-state.svelte.js';
import { isPending, markPending } from './ui/dom.js';

export type BoardReadsPage<D> = {
  // The viewer's choice to list draft pull requests (#791).
  drafts: { chosen(): boolean; choose(on: boolean): void };
  hiddenDrafts(): number;
  // Hands a snapshot to the store. False when it was older than the one drawn.
  apply(data: D, userAsked: boolean, startedSeq?: number): boolean;
  // What the store took.
  fresh(data: D): void;
  // Draws without losing the reader's place.
  keepFocus(draw: () => void): void;
  showError(message: string): void;
  feed: Omit<FeedPage<D>, 'withDrafts' | 'draftsOn' | 'apply'>;
};

// Reads nothing from the page until it is used, so the page may make it before
// its view state is loaded.
export function createBoardReads<D>(page: BoardReadsPage<D>) {
  let stopped = false;
  let started = false;
  const leaving = new AbortController();

  // The API leaves drafts out unless asked and counts them, so this only
  // passes the choice on and shows the count. Kept in view state: how the
  // list is shown, not something "Clear filters" resets.
  function draftsOn(): boolean {
    return page.drafts.chosen();
  }

  function withDrafts(url: string): string {
    if (!draftsOn()) return url;
    return `${url}${url.includes('?') ? '&' : '?'}includeDrafts=true`;
  }

  const draftsButton = document.getElementById(
    'show-drafts-toggle',
  ) as HTMLButtonElement | null;
  const draftsHiddenCount = document.getElementById('drafts-hidden-count');

  function syncDraftsToggle() {
    draftsButton?.setAttribute('aria-pressed', String(draftsOn()));
    if (!draftsHiddenCount) return;
    const hidden = page.hiddenDrafts();
    const shown = !draftsOn() && hidden > 0;
    draftsHiddenCount.hidden = !shown;
    draftsHiddenCount.textContent = shown ? `${hidden} hidden` : '';
  }

  function apply(data: D, userAsked = false, startedSeq?: number) {
    if (stopped) return;
    // Before the draw, so the rows are judged as the server's (#6197).
    keptRows.painted = false;
    if (page.apply(data, userAsked, startedSeq)) page.fresh(data);
  }

  const feed = createDashboardFeed<D>({
    ...page.feed,
    withDrafts,
    draftsOn,
    apply,
  });

  // A saved choice that arrives after the first fetch (the server's copy
  // beating a stale cookie) needs the toggle moved and the data and the stream
  // redone. Before the first fetch there is nothing to redo.
  function draftsPreferenceArrived() {
    if (!started) return;
    syncDraftsToggle();
    feed.draftsChanged();
  }

  draftsButton?.addEventListener(
    'click',
    () => {
      page.drafts.choose(!draftsOn());
      draftsPreferenceArrived();
    },
    { signal: leaving.signal },
  );

  // Shared by the refresh button and every locked merge/update-branch row's
  // own "Retry": a locked reason can only be known to have cleared by asking
  // the forge again. Resolves to the cooldown's seconds, as refreshNow says.
  function refreshNow(keepFocus = false): Promise<number | undefined> {
    return feed
      .refreshNow(keepFocus ? page.keepFocus : undefined)
      .then((wait) => {
        releasesState.refreshed();
        return wait;
      });
  }

  const refreshButton = document.getElementById(
    'force-refresh-button',
  ) as HTMLButtonElement | null;

  // aria-disabled, not `disabled`, so the button keeps keyboard focus while
  // it runs and through the cooldown (#3289, #690); a press while pending is
  // ignored here.
  refreshButton?.addEventListener(
    'click',
    () => {
      if (isPending(refreshButton)) return;
      markPending(refreshButton, true);
      refreshButton.classList.add('is-refreshing');
      let lockSeconds: number | undefined;
      refreshNow()
        .then((wait) => {
          lockSeconds = wait;
        })
        .catch((err: Error) => {
          page.showError(`Could not refresh: ${err.message}`);
        })
        .finally(() => {
          refreshButton.classList.remove('is-refreshing');
          // The server enforces the cooldown. A click inside it was answered
          // with the current snapshot and a Retry-After, and the button stays
          // locked that long; a click that fetched needs no lock.
          if (lockSeconds === undefined) {
            markPending(refreshButton, false);
            return;
          }
          setTimeout(() => {
            markPending(refreshButton, false);
          }, lockSeconds * 1000);
        });
    },
    { signal: leaving.signal },
  );

  return {
    feed,
    draftsButton,
    draftsOn,
    withDrafts,
    syncDraftsToggle,
    draftsPreferenceArrived,
    apply,
    refreshNow,
    refreshSnapshot: (): Promise<D | null> => feed.forcedSnapshot(),
    // Asks for the board again, whatever holds the list back.
    refreshBoard: (keepFocus = false): Promise<void> =>
      feed.refreshQuietly(keepFocus ? page.keepFocus : undefined),
    start() {
      feed.start();
      started = true;
    },
    stop() {
      stopped = true;
      leaving.abort();
      feed.stop();
    },
  };
}
