// The dashboard's leave-the-page flags and the order it stops things in
// (#6994, #5182). `destroyed` is set once torn down: the code finds its
// elements by id, so what is still running would draw this view onto the next
// page (#1259). `leaving` ends the window listeners.

export interface PageTeardown {
  /** True once `teardown` has started. */
  destroyed: () => boolean;
  /** Aborted part-way through `teardown`; its signal ends window listeners. */
  leaving: AbortController;
  /**
   * Builds the cleanup to return from the page's setup: marks it destroyed, runs
   * `beforeAbort`, aborts `leaving`, then runs `afterAbort`, each in order.
   */
  teardown: (steps: {
    beforeAbort: Array<() => void>;
    afterAbort: Array<() => void>;
  }) => () => void;
}

export function createPageTeardown(): PageTeardown {
  let destroyed = false;
  const leaving = new AbortController();
  return {
    destroyed: () => destroyed,
    leaving,
    teardown:
      ({ beforeAbort, afterAbort }) =>
      () => {
        destroyed = true;
        for (const step of beforeAbort) step();
        leaving.abort();
        for (const step of afterAbort) step();
      },
  };
}
