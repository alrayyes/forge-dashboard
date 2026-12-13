// One list on the page: what it holds, which page of it shows, and drawing it
// (#6976). The page owns the filters and everything around the list, and hands
// them in.

import type { DashboardStore } from '#lib/data/dashboard-store.svelte.js';
import { prKey } from '#lib/data/pull-key.js';
import type {
  Board,
  Forge,
  IssueItem,
  PullRequestItem,
} from '#lib/data/wire.js';
import {
  setHideDependencyDashboard,
  setHideTitleRegex,
} from '#lib/filter-wiring.js';
import * as Filters from '#lib/filters.js';
import * as Stacks from '#lib/stacks.js';
import type { BoardItem, createBoardDraw, Part } from './board-draw.js';
import { listEntries, listGroups, pageHolding } from './list-layout.js';
import { listMilestoneGroups } from './milestone-groups.js';
import { type RowFields, rowFields } from './row-fields.js';
import { drawTitleRuleNotes } from './title-rule.js';

export type BoardPage = ReturnType<typeof createBoardDraw> & {
  sharedState: ReturnType<typeof Filters.loadState>;
  dashboard: DashboardStore<Forge, PullRequestItem, IssueItem>;
  view: () => string;
  // The list as the server ordered it.
  served: (isPR: boolean) => readonly BoardItem[];
  // The saved issue rules, less what Settings replaces (#1630).
  withSettings: (extra: Record<string, string>) => Record<string, string>;
  setFields: (isPR: boolean, fields: RowFields) => void;
  fields: (isPR: boolean) => RowFields;
  pager: (idPrefix: string, pager: Pager) => void;
  // Around one draw: what is measured before it, and settled after it.
  aroundDraw: (isPR: boolean, container: HTMLElement) => () => void;
  // What the page shows about this list once it is drawn.
  shown: (
    drawn: Drawn,
    setNoResults: (none: boolean) => void,
    emptyId: string,
  ) => void;
  drawn: (isPR: boolean) => void;
  // What the choices offer changed with what a rule hides (#1427).
  choicesChanged: () => void;
};

type Grouping = 'repo' | 'forge' | 'milestone';

type Pager = {
  page: number;
  pages: number;
  onpage: (page: number) => void;
};

export type Drawn = {
  isPR: boolean;
  idPrefix: string;
  container: HTMLElement;
  items: BoardItem[];
  visible: BoardItem[];
};

type State = {
  items: BoardItem[];
  page: number;
  pageSize: number;
  sizeChosen: boolean;
};

export function createBoardFactory(page: BoardPage) {
  const { sharedState, dashboard } = page;

  // The saved grouping, while it would make more than one group over these
  // rows, or for milestone while any is in one. Otherwise the list is flat and
  // the saved choice waits (#4680).
  function groupByFor(rows: BoardItem[], isPR: boolean): Grouping | '' {
    const saved = Filters.groupingFor(sharedState, isPR);
    if (saved === 'milestone')
      return Filters.milestoneGroupOffered(rows as IssueItem[]) ? saved : '';
    const choices = Filters.groupChoices(rows);
    if (saved === 'repo' && choices.repo) return 'repo';
    if (saved === 'forge' && choices.forge) return 'forge';
    return '';
  }

  // A saved Repository sort over rows from one repo is not on offer, so the
  // list falls back to the server's order, the one the select shows. The saved
  // choice waits for more repos (#4680).
  function orderFor(rows: BoardItem[], isPR: boolean): BoardItem[] {
    if (sharedState.view.sort !== 'repo') return rows;
    if (Filters.groupChoices(rows).repo) return rows;
    const served = new Map(
      page.served(isPR).map((item, i) => [Filters.itemKey(item), i]),
    );
    const at = (item: BoardItem) => served.get(Filters.itemKey(item)) ?? 0;
    return [...rows].sort((x, y) => at(x) - at(y));
  }

  return function createBoard(
    containerId: string,
    emptyId: string,
    setNoResults: (none: boolean) => void,
    isPR: boolean,
    idPrefix: string,
    extraState: Record<string, string>,
    onUserChange?: () => void,
  ): Board {
    const state: State = {
      items: [],
      page: 1,
      pageSize: 25,
      sizeChosen: false,
    };
    // Set by a person's page move so the next render speaks the new page
    // (#3450). A filter or size change re-renders without speaking.
    let announcePage = false;

    // What the board filters by. Pull requests have no rules Settings
    // replaces.
    const ruleState = () => (isPR ? extraState : page.withSettings(extraState));
    const matching = () =>
      state.items.filter((item) =>
        Filters.matchesFilters(item, isPR, sharedState.shared, ruleState()),
      );

    // Under a real heading, not a styled div, so a group is announced as
    // structure. Off by default: a chosen mode, not a change to how the flat
    // list reads.
    function groupedParts(items: BoardItem[], groupBy: Grouping): Part[] {
      const groups =
        groupBy === 'milestone'
          ? listMilestoneGroups(items as IssueItem[])
          : listGroups(items, state.items, groupBy, isPR);
      return groups.flatMap((group): Part[] => [
        {
          kind: 'heading',
          heading: {
            group,
            by: groupBy,
            // A milestone's group can span repositories.
            info:
              groupBy === 'milestone'
                ? undefined
                : dashboard.repos.get(Filters.repoKey(group.forge, group.repo)),
            pulls: isPR,
            fields: page.fields(isPR),
          },
        },
        ...group.entries,
      ]);
    }

    // Pages hold whole stacks (#861).
    const pagesFor = (items: BoardItem[]) =>
      Stacks.pagesOf(listEntries(items, state.items, isPR), state.pageSize);

    function setPage(to: number) {
      onUserChange?.();
      state.page = to;
      announcePage = true;
      render();
    }

    function renderPagination(totalPages: number) {
      const wrap = document.getElementById(`${idPrefix}-pagination`);
      if (!wrap) return;

      const needed = totalPages > 1;
      // Once the person has picked a size, the select stays so they can pick
      // another; before that a single page needs no pager (#3400).
      wrap.hidden = !needed && !state.sizeChosen;
      const pages = document.getElementById(`${idPrefix}-pagination-pages`);
      if (!pages) return;
      pages.hidden = !needed;
      page.pager(idPrefix, {
        page: state.page,
        pages: totalPages,
        onpage: setPage,
      });
      if (needed && announcePage) announce(totalPages);
    }

    function announce(totalPages: number) {
      announcePage = false;
      const live = document.getElementById(`${idPrefix}-pagination-live`);
      if (live) live.textContent = `Page ${state.page} of ${totalPages}`;
    }

    const draw = (parts: Part[]) =>
      isPR ? page.drawPulls(parts) : page.drawIssues(parts);

    function drawList(visible: BoardItem[], groupBy: Grouping | '') {
      if (groupBy) {
        // Grouping and pagination stay mutually exclusive: paginating grouped
        // clusters coherently is a bigger problem than either feature's own
        // acceptance criteria asked for, so grouped mode just renders the
        // whole filtered set and the pager hides.
        draw(groupedParts(visible, groupBy));
        const pager = document.getElementById(`${idPrefix}-pagination`);
        if (pager) pager.hidden = true;
        return;
      }
      const pages = pagesFor(visible);
      const totalPages = Math.max(1, pages.length);
      if (state.page > totalPages) state.page = totalPages;
      draw(pages[state.page - 1] ?? []);
      renderPagination(totalPages);
    }

    function renderTitleRuleNotes() {
      if (isPR) return;
      drawTitleRuleNotes(
        idPrefix,
        ruleState().hideTitleRegex,
        () =>
          state.items.filter(
            (item) =>
              Filters.failingFilters(
                item,
                isPR,
                sharedState.shared,
                ruleState(),
              ).join() === 'hideTitleRegex',
          ).length,
      );
    }

    function render() {
      const container = document.getElementById(containerId);
      if (!container) return;
      const visible = orderFor(matching(), isPR);
      const settle = page.aroundDraw(isPR, container);

      const groupBy = groupByFor(visible, isPR);
      page.setFields(
        isPR,
        rowFields(visible, sharedState.shared, groupBy, page.view()),
      );
      drawList(visible, groupBy);
      settle();

      page.shown(
        { isPR, idPrefix, container, items: state.items, visible },
        setNoResults,
        emptyId,
      );
      renderTitleRuleNotes();
      page.drawn(isPR);
    }

    // A change of a rule: from the first page, saved, and the choices offered
    // again before the list is drawn.
    function ruleChanged(col?: string) {
      state.page = 1;
      Filters.saveState(sharedState, col);
      page.choicesChanged();
      render();
    }

    const pageSizeSelect = document.getElementById(
      `${idPrefix}-page-size`,
    ) as HTMLSelectElement | null;
    pageSizeSelect?.addEventListener('change', () => {
      onUserChange?.();
      state.pageSize = Number(pageSizeSelect.value) || 25;
      state.sizeChosen = true;
      state.page = 1;
      render();
    });

    // The two rules only the issues board's markup has. Not generic
    // .col-filter controls: the checkbox is driven by .checked and is on by
    // default.
    function wireRules() {
      const hide = document.getElementById(
        `${idPrefix}-hide-dependency-dashboard`,
      ) as HTMLInputElement | null;
      if (hide) {
        hide.checked = extraState.hideDependencyDashboard === '1';
        hide.addEventListener('change', () => {
          setHideDependencyDashboard(sharedState, hide.checked);
          ruleChanged();
        });
      }

      // The pattern box feeds the same matchesFilters/optionPool path the
      // checkbox does, so the list, count, pages and the other filters'
      // choices follow with no second implementation (#1593).
      const pattern = document.getElementById(
        `${idPrefix}-hide-title-regex`,
      ) as HTMLInputElement | null;
      if (pattern) {
        pattern.value = extraState.hideTitleRegex ?? '';
        pattern.addEventListener('input', () => {
          onUserChange?.();
          setHideTitleRegex(sharedState, pattern.value);
          ruleChanged('hideTitleRegex');
        });
      }
    }
    wireRules();

    return {
      setItems: (items, keepPage) => {
        state.items = items;
        if (!keepPage) state.page = 1;
        render();
      },
      replaceItems: (items) => {
        state.items = items;
      },
      render,
      resetPage: () => {
        onUserChange?.();
        state.page = 1;
      },
      find: (key) => state.items.find((item) => prKey(item) === key),
      showPageOf: (key) => {
        // Grouped mode has no pages: every filtered row is on screen.
        const visible = matching();
        if (groupByFor(visible, isPR)) return null;
        const found = pageHolding(pagesFor(visible), key);
        if (found === 0 || found === state.page) return null;
        state.page = found;
        render();
        return found;
      },
    };
  };
}
