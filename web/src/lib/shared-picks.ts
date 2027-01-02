import { sharedChoice } from '#lib/data/shared-choice.js';
import type { FilterRow } from './data/filterable-item.js';
import {
  MILESTONE_CONFIG,
  milestoneChoices,
} from './features/filters/index.js';
import {
  authorChoices,
  distinctValues,
  type HeldPick,
  heldPickIfUnoffered,
  reconcilePick,
  releaseHeld,
  repoChoices,
  type SharedFilterState,
  touchKey,
} from './filters';
import {
  AUTHOR_CONFIG,
  joinLabels,
  type LabelFilterControl,
  labelKey,
  mountLabelFilter,
  mountPickFilter,
  type PickChoice,
  type PickFilterControl,
  parsePick,
  REPO_CONFIG,
} from './label-filter';
import { labelChipColors } from './ui/label-color';

// The Label, Repo and Author controls of the shared filter bar, and the work
// the Dashboard and Insights pages both do around them: mounting them, offering
// each the choices the others leave, setting aside a saved pick the page does
// not offer, and redrawing a control only when what it shows has changed.

export type PickKey = 'label' | 'repo' | 'author' | 'milestone';

export interface PickHosts {
  label?: HTMLElement | null;
  repo?: HTMLElement | null;
  author?: HTMLElement | null;
  milestone?: HTMLElement | null;
}

// The items each control offers from: the pool with every other filter
// applied but its own.
export type PickPools = (key: PickKey) => FilterRow[];

// For a page that draws one kind of item at a time (#8418): every kind it
// draws, so that a pick the shown one has nothing for is kept and stays listed.
// `settled` is false while some of those items are still being read, and then
// no pick is set aside.
export interface PickElsewhere {
  pools: PickPools;
  settled: boolean;
}

// What a control draws, the shown choices and any picked one that is only
// elsewhere, and every value a saved pick may still name.
function withElsewhere(
  state: SharedFilterState,
  key: PickKey,
  pools: PickPools,
  choicesOf: (pool: FilterRow[]) => PickChoice[],
  elsewhere: PickElsewhere | undefined,
) {
  const shown = choicesOf(pools(key));
  const picked = parsePick(state.shared[key]);
  // The other kind's items only say where a pick may still be. Working their
  // choices out is a pass over every one of them (#8702).
  const other =
    elsewhere && picked.length ? choicesOf(elsewhere.pools(key)) : [];
  const have = new Set(shown.map((c) => labelKey(c.value)));
  const missing = other.filter(
    (c) => !have.has(labelKey(c.value)) && picked.includes(labelKey(c.value)),
  );
  return {
    drawn: [...shown, ...missing],
    known: [...shown, ...other].map((c) => c.value),
  };
}

// A pick filter is drawn while it has an entry to list (#6171), or holds a
// pick the reader may want to clear (#3496). With neither there is nothing to
// open (#8494).
export function pickFilterVisible(choices: number, picked: number): boolean {
  return choices > 0 || picked > 0;
}

const FOCUSABLE = 'button, select, input, a[href]';

function focusableIn(
  start: Element | null,
  dir: 'previousElementSibling' | 'nextElementSibling',
): HTMLElement | null {
  for (let el = start; el; el = el[dir]) {
    if (!(el instanceof HTMLElement) || el.hidden) continue;
    const target = el.matches(FOCUSABLE)
      ? el
      : el.querySelector<HTMLElement>(FOCUSABLE);
    if (target && !(target as HTMLButtonElement).disabled) return target;
  }
  return null;
}

// Hides or shows a pick filter's host. When it hides with focus inside, focus
// goes to the nearest control before it (else after it), then to `fallback`
// (the filter bar), not the page body. `hadFocus` is whether focus was inside
// before the control redrew: a redraw that replaces the focused button has
// already dropped it to the body by the time this runs (#4748).
function setVisible(
  host: HTMLElement | null | undefined,
  visible: boolean,
  hadFocus: boolean,
  fallback?: (from: Element) => void,
) {
  if (!host || host.hidden === !visible) return;
  const handOff =
    !visible && (hadFocus || host.contains(document.activeElement));
  const next = handOff
    ? (focusableIn(host.previousElementSibling, 'previousElementSibling') ??
      focusableIn(host.nextElementSibling, 'nextElementSibling'))
    : null;
  host.hidden = !visible;
  // After the host is hidden, so the bar's search for a control that is drawn
  // does not land on this one.
  if (next) next.focus({ preventScroll: true });
  else if (handOff) fallback?.(host);
}

export class SharedPicks {
  label: LabelFilterControl | null = null;
  repo: PickFilterControl | null = null;
  author: PickFilterControl | null = null;
  milestone: PickFilterControl | null = null;
  // What the controls offer now, for the filter chips and summaries.
  repoChoices: PickChoice[] = [];
  authorChoices: PickChoice[] = [];
  labelChoices: PickChoice[] = [];
  milestoneChoices: PickChoice[] = [];
  private labelColors: ReadonlyMap<string, string> = new Map();
  private drawn: Partial<Record<PickKey, string>> = {};
  // What the last refresh would hold once everything it offers from is read.
  unsettled: HeldPick[] = [];

  constructor(
    // A repo's logo by forge-qualified key.
    private readonly logoFor: (key: string) => string | undefined,
    // Where focus goes when a control hides under it and has no neighbour to
    // hand it to: the page's filter bar.
    private readonly focusBar?: (from: Element) => void,
  ) {}

  private hosts: PickHosts = {};

  mount(hosts: PickHosts, onPick: (key: PickKey, next: string[]) => void) {
    if (hosts.label)
      this.label = mountLabelFilter(hosts.label, (next) =>
        onPick('label', next),
      );
    if (hosts.repo)
      this.repo = mountPickFilter(hosts.repo, REPO_CONFIG, (next) =>
        onPick('repo', next),
      );
    if (hosts.author)
      this.author = mountPickFilter(hosts.author, AUTHOR_CONFIG, (next) =>
        onPick('author', next),
      );
    if (hosts.milestone)
      this.milestone = mountPickFilter(
        hosts.milestone,
        MILESTONE_CONFIG,
        (next) => onPick('milestone', next),
      );
    this.hosts = hosts;
    this.drawn = {};
  }

  // Says a line to a screen reader from the control that changed.
  announce(key: PickKey, text: string) {
    this[key]?.announce(text);
  }

  destroy() {
    this.label?.destroy();
    this.repo?.destroy();
    this.author?.destroy();
    this.milestone?.destroy();
  }

  // Reconciles the three saved picks with what the page offers and redraws
  // each control whose choices or ticks changed. True if a pick was set aside.
  // `hold` keeps it in the saved copy for a page that does offer it.
  // The Milestone control is the Issues page's: `milestones` says this page
  // offers it. Elsewhere it is hidden and its saved pick is left as it is.
  refresh(
    state: SharedFilterState,
    pools: PickPools,
    hold: boolean,
    milestones = false,
    elsewhere?: PickElsewhere,
  ): boolean {
    const settled = elsewhere?.settled ?? true;
    this.unsettled = [];
    const reconcile = (key: 'label' | 'repo' | 'author', known: string[]) => {
      if (settled) return reconcilePick(state, key, known, hold);
      const pick = hold && heldPickIfUnoffered(state, key, known);
      if (pick) this.unsettled.push(pick);
      return false;
    };

    const repo = withElsewhere(
      state,
      'repo',
      pools,
      (pool) => repoChoices(pool, this.logoFor),
      elsewhere,
    );
    const staleRepo = reconcile('repo', repo.known);
    this.repoChoices = repo.drawn;
    this.draw(
      'repo',
      repo.drawn,
      state,
      sharedEntry(repo.drawn, pools('repo'), (pool) =>
        repoChoices(pool, this.logoFor),
      ),
    );

    const author = withElsewhere(
      state,
      'author',
      pools,
      authorChoices,
      elsewhere,
    );
    const staleAuthor = reconcile('author', author.known);
    this.authorChoices = author.drawn;
    this.draw(
      'author',
      author.drawn,
      state,
      sharedEntry(author.drawn, pools('author'), authorChoices),
    );

    const labelPool = pools('label');
    const colors = labelChipColors([
      ...labelPool,
      ...(elsewhere?.pools('label') ?? []),
    ]);
    const label = withElsewhere(
      state,
      'label',
      pools,
      (pool) =>
        labelNames(pool).map((name) => ({
          value: name,
          text: name,
          chip: { color: colors.get(labelKey(name)) },
        })),
      elsewhere,
    );
    const staleLabel = reconcile('label', label.known);
    this.labelColors = elsewhere ? colors : labelChipColors(labelPool);
    this.labelChoices = label.drawn;
    this.draw(
      'label',
      this.labelChoices,
      state,
      sharedLabel(labelNames(labelPool), labelPool),
    );
    let staleMilestone = false;
    if (this.milestone && !milestones) {
      const host = this.hosts.milestone;
      setVisible(
        host,
        false,
        host?.contains(document.activeElement) ?? false,
        this.focusBar,
      );
      delete this.drawn.milestone;
    } else if (this.milestone) {
      const pool = pools('milestone');
      const offered = milestoneChoices(pool);
      staleMilestone = reconcilePick(
        state,
        'milestone',
        offered.map((c) => c.value),
        hold,
      );
      this.milestoneChoices = offered;
      this.draw(
        'milestone',
        offered,
        state,
        sharedEntry(offered, pool, milestoneChoices),
      );
    }
    return staleRepo || staleAuthor || staleLabel || staleMilestone;
  }

  private draw(
    key: PickKey,
    choices: PickChoice[],
    state: SharedFilterState,
    shared = '',
  ) {
    const picked = parsePick(state.shared[key]);
    const signature = JSON.stringify([choices, picked, shared]);
    if (this.drawn[key] === signature) return;
    this.drawn[key] = signature;
    const host = this.hosts[key];
    const hadFocus = host?.contains(document.activeElement) ?? false;
    if (key === 'label')
      this.label?.render(
        choices.map((c) => c.value),
        picked,
        this.labelColors,
        shared,
      );
    else this[key]?.render(choices, picked, shared);
    setVisible(
      host,
      pickFilterVisible(choices.length, picked.length),
      hadFocus,
      this.focusBar,
    );
  }
}

const labelNames = (pool: FilterRow[]) =>
  distinctValues((item) => (item.labels || []).map((l) => l.name), pool);

// The one entry of a control, when every row has it: the button names it in
// place of "All" (#8585).
function sharedEntry(
  choices: PickChoice[],
  pool: FilterRow[],
  choicesOf: (pool: FilterRow[]) => PickChoice[],
): string | undefined {
  if (choices.length !== 1 || pool.length === 0) return undefined;
  const [{ value }] = choices;
  const has = (item: FilterRow) =>
    choicesOf([item]).some((c) => labelKey(c.value) === labelKey(value));
  return pool.every(has) ? value : undefined;
}

// The one label every row carries. Labels can be shared while there are other
// choices too, a row carrying several.
function sharedLabel(labels: string[], pool: FilterRow[]): string | undefined {
  // One pass over the pool: one per label froze the page on a large board (#8701).
  const counts = new Map(labels.map((name) => [labelKey(name), 0]));
  for (const item of pool)
    for (const key of new Set(item.labels?.map((l) => labelKey(l.name))))
      counts.set(key, (counts.get(key) ?? 0) + 1);
  return sharedChoice(Object.fromEntries(counts), pool.length);
}

// Takes a new pick for one control into the state, as every pick is saved:
// lowercase values joined by a newline. It is the user's own change, so a
// value of that kind set aside earlier is let go, and the key is marked as
// touched for the merge with the server's copy.
export function savePick(
  state: SharedFilterState,
  key: PickKey,
  next: string[],
) {
  state.shared[key] = joinLabels(next);
  touchKey('shared', key);
  releaseHeld('shared', key);
}
