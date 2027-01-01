// Keeps the issue list drawn into the board's element.

import { type ComponentProps, mount } from 'svelte';
import type { Dated } from '#lib/data/activity.js';
import { headingLine } from './heading-line.js';
import IssueList, { type IssueLine } from './IssueList.svelte';
import type IssueRow from './IssueRow.svelte';
import { keepingFocus } from './keep-focus.js';
import { createKeyedList } from './keyed-list.svelte.js';

type RowProps<T> = ComponentProps<typeof IssueRow<T>>;
type PageProps = 'ago' | 'titleHover' | 'prefetch';
type Line<T> = IssueLine<T>;

/** A line of the list as the board says it: the list adds the rest. */
export type IssuePart<T> =
  | Omit<Extract<Line<T>, { kind: 'heading' }>, 'key'>
  | { kind: 'row'; row: Omit<RowProps<T>, PageProps | 'dated'> };

export function createIssueList<T>(
  target: HTMLElement,
  page: Pick<RowProps<T>, PageProps> & {
    /** Which date the cells show, asked at each draw (the list's sort). */
    dated?: () => Dated;
  },
  // Called with the list's element once what was said is on screen.
  drawn: (list: HTMLElement) => void,
) {
  const list = createKeyedList<Line<T>>((lines) =>
    mount(IssueList<T>, {
      target,
      props: {
        get lines() {
          return lines();
        },
        titleHover: page.titleHover,
        prefetch: page.prefetch,
      },
    }),
  );

  // A new draw says everything again: the times have moved on, and so may
  // what the page knows beside the item. A copy of the item and of `ago` is
  // what tells a kept row so.
  function lineFor(said: IssuePart<T>): Line<T> {
    if (said.kind === 'heading') return headingLine(said.heading);
    return {
      key: `row ${said.row.rowKey}`,
      kind: 'row',
      row: {
        ...said.row,
        item: { ...said.row.item },
        ago: (iso: string) => page.ago(iso),
        // A closed issue is dated by when it closed, whatever the sort.
        dated: said.row.closed ? 'closed' : (page.dated?.() ?? 'updated'),
      },
    };
  }

  return {
    /** Draws the list as `parts` has it, keeping the rows that stay and the
     * focus. */
    draw(parts: IssuePart<T>[]) {
      keepingFocus(target, () => list.draw(parts.map(lineFor)));
      drawn(target);
    },
    /** Draws these rows again where they stand; one not listed is ignored. */
    replace(parts: IssuePart<T>[]) {
      list.replace(parts.map(lineFor));
      drawn(target);
    },
    destroy: list.destroy,
  };
}
