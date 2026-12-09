// The dashboard page's late hooks: what runs when a saved drafts choice
// arrives after the first fetch, when the time zone changes, and each second. Each takes
// the page's functions, so nothing here reaches into the page.

// A saved choice that arrives after the first fetch (the server's copy beating
// a stale cookie) needs the toggle moved and the data and the stream redone.
export function syncDraftsPreference(page: {
  syncToggle: () => void;
  draftsChanged: () => void;
}): () => void {
  return () => {
    page.syncToggle();
    page.draftsChanged();
  };
}

// The saved time zone arrives after the first render, and Settings can change
// it: redraw everything that shows a reset time (#996). Returns what ends the
// subscription.
export function redrawOnTimezoneChange(page: {
  subscribe: (listener: () => void) => () => void;
  generatedAt: () => string | null;
  renderBanner: () => void;
  renderBoard: () => void;
}): () => void {
  return page.subscribe(() => {
    if (!page.generatedAt()) return; // nothing drawn yet; the first snapshot reads the zone
    page.renderBanner();
    page.renderBoard();
  });
}

// What the page redraws once a second: feedback countdowns, queued reset
// times and the rate-limit banner. Each step is the page's own function.
// Returns what stops it; the timer functions are injectable for the test.
export function everySecond(
  steps: Array<() => void>,
  timer: {
    repeat: (fn: () => void, ms: number) => unknown;
    clear: (id: unknown) => void;
  } = {
    repeat: (fn, ms) => setInterval(fn, ms),
    clear: (id) => clearInterval(id as ReturnType<typeof setInterval>),
  },
): () => void {
  const id = timer.repeat(() => {
    for (const step of steps) step();
  }, 1000);

  return () => timer.clear(id);
}
