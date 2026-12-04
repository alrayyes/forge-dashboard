// The dashboard page's late hooks: what runs when a saved drafts choice
// arrives after the first fetch, and when the time zone changes. Each takes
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
