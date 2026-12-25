// What the Hidden group shows of the hidden pull requests (#6513): the ones
// the page's active filters let through, in the page's sort, as the main list
// treats its own rows. It sits beside hidden-list-rows.ts because a feature
// may not import another feature, and the filters are one.
import type { Retyped } from './data/api.js';
import type { FilterableItem } from './data/filterable-item.js';
import { sortItems } from './data/stable-rows.js';
import { matchesFilters } from './features/filters/index.js';

type Filters = {
  shared: Record<string, string>;
  pr: Record<string, string>;
  view: Record<string, string>;
};

type Hidden = Retyped<
  'PullRequest',
  {
    forge: string;
    repo: string;
    number: number;
    title: string;
    author?: string;
    createdAt?: string;
    updatedAt?: string;
    labels?: Retyped<'Label', { name: string; color?: string }>[];
  }
>;

// The row a hidden pull request is filtered as: what the server holds, with
// the fields a filter reads given an empty value when it holds none.
const filterable = (pr: Hidden): FilterableItem =>
  ({
    ...pr,
    author: pr.author ?? '',
    createdAt: pr.createdAt ?? '',
    updatedAt: pr.updatedAt ?? '',
    labels: pr.labels ?? [],
  }) as FilterableItem;

export function hiddenLens<T extends Hidden>(
  filters: Filters,
  pulls: readonly T[],
): T[] {
  const listed = pulls.filter((pr) =>
    matchesFilters(filterable(pr), true, filters.shared, filters.pr),
  );
  // A missing createdAt compares as an invalid date, which keeps the order.
  return sortItems(listed as (T & { createdAt: string })[], filters.view.sort);
}
