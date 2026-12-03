// Keeps the issue list drawn into the board's element. The board's code is not
// Svelte's: it says what the list holds, and reads the rows straight after.

import { type ComponentProps, flushSync, mount, unmount } from 'svelte';
import { uniqueKeys } from '#lib/ui/unique-keys.js';
import IssueList, { type IssueLine } from './IssueList.svelte';
import type IssueRow from './IssueRow.svelte';

type RowProps<T> = ComponentProps<typeof IssueRow<T>>;
type PageProps = 'ago' | 'titleHover' | 'prefetch';
type Line<T> = IssueLine<T>;

/** A line of the list as the board says it: the list adds the rest. */
export type IssuePart<T> =
  | Omit<Extract<Line<T>, { kind: 'heading' }>, 'key'>
  | { kind: 'row'; row: Omit<RowProps<T>, PageProps> };

export function createIssueList<T>(
  target: HTMLElement,
  page: Pick<RowProps<T>, PageProps>,
  // Called with the list's element once what was said is on screen.
  drawn: (list: HTMLElement) => void,
) {
  let lines = $state.raw<Line<T>[]>([]);
  let part: ReturnType<typeof mount> | undefined;

  // A new draw says everything again: the times have moved on, and so may
  // what the page knows beside the item. A copy of the item and of `ago` is
  // what tells a kept row so.
  function lineFor(said: IssuePart<T>): Line<T> {
    if (said.kind === 'heading') {
      const { group, info } = said.heading;
      return {
        key: `heading ${group.forge} ${group.repo} ${group.name}`,
        kind: 'heading',
        heading: { ...said.heading, info: info && { ...info } },
      };
    }
    return {
      key: `row ${said.row.rowKey}`,
      kind: 'row',
      row: {
        ...said.row,
        item: { ...said.row.item },
        ago: (iso: string) => page.ago(iso),
      },
    };
  }

  function show(next: Line<T>[]) {
    lines = next;
    if (!part) {
      part = mount(IssueList<T>, {
        target,
        props: {
          get lines() {
            return lines;
          },
          titleHover: page.titleHover,
          prefetch: page.prefetch,
        },
      });
    } else {
      // The board reads the rows in this turn. The flush runs whatever else on
      // the page is waiting too: a fault in that is reported, and does not stop
      // the board (#5265).
      try {
        flushSync();
      } catch (error) {
        reportError(error);
      }
    }
    drawn(target);
  }

  // Each line's key is numbered, so that two of one name are both drawn.
  function numbered(next: Line<T>[]) {
    const keys = uniqueKeys(next.map((line) => line.key));
    return next.map((line, i) => ({ ...line, key: keys[i] }));
  }
  const unnumbered = (key: string) => key.slice(key.indexOf(':') + 1);

  return {
    /** Draws the list as `parts` has it, keeping the rows that stay. */
    draw(parts: IssuePart<T>[]) {
      show(numbered(parts.map(lineFor)));
    },
    /** Draws these rows again where they stand; one not listed is ignored. */
    replace(parts: IssuePart<T>[]) {
      const next = new Map(parts.map(lineFor).map((line) => [line.key, line]));
      show(
        lines.map((line) => {
          const fresh = next.get(unnumbered(line.key));
          return fresh ? { ...fresh, key: line.key } : line;
        }),
      );
    },
    destroy() {
      if (part) void unmount(part);
      part = undefined;
    },
  };
}
