// Keeps the pull request list drawn into the board's element, and puts into
// each row what the board built by hand for it. A row that stays keeps its
// element, so the last draw's work on it is undone first.

import { type ComponentProps, mount } from 'svelte';
import type { Dated } from '#lib/data/activity.js';
import { listenCiPill } from '#lib/ui/ci-pill-listen.js';
import type AuthorAndTimes from './AuthorAndTimes.svelte';
import { type HeadingProps, headingLine } from './heading-line.js';
import { keepingFocus } from './keep-focus.js';
import { createKeyedList } from './keyed-list.svelte.js';
import { mergeIsSolid } from './one-solid.js';
import PullList, {
  type PullLine,
  type PullRowLine,
  type PullRowProps,
} from './PullList.svelte';
import { type RowLayout, rowNotes } from './place-notes.js';

/** What the board builds by hand for a pull request row. */
interface BuiltNodes {
  /** The waiting chip, for its slot. */
  wait: HTMLElement | null;
  /** The row's controls, in order, for the action bar: those ahead of the
   * ones the row draws itself, and those after its Renovate or Dependabot
   * control. */
  leading: HTMLElement[];
  actions: HTMLElement[];
  /** The button that clears the status block's warning (#1943). */
  fix: HTMLElement | null;
}

/** A row once drawn, with the two cells the board still writes into. */
export interface DrawnRow {
  row: HTMLElement;
  titleCell: HTMLElement;
  statusCell: HTMLElement;
}

/** A row as the board says it: the list adds the rest. */
export interface PullRow<T> {
  row: Omit<PullRowLine<T>, 'ago' | 'dated' | 'actions'>;
  built: BuiltNodes;
  /** Called each time the row has been drawn and filled. */
  drawn?: (drawn: DrawnRow) => void;
}

/** A line of the list as the board says it. */
export type PullPart<T> =
  | { kind: 'heading'; heading: HeadingProps }
  | ({ kind: 'row' } & PullRow<T>)
  | {
      kind: 'stack';
      /** A member the filters left out is not `matched`. */
      members: (PullRow<T> & { matched: boolean })[];
    }
  | { kind: 'same-title'; members: (PullRow<T> & { matched: boolean })[] };

type Filled<T> = PullRow<T> & { matched?: boolean };

// What the list put on a row, to be taken off before the next draw.
interface Filling {
  place: ReturnType<typeof rowNotes>;
  built: BuiltNodes;
  waitSlot: HTMLElement;
  why: HTMLElement | null;
}

const ROWS = ':scope > .row, :scope > div.stack-group > ol > li > .row';

const within = (row: HTMLElement, selector: string) =>
  row.querySelector<HTMLElement>(selector) as HTMLElement;

/** Puts the controls the board built into their places in a row. */
function placeControls(
  row: HTMLElement,
  built: BuiltNodes,
  mergeAction: PullRowLine<unknown>['mergeAction'],
) {
  // In a bar of its own: on a phone it is the card's last tier, after a
  // divider; on a wider screen the bar adds no box of its own.
  if (built.leading.length > 0) {
    // The auto-merge toggle stays first (#6429).
    const bar = within(row, '.row-action-bar');
    const toggle = bar.querySelector(':scope > .row-action-toggle');
    if (toggle) toggle.after(...built.leading);
    else bar.prepend(...built.leading);
  }
  // A live Merge is the row's solid button and stands last, in the
  // right-hand slot (#5886): what the board builds goes in before it.
  const bar = within(row, '.row-action-bar');
  const solidMerge = mergeIsSolid(mergeAction) ? bar.lastElementChild : null;
  for (const action of built.actions) bar.insertBefore(action, solidMerge);
  if (built.fix) within(row, '.status-area-fix').appendChild(built.fix);
}

/** Dims a row the filters left out, and returns the words that say why. */
function dim(row: HTMLElement, titleCell: HTMLElement): HTMLElement {
  row.classList.add('stack-dim');
  const why = document.createElement('span');
  why.className = 'sr-only';
  why.textContent = "Doesn't match the filters.";
  titleCell.appendChild(why);
  return why;
}

/** What each row's key was said with, a key drawn twice in the order said. */
function saidByKey<T>(parts: PullPart<T>[]): Map<string, Filled<T>[]> {
  const said = new Map<string, Filled<T>[]>();
  for (const part of parts) {
    if (part.kind === 'heading') continue;
    for (const member of part.kind === 'row' ? [part] : part.members) {
      const key = member.row.rowKey;
      said.set(key, [...(said.get(key) ?? []), member]);
    }
  }
  return said;
}

export function createPullRows() {
  const fillings = new WeakMap<HTMLElement, Filling>();
  // The row's own pill is set up once per element, so its click looks up what
  // the last draw said it opens.
  const openers = new WeakMap<HTMLElement, (button: HTMLElement) => void>();

  /** Puts a row back as Svelte drew it. */
  function empty(row: HTMLElement) {
    const filling = fillings.get(row);
    if (!filling) return;
    fillings.delete(row);
    const { place, built, waitSlot, why } = filling;
    place.restore();
    // Whatever else has been put in the slot beside the board's chip, too.
    waitSlot.replaceChildren();
    for (const node of [...built.leading, ...built.actions, built.fix, why])
      node?.remove();
    row.classList.remove('stack-dim');
    // keepFocusAcross lends a slot to the control that stood in for another.
    for (const lent of row.querySelectorAll<HTMLElement>(
      '[data-focus-slot]:not([data-own-focus-slot])',
    ))
      delete lent.dataset.focusSlot;
  }

  function fill<T>(
    row: HTMLElement,
    said: Filled<T>,
    layout: RowLayout,
    listenBadges: (within: Element) => void,
  ) {
    const at = (selector: string) => within(row, selector);
    const titleCell = at(':scope > .title-cell');
    const statusCell = at(':scope > .row-meta > .status-cell');
    const waitSlot = at('.wait-slot');
    const pill = at('.ci-slot > .ci-pill');
    const { onopen, wire } = said.row.ci;
    if (onopen) openers.set(pill, onopen);
    // The row's own pill first, with what its click opens: it is set up once
    // per element, and the badges listen for less.
    listenCiPill(
      pill,
      onopen ? (button) => openers.get(button)?.(button) : undefined,
      wire,
    );
    listenBadges(titleCell);
    // The slot takes room only while a chip is in it (#4590). It follows the
    // status in the markup, and on a phone and a narrow list that is the
    // order on screen (#3264). On a list wide enough for the one-line row the
    // status block moves under the title, so a bot's rebase button in it
    // takes Tab before the CI pill. That matches the screen. The comment count
    // is in the title cell (#8473), so it comes before all of them. Update
    // branch is in the action column and comes after the pills
    // (dashboard-pr-row-centering.component.ts pins it).
    const { built } = said;
    if (built.wait) waitSlot.appendChild(built.wait);
    placeControls(row, built, said.row.mergeAction);
    const place = rowNotes(row);
    const filling: Filling = { place, built, waitSlot, why: null };
    fillings.set(row, filling);
    place(layout);
    said.drawn?.({ row, titleCell, statusCell });
    if (said.matched === false) {
      // Kept so the stack stays whole, but not what was asked for.
      filling.why = dim(row, titleCell);
    }
  }

  return {
    /** Moves a row's nodes to where `layout` wants them; nothing for any
     * other element. */
    placeNotes(row: HTMLElement, layout: RowLayout) {
      fillings.get(row)?.place(layout);
    },
    list<T>(
      target: HTMLElement,
      page: Pick<ComponentProps<typeof AuthorAndTimes>, 'ago'> & {
        /** Which date the cells show, asked at each draw (the list's sort). */
        dated?: () => Dated;
      } & Pick<PullRowProps<T>, 'titleHover' | 'prefetch'>,
      listenBadges: (within: Element) => void,
    ) {
      const list = createKeyedList<PullLine<T>>((lines) =>
        mount(PullList<T>, {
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

      // A copy of each item and of `ago` is what tells a kept row that
      // everything is said again.
      function rowLine({ row, built }: PullRow<T>): PullRowLine<T> {
        return {
          ...row,
          item: { ...row.item },
          review: { ...row.review, item: { ...row.review.item } },
          actions:
            built.leading.length + built.actions.length > 0 ||
            row.autoMerge !== null,
          ago: (iso: string) => page.ago(iso),
          dated: page.dated?.() ?? 'updated',
        };
      }

      function lineFor(said: PullPart<T>): PullLine<T> {
        if (said.kind === 'heading') return headingLine(said.heading);
        if (said.kind === 'row')
          return {
            key: `row ${said.row.rowKey}`,
            kind: 'row',
            row: rowLine(said),
          };
        if (said.kind === 'same-title')
          return {
            key: `same-title ${said.members[0]?.row.rowKey}`,
            kind: 'same-title',
            members: said.members.map((member) => {
              const row = rowLine(member);
              return { item: row.item, row };
            }),
          };
        return {
          key: `stack ${said.members[0]?.row.rowKey}`,
          kind: 'stack',
          members: said.members.map((member) => {
            const row = rowLine(member);
            return { item: row.item, matched: member.matched, row };
          }),
        };
      }

      const rows = () => [...target.querySelectorAll<HTMLElement>(ROWS)];

      return {
        /** Draws the list as `parts` has it, keeping the rows that stay and the
         * focus, and puts their moving nodes where `layout` wants them. */
        draw(parts: PullPart<T>[], layout: RowLayout) {
          // Around all of it: putting the moved nodes back and where they
          // go can take the focus off them too.
          keepingFocus(target, () => {
            for (const row of rows()) empty(row);
            list.draw(parts.map(lineFor));
            // By key and not by place: should the update not have run, nothing
            // built for one row goes into another.
            const said = saidByKey(parts);
            for (const row of rows()) {
              const next = said.get(row.dataset.prKey ?? '')?.shift();
              if (next !== undefined) fill(row, next, layout, listenBadges);
            }
          });
        },
        destroy: list.destroy,
      };
    },
  };
}
