import { checkFeed } from '#lib/check-feed.js';
import { prKey } from '#lib/data/pull-key.js';
import type { IssueItem, PullRequestItem } from '#lib/data/wire.js';
import { setLiveFolds } from '#lib/nav-counts.svelte.js';
import {
  foldPullRequest,
  type PullRequestFold,
  parseRunAwaitingApproval,
} from '#lib/pr-fold.js';
import {
  linkedPullRequestsToWatch,
  pullRequestKey,
  pullRequestsInView,
  type pullRequestsToWatch,
} from '#lib/pr-row-watch.js';
import { createRowWatcher } from '#lib/row-watcher.js';

// How long a closed dialog's jobs keep their row's pill over its snapshot.
const KEPT_FOLD_MS = 60_000;

// What the page knows and the watch doesn't.
type RowWatchPage = {
  // The pull request on the board with this key, for its forge and held run.
  find: (key: string) => PullRequestItem | undefined;
  // The board must not be drawn now: the page is gone, updates are paused or
  // someone is using it.
  held: () => boolean;
  draw: () => void;
};

// Follows the jobs of the pull request rows the person can see, and keeps what
// each folds to, which the row reads in place of the refresh's pill.
export function createRowFolds(page: RowWatchPage) {
  // What the jobs of each watched row fold to, by prKey. A row with no entry
  // reads the refresh's pill.
  const rowFolds = new Map<string, PullRequestFold>();
  // What the open dialog's jobs fold to, for the row it was opened from.
  let pipelineLive: { key: string; fold: PullRequestFold } | null = null;
  let rowFoldRedraw = false;
  // A fold landed that the board has not drawn yet, because a hold kept it.
  let rowFoldsDirty = false;
  // The forge of each watched key. The pull request page finds it on its own
  // board, but a pull request an issue row links may not be on that board.
  const watchedForge = new Map<string, string>();
  const rowWatcher = createRowWatcher({
    feed: checkFeed,
    keyOf: pullRequestKey,
    onChecks(key, checks, runs) {
      const forge = watchedForge.get(key) ?? page.find(key)?.forge;
      // A pull request that is not on the board has no answer to read.
      const item = page.find(key);
      const read = forge
        ? foldPullRequest(
            parseRunAwaitingApproval(item?.runAwaitingApproval),
            checks,
            runs,
          )
        : null;
      const fold = read && { ...read, snapshotCi: item?.ci };
      if (!fold) {
        rowFolds.delete(key);
      } else if (JSON.stringify(rowFolds.get(key)) === JSON.stringify(fold)) {
        return;
      } else {
        rowFolds.set(key, fold);
      }
      countLiveFolds();
      redrawRowFolds();
    },
    onDrop(key) {
      // The board redraws on its own next render; a row let go of reads the
      // refresh again then.
      if (rowFolds.delete(key)) countLiveFolds();
    },
    onError(key) {
      // The stream dropped, so the live fold is stale. The row stays watched
      // and reads the refresh until a list comes again, and the board is
      // redrawn for it since nothing else will.
      if (rowFolds.delete(key)) {
        countLiveFolds();
        redrawRowFolds();
      }
    },
  });
  // The menu pills count what the rows read, in ciModel's order of
  // preference. They follow at once, also while a held board waits to redraw,
  // as they follow a snapshot.
  function countLiveFolds() {
    const folds = new Map(rowFolds);
    if (pipelineLive) folds.set(pipelineLive.key, pipelineLive.fold);
    setLiveFolds(folds);
  }
  // One redraw for the rows that changed together. The feed can answer inside
  // watch(), while the watcher is still being set up, so the draw waits a
  // tick. A board someone is using keeps its rows until the next render picks
  // the folds up.
  function redrawRowFolds() {
    if (rowFoldRedraw) return;
    rowFoldRedraw = true;
    queueMicrotask(() => {
      rowFoldRedraw = false;
      rowFoldsDirty = true;
      drawRowFolds();
    });
  }
  // Draws the folds that wait for a board nobody is using. Called when a fold
  // lands and again by reconcilePRs, which every end of a hold goes through
  // (unpause, the pointer leaving, a row action finishing, a modal closing).
  function drawRowFolds() {
    if (!rowFoldsDirty || page.held()) return;
    rowFoldsDirty = false;
    page.draw();
  }
  function watchRows(subjects: ReturnType<typeof pullRequestsToWatch>) {
    watchedForge.clear();
    for (const s of subjects) watchedForge.set(pullRequestKey(s), s.forge);
    rowWatcher.set(subjects);
  }
  let rowObserver: IntersectionObserver | null = null;
  // The pull request rows on screen, by row key, as the observer last told.
  // Unset until it has reported once. A render keeps it, since the rows it
  // draws are mostly the ones the person is already looking at.
  let lastInView: Set<string> | undefined;
  // Watch the pull request rows the person can see. The rows are read back
  // from the page, so a filter, a page of the pager or a group shows the rows
  // the person sees, and scrolling moves the watch with the view. A render
  // can add and drop rows, so the observer is set up again for them.
  function watchVisiblePullRequests(
    container: HTMLElement,
    items: readonly PullRequestItem[],
  ) {
    const rows = Array.from(
      container.querySelectorAll<HTMLElement>('.row[data-pr-key]'),
    );
    const byKey = new Map(items.map((i) => [prKey(i), i]));
    const shown = rows.flatMap(
      (row) => byKey.get(row.dataset.prKey ?? '') ?? [],
    );
    rowObserver?.disconnect();
    rowObserver = null;
    // Until the observer has told which rows are on screen the first rows
    // are watched, so no row waits unwatched for its first report. After
    // that a render starts from the last report, so an unchanged view
    // changes nothing. Without an observer the first rows stay watched.
    watchRows(pullRequestsInView(shown, lastInView));
    if (typeof IntersectionObserver === 'undefined') return;
    const seen = new Map<string, boolean>();
    const observer = new IntersectionObserver((entries) => {
      // An entry queued before a render replaced this observer is about rows
      // the page no longer draws.
      if (rowObserver !== observer) return;
      for (const entry of entries) {
        const key = (entry.target as HTMLElement).dataset.prKey;
        if (key) seen.set(key, entry.isIntersecting);
      }
      lastInView = new Set(
        [...seen].flatMap(([key, visible]) => (visible ? [key] : [])),
      );
      const folds = rowFolds.size;
      watchRows(pullRequestsInView(shown, lastInView));
      // A row let go of reads the refresh again, and nothing else draws it.
      if (rowFolds.size < folds) redrawRowFolds();
    });
    rowObserver = observer;
    for (const row of rows) observer.observe(row);
  }
  // Watch the pull requests the issue rows on screen draw a pill for.
  function watchVisibleIssueLinks(
    container: HTMLElement,
    items: readonly IssueItem[],
  ) {
    const keys = Array.from(
      container.querySelectorAll<HTMLElement>('.row[data-issue-key]'),
      (row) => row.dataset.issueKey,
    );
    const byKey = new Map(items.map((i) => [prKey(i), i]));
    const shown = keys.flatMap((key) => byKey.get(key ?? '') ?? []);
    watchRows(linkedPullRequestsToWatch(shown));
  }
  return {
    folds: rowFolds,
    live: () => pipelineLive,
    // Takes the open dialog's fold. True when it says something new.
    setLive(next: { key: string; fold: PullRequestFold } | null): boolean {
      if (JSON.stringify(next) === JSON.stringify(pipelineLive)) return false;
      pipelineLive = next;
      countLiveFolds();
      return true;
    },
    // The dialog is closing: the row keeps the jobs it listed, over the
    // snapshot it was drawn from, instead of going back to a pill the jobs
    // have outrun. A watch's next list replaces it, a different snapshot
    // overrides it, and it lapses after KEPT_FOLD_MS, so a snapshot that
    // never changed cannot hold a row on an old word for good.
    keep(snapshot: string) {
      if (!pipelineLive) return;
      const { key } = pipelineLive;
      const fold = { ...pipelineLive.fold, snapshot };
      rowFolds.set(key, fold);
      countLiveFolds();
      const timer = setTimeout(() => {
        if (rowFolds.get(key) !== fold) return;
        rowFolds.delete(key);
        countLiveFolds();
        redrawRowFolds();
      }, KEPT_FOLD_MS);
      (timer as { unref?: () => void }).unref?.();
    },
    // Watches the rows of the view being drawn: the pull requests', an issue's
    // linked pull requests, or nothing on another view.
    watchFor(
      view: string,
      isPR: boolean,
      container: HTMLElement,
      items: (PullRequestItem | IssueItem)[],
    ) {
      if (isPR && view === 'pulls')
        watchVisiblePullRequests(container, items as PullRequestItem[]);
      else if (!isPR && view === 'issues')
        watchVisibleIssueLinks(container, items as IssueItem[]);
      else rowWatcher.stop();
    },
    draw: drawRowFolds,
    // A render draws every fold that waited.
    drawn() {
      rowFoldsDirty = false;
    },
    unwatch: () => rowWatcher.stop(),
    destroy() {
      rowObserver?.disconnect();
      rowWatcher.stop();
      // The next page reads none of these jobs.
      setLiveFolds(new Map());
    },
  };
}
