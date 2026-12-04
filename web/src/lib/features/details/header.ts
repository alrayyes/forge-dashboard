// The words a header with no row behind it puts in its status chip.
export const STATE_WORDS = {
  open: 'Open',
  closed: 'Closed',
  merged: 'Merged',
};

// Who opened the item, as the header's byline says it.
export type Byline = {
  label: string;
  name: string;
  avatar?: string;
  url?: string;
};

// Puts a node the row's builders made into the header. A node already in
// place stays put: moving it would drop keyboard focus from inside it
// whenever the dialog redraws for another reason (the details arriving).
export const adopt = (content: HTMLElement) => (node: HTMLElement) => {
  if (node.firstChild !== content || node.childNodes.length !== 1)
    node.replaceChildren(content);
};
