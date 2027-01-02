// The one copy of the forge's notifications, which the rows, the details
// pop-up and the Needs you page all read (#8876). A read that fails keeps what
// was read, so the marks stay; a refused one empties it.

import {
  dashboardReadFailureMessage,
  failedRead,
} from '#lib/data/dashboard-read-error.js';
import {
  createForgeNotifications,
  type ForgeNotification,
} from './data/forge-notifications.js';
import { pollWhileVisible } from './data/poll-while-visible.js';
import { type NoticedItem, noticeMarkLabel } from './row-marks.js';

class ForgeNotices {
  list = $state.raw<ForgeNotification[]>([]);
  /** Why the last read failed, else empty. */
  problem = $state('');
  #listed = $state<boolean | undefined>(undefined);
  #listeners = new Set<(list: ForgeNotification[]) => void>();
  #pollers = 0;
  #stop: (() => void) | undefined;
  #read = this.#reader();

  #reader() {
    const mine = createForgeNotifications(
      (list, readable) => {
        if (mine !== this.#read) return;
        this.#listed = readable;
        this.list = list;
        for (const told of this.#listeners) told(list);
      },
      async (url, init) => {
        try {
          const res = await fetch(url, init);
          // A forge with notifications off answers 403, which is no failure.
          this.problem =
            res.ok || res.status === 403 ? '' : failedRead(res).message;
          return res;
        } catch (err) {
          this.problem = dashboardReadFailureMessage(err as Error, false);
          throw err;
        }
      },
    );
    return mine;
  }

  read = () => this.#read();

  /** Whether the list can be read; undefined until a read has answered. */
  get readable(): boolean | undefined {
    return this.problem ? false : this.#listed;
  }

  // Asks about every minute while the page is visible, until every caller has
  // called its stop. Reads nothing now.
  poll() {
    if (this.#pollers++ === 0) this.#stop = pollWhileVisible(this.read);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (--this.#pollers === 0) this.#stop?.();
    };
  }

  // A notification changes no row, so the server sends `needsYou`. One sent
  // while the stream was away is lost, so an opened stream reads too.
  follow(source: Pick<EventTarget, 'addEventListener'>) {
    const again = () => {
      if (this.#pollers) void this.read();
    };
    source.addEventListener('needsYou', again);
    source.addEventListener('open', again);
  }

  // Calls back with each list read, until the returned stop is called.
  listen(told: (list: ForgeNotification[]) => void) {
    this.#listeners.add(told);
    return () => {
      this.#listeners.delete(told);
    };
  }

  markFor(item: NoticedItem) {
    return noticeMarkLabel(this.list, item);
  }

  // Forgets what was read: at sign-out, and between tests.
  reset() {
    this.list = [];
    this.problem = '';
    this.#listed = undefined;
    this.#read = this.#reader();
  }
}

export const forgeNotices = new ForgeNotices();
