// Whether the list pages' filters are open above phone width (#5896): one
// setting for all five overview pages, shut on a first visit. The attribute on
// <html> is what style.css reads; app.html sets it before the first paint.

const KEY = 'forge-board-filters-open';
const ATTRIBUTE = 'data-filters-open';

// Only ever opens: a fresh document starts shut, and where storage is refused
// the attribute is all that remembers a choice from one page to the next.
export function restoreFiltersPanel() {
  try {
    if (localStorage.getItem(KEY) === 'yes') {
      document.documentElement.setAttribute(ATTRIBUTE, '');
    }
  } catch {
    // Storage is refused: what the page already shows stands.
  }
}

export const filtersPanelOpen = () =>
  document.documentElement.hasAttribute(ATTRIBUTE);

export function setFiltersPanelOpen(open: boolean) {
  document.documentElement.toggleAttribute(ATTRIBUTE, open);
  try {
    localStorage.setItem(KEY, open ? 'yes' : 'no');
  } catch {
    // Kept for this visit only.
  }
}
