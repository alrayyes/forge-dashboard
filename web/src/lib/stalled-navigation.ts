// A tap on a tab starts a client-side navigation that first fetches the next
// page's code. On a weak connection that fetch can hang, and the tap then
// looks ignored. This follows one navigation: it names the page being opened
// so the tab can show it, and if the move has not finished in time it gives
// up and loads the page the plain way, which the browser shows progress for.

export const STALL_MS = 4000;

export interface StallGuard {
  /** The path being opened, or null when no navigation is waiting. */
  readonly pending: string | null;
  /**
   * Starts following a move. Called from a beforeNavigate callback, where a
   * page's own callback may still cancel the move, so the tab is only named
   * once the callbacks have run and the move is still going ahead.
   */
  start(path: string, href: string): void;
  finish(): void;
}

export function createStallGuard(options: {
  ms?: number;
  /** Whether the move is still going ahead: a cancelled one is left alone. */
  waiting?: () => boolean;
  load: (href: string) => void;
  onChange?: () => void;
}): StallGuard {
  let pending: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let round = 0;
  const set = (value: string | null) => {
    pending = value;
    options.onChange?.();
  };
  const stillWaiting = () => options.waiting?.() !== false;
  return {
    get pending() {
      return pending;
    },
    start(path, href) {
      clearTimeout(timer);
      const mine = ++round;
      queueMicrotask(() => {
        if (mine !== round) return;
        if (!stillWaiting()) return set(null);
        set(path);
        timer = setTimeout(() => {
          if (pending === null) return;
          if (!stillWaiting()) return set(null);
          options.load(href);
        }, options.ms ?? STALL_MS);
      });
    },
    finish() {
      round++;
      clearTimeout(timer);
      if (pending !== null) set(null);
    },
  };
}
