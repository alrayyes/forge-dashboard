// A tap on a tab starts a client-side navigation that first fetches the next
// page's code. On a weak connection that fetch can hang, and the tap then
// looks ignored. This follows one navigation: it names the page being opened
// so the tab can show it, and if the move has not finished in time it gives
// up and loads the page the plain way, which the browser shows progress for.

export const STALL_MS = 4000;

export interface StallGuard {
  /** The path being opened, or null when no navigation is waiting. */
  readonly pending: string | null;
  start(path: string, href: string): void;
  finish(): void;
}

export function createStallGuard(options: {
  ms?: number;
  /** Whether the move is still waiting: a cancelled one is left alone. */
  waiting?: () => boolean;
  load: (href: string) => void;
  onChange?: () => void;
}): StallGuard {
  let pending: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const set = (value: string | null) => {
    pending = value;
    options.onChange?.();
  };
  return {
    get pending() {
      return pending;
    },
    start(path, href) {
      clearTimeout(timer);
      set(path);
      timer = setTimeout(() => {
        if (pending === null) return;
        if (options.waiting?.() === false) return set(null);
        options.load(href);
      }, options.ms ?? STALL_MS);
    },
    finish() {
      clearTimeout(timer);
      if (pending !== null) set(null);
    },
  };
}
