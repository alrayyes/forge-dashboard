// Close pull request's own part of the dialog footer (#6182): below the other
// actions, under a divider, so it isn't where a dialog's Close is looked for.

import { el } from '#lib/ui/dom.js';

const HEADING_ID = 'dlg-close-heading';

export function closeSection(close: HTMLElement): HTMLElement {
  const section = el('section', 'details-close-section');
  section.setAttribute('aria-labelledby', HEADING_ID);
  const heading = el('h3', 'details-close-heading', 'Close without merging');
  heading.id = HEADING_ID;
  section.append(heading, close);
  return section;
}
