// One header bulk button (rebase all, update all, rerun all): whether its
// block is drawn, its label, and whether it reads as pending or busy. Takes
// the document and the page's focus move, so nothing here reaches into the
// page.
export function drawBulkButton(
  button: HTMLButtonElement,
  state: { show: boolean; label: string; pending: boolean; busy: boolean },
  page: { doc: Pick<Document, 'activeElement'>; focusFilterBar: () => void },
): void {
  const block = button.parentElement;
  if (block) {
    // A button that vanishes under focus would drop it to the body.
    if (!state.show && !block.hidden && block.contains(page.doc.activeElement))
      page.focusFilterBar();
    block.hidden = !state.show;
  }
  button.textContent = state.label;
  // aria-disabled, not disabled: a pending button keeps focus (#690).
  if (state.pending) button.setAttribute('aria-disabled', 'true');
  else button.removeAttribute('aria-disabled');
  button.toggleAttribute('data-busy', state.busy);
}
