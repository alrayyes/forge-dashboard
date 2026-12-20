/** A page button, or a gap between two, which has no page. */
export type PageItem = { key: number | string; page: number | null };

const EVERY_NUMBER_UP_TO = 7;

/** The first, last, current and neighbouring pages of a long list. */
export function pageItems(current: number, pages: number): PageItem[] {
  const near = [1, current - 1, current, current + 1, pages];
  const shown =
    pages <= EVERY_NUMBER_UP_TO
      ? Array.from({ length: pages }, (_, i) => i + 1)
      : [...new Set(near.filter((n) => n >= 1 && n <= pages))];

  const items: PageItem[] = [];
  let before = 0;
  for (const page of shown) {
    // An ellipsis standing for one page saves no room, so that page shows.
    if (page - before === 2) items.push({ key: before + 1, page: before + 1 });
    else if (page - before > 2)
      items.push({ key: `gap-${before}`, page: null });
    items.push({ key: page, page });
    before = page;
  }
  return items;
}
