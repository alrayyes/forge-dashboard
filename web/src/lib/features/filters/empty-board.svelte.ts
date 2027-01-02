// The message over a pull request or issue list the filters emptied (#6126),
// kept apart from Dashboard.svelte (#5182): whether each list is empty, what
// is set, and the props EmptyResults draws from them.

import type { PillGroup } from '#lib/data/pill-groups.js';
import { isOn } from '#lib/ui/toggle-state.js';
import { ISSUE_SETTINGS_HREF } from '../../data/settings-links.js';
import type { FilterChip } from './active-filters.js';
import {
  causesFromChips,
  type EmptyCause,
  type EmptyView,
  emptyView,
} from './empty-results.js';
import { failingFilters } from './matching.js';

type View = 'pulls' | 'bots' | 'releases' | 'issues';
type Kind = 'pr' | 'issue';

const NOUN: Record<string, string> = {
  issues: 'issues',
  releases: 'release pull requests',
  bots: 'bot pull requests',
};

// The group's selected pill, where a reset leaves focus: All, or the value
// every result shares, shown in its place (#8585). Where the pills are in the
// closed Filters sheet it is the button that opens it.
function selectedPill(group: PillGroup): HTMLElement | null {
  const pill = document.querySelector<HTMLElement>(
    `[data-group="${group}"] .quick-pill[aria-checked="true"]`,
  );
  return pill && pill.getClientRects().length > 0
    ? pill
    : document.getElementById('filters-button');
}

// The Issues page's own rules sit beside its list, not in the filter bar. A
// rule is named only while it hides an issue, so the default "hide Dependency
// Dashboard" is not read out when there is none to hide.
type FilterableItem = Parameters<typeof failingFilters>[0];

export interface IssueRules {
  items: FilterableItem[];
  shared: Record<string, string>;
  // What the page filters by, the settings' replacements applied.
  rules: Record<string, string>;
  // Controls the settings replace are not on the page.
  settingsHideDependencyDashboard: boolean;
  settingsIgnoreTitles: boolean;
}

const fire =
  (id: string, type: string, set: (el: HTMLInputElement) => void) => () => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el) return;
    set(el);
    el.dispatchEvent(new Event(type, { bubbles: true }));
  };

function issueCauses(r: IssueRules): EmptyCause[] {
  const hides = (rule: string) =>
    r.items.some((i) =>
      failingFilters(i, false, r.shared, r.rules).includes(rule),
    );
  const causes: EmptyCause[] = [];
  // A rule the settings apply has no control on this page, so its reset is
  // the settings page that holds it.
  const inSettings = (label: string): EmptyCause => ({
    label: `${label} (your settings)`,
    reset: 'Open Settings',
    clear: () => {
      location.href = ISSUE_SETTINGS_HREF;
    },
  });
  if (hides('hideDependencyDashboard'))
    causes.push(
      r.settingsHideDependencyDashboard
        ? inSettings('Hide Dependency Dashboard')
        : {
            label: 'Hide Dependency Dashboard',
            reset: 'Show dependency dashboards',
            // A press turns it off, and the page's own click handler redraws.
            clear: () => {
              const el = document.getElementById(
                'issue-hide-dependency-dashboard',
              );
              if (isOn(el)) el?.click();
            },
            focus: () =>
              document.getElementById('issue-hide-dependency-dashboard'),
          },
    );
  if (hides('hideTitleRegex'))
    causes.push(
      r.settingsIgnoreTitles
        ? inSettings('Hidden titles')
        : {
            label: `Hidden titles ${r.rules.hideTitleRegex}`,
            reset: 'Clear hidden-title pattern',
            clear: fire('issue-hide-title-regex', 'input', (el) => {
              el.value = '';
            }),
            focus: () => document.getElementById('issue-hide-title-regex'),
          },
    );
  return causes;
}

// What emptied a list can be any filter set, the title box included.
export function pageCauses(
  chips: FilterChip[],
  title?: string,
  issues?: IssueRules,
): EmptyCause[] {
  const causes = causesFromChips(chips, selectedPill);
  if (title)
    causes.push({
      label: `Title "${title}"`,
      reset: 'Clear title search',
      clear: () => document.getElementById('title-filter-clear')?.click(),
      focus: () => document.getElementById('title-filter'),
    });
  if (issues) causes.push(...issueCauses(issues));
  return causes;
}

export function createEmptyBoard(
  issueRules: () =>
    | false
    | ((extra: Record<string, string>) => Record<string, string>),
) {
  let causes = $state.raw<EmptyCause[]>([]);
  const empty = $state({ pr: false, issue: false });
  const key = (list: EmptyCause[]) => list.map((c) => c.label).join('|');
  return {
    // Whether a list has rows the filters leave out and none to show.
    set(kind: Kind, value: boolean) {
      empty[kind] = value;
    },
    // Read again on each render, so a changed title is named.
    draw(
      chips: FilterChip[],
      sharedState: {
        shared: Record<string, string>;
        issue: Record<string, string>;
      },
      dashboard: {
        issues: FilterableItem[];
        settingsHideDependencyDashboard: boolean;
        settingsIgnoreTitles: boolean;
      },
    ) {
      const withSettings = issueRules();
      const next = pageCauses(
        chips,
        sharedState.shared.title,
        withSettings
          ? {
              items: dashboard.issues,
              shared: sharedState.shared,
              rules: withSettings(sharedState.issue),
              settingsHideDependencyDashboard:
                dashboard.settingsHideDependencyDashboard,
              settingsIgnoreTitles: dashboard.settingsIgnoreTitles,
            }
          : undefined,
      );
      if (key(next) !== key(causes)) causes = next;
    },
    props(
      kind: Kind,
      view: View,
    ): {
      id: string;
      empty: boolean;
      view: EmptyView;
    } {
      return {
        id: `${kind}-no-results`,
        empty: empty[kind],
        view: emptyView(NOUN[view] ?? 'pull requests', causes),
      };
    },
  };
}
