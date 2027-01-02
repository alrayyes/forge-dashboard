// The calm "Updating" banner's state (#5739), out of the dashboard page: the
// facts that put it up, the words it says, and when it goes. The page lends the
// banner slot and says how to draw.

import {
  afterFailedRead,
  isUpdating,
  NO_FAILED_READS,
  nextReadRun,
  updatingMessage,
} from '#lib/data/updating.js';
import type { ServicePhase } from '../../data/service-status.js';
import type { BannerError } from './error-banner.js';

export function createUpdatingBanner(page: {
  firstRefreshDone: () => boolean | undefined;
  phase: () => ServicePhase | undefined;
  // The page's one error banner slot.
  banner: () => BannerError | null;
  setBanner: (banner: BannerError | null) => void;
  // Draws the banner, and the rows too when whether it shows has changed.
  redraw: (changed: boolean) => void;
}) {
  // The server's restarting event, a read that failed the way a restart fails,
  // and (from the page) the first refresh and the status phase.
  let restarting = false;
  let readDown = false;
  // What Retry does while a failed read is why it shows.
  let readRetry: (() => void) | undefined;
  // The failed reads behind readDown, so a real outage stops saying Updating.
  let readRun = NO_FAILED_READS;
  let on = false;
  let mine: BannerError | null = null;

  // Puts the banner up, or leaves it as it is when nothing about it changed.
  // False when there is nothing to redraw.
  function raise(
    facts: Parameters<typeof updatingMessage>[0],
    changed: boolean,
  ) {
    const message = updatingMessage(facts);
    if (!changed && page.banner() === mine && mine?.message === message)
      return false;
    mine = {
      message,
      calm: true,
      onretry: readDown ? readRetry : undefined,
    };
    page.setBanner(mine);
    return true;
  }

  // Takes the banner down when it was showing. False when it was already down.
  function lower(changed: boolean) {
    if (!changed) return false;
    if (page.banner() === mine) page.setBanner(null);
    mine = null;
    return true;
  }

  function sync() {
    const facts = {
      restarting,
      readDown,
      firstRefreshDone: page.firstRefreshDone(),
      phase: page.phase(),
    };
    const now = isUpdating(facts);
    const changed = now !== on;
    on = now;
    if (now ? !raise(facts, changed) : !lower(changed)) return;
    page.redraw(changed);
  }

  return {
    get on() {
      return on;
    },
    // Whether the page's banner slot holds this banner.
    showing: () => mine !== null && page.banner() === mine,
    sync,
    restarting(value: boolean) {
      restarting = value;
      sync();
    },
    readFailed(err: Error, timedOut: boolean, retry: () => void) {
      const step = afterFailedRead(readRun, err, timedOut, Date.now());
      readRun = step.run;
      readDown = step.readDown;
      // Past the cap it is an outage, whatever the stream last said.
      if (step.gaveUp) restarting = false;
      if (step.restart) readRetry = retry;
      sync();
      return step;
    },
    readWorked() {
      readDown = false;
      readRun = nextReadRun(readRun, 'success', Date.now());
      sync();
    },
  };
}
