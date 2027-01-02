// "/" focuses the title search, as on GitHub. It takes the document and the
// box, so nothing here reaches into the page.

type Doc = {
  addEventListener: (
    type: 'keydown',
    listener: (e: KeyboardEvent) => void,
  ) => void;
  removeEventListener: (
    type: 'keydown',
    listener: (e: KeyboardEvent) => void,
  ) => void;
};

type Box = { focus: () => void; getClientRects: () => { length: number } };

// Only when nothing editable has focus and no modifier is held, so typing a
// slash into a field, or a browser/OS shortcut, is untouched. Returns what
// takes the listener off the document.
export function focusTitleSearchOnSlash(
  doc: Doc,
  titleSearch: Box | null,
): () => void {
  function onSlashShortcut(e: KeyboardEvent) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)
      return;
    const t = e.target;
    if (
      t instanceof HTMLElement &&
      (t.isContentEditable ||
        t instanceof HTMLInputElement ||
        t instanceof HTMLTextAreaElement ||
        t instanceof HTMLSelectElement)
    )
      return;
    // A hidden box can't take focus, so the key is left to the page (#3823).
    if (!titleSearch || titleSearch.getClientRects().length === 0) return;
    e.preventDefault();
    titleSearch.focus();
  }
  doc.addEventListener('keydown', onSlashShortcut);
  return () => doc.removeEventListener('keydown', onSlashShortcut);
}
