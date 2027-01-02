// What the filters remember between visits and across devices: the cookie, the
// copy saved on the server, the picks held back because the page doesn't offer
// them, and which keys the user touched since the page loaded (#5182). These
// share state (the known revision, the page counter, the held picks), so they
// are one module and the state has one instance.

import {
  activePill,
  effectiveForge,
  pillGroupOf,
  QUICK_FILTERS,
} from '#lib/data/pill-groups.js';
import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import type { paths } from '../../data/api-schema.js';
import { requestIdOf } from '../../data/request-id.js';
import {
  joinLabels,
  narrowLabels,
  parsePick,
  repoName,
  splitLabels,
  unionLabels,
} from '../../label-filter.js';
import { parseAddressFilters } from './address.js';
import { milestoneName, milestoneText } from './milestone-pick.js';
import { AGE_RANGES, FILTER_NAMES, pickGroup, refsKey } from './offers.js';

const FILTERS_COOKIE = 'forge-board-filters';

function getCookie(name: string): string | null {
  const match = document.cookie.match(
    new RegExp(
      `(?:^|; )${name.replace(/[-.*+?^${}()|[\]\\]/g, '\\$&')}=([^;]*)`,
    ),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

// A saved state carries a revision, `rev`, in the cookie and in the server
// copy. Every save is one past the newest revision this browser has seen, from
// the cookie, the server copy or its own last save. A counter, not a clock, so
// a device whose clock is ahead cannot make a stale state win. On load the
// copy is applied unless the cookie is strictly newer (see loadStateFromServer).
let knownRev = 0;
// The cookie's revision when this page loaded, to compare with the copy's. An
// edit made while the copy loads raises the cookie's revision, but the copy
// was still requested before it, and the touched keys already protect the edit.
let loadedCookieRev: number | null = null;

// What the cookie may hold, name and value together. Browsers keep about 4096
// bytes and drop a larger cookie whole, so this leaves room under that.
export const COOKIE_LIMIT = 3800;

function cookieSize(state: SharedFilterState, rev: number): number {
  return (
    FILTERS_COOKIE.length +
    1 +
    encodeURIComponent(JSON.stringify({ ...state, rev })).length
  );
}

const GROUPS = ['shared', 'pr', 'issue', 'view', 'branches'] as const;
type CookieGroup = (typeof GROUPS)[number];

const encodedBytes = (v: string | undefined) =>
  encodeURIComponent(v ?? '').length;

// Takes the last name off whichever pick is largest in encoded bytes and
// returns what the notice calls it, or null when no pick is left.
function dropLastPick(copy: SharedFilterState): string | null {
  let widest: string | null = null;
  for (const key of PICK_KEYS) {
    const pick = copy.shared[key];
    if (typeof pick !== 'string' || !pick) continue;
    if (
      widest === null ||
      encodedBytes(pick) > encodedBytes(copy.shared[widest])
    )
      widest = key;
  }
  if (widest === null) return null;
  const parts = (copy.shared[widest] ?? '').split('\n');
  const last = parts.pop() ?? '';
  if (parts.length > 0) copy.shared[widest] = parts.join('\n');
  else delete copy.shared[widest];
  return widest === 'repo' ? repoName(last) : last;
}

// Drops the largest saved value of any group and returns what the notice
// calls it, or null when nothing is saved.
function dropWidestValue(copy: SharedFilterState): string | null {
  let biggest: { group: CookieGroup; key: string; size: number } | null = null;
  for (const group of GROUPS) {
    for (const [key, value] of Object.entries(copy[group] ?? {})) {
      const size = encodedBytes(value);
      if (biggest === null || size > biggest.size)
        biggest = { group, key, size };
    }
  }
  if (biggest === null) return null;
  delete copy[biggest.group]?.[biggest.key];
  return `the ${biggest.key} filter`;
}

// Cuts the state down to what the cookie can hold, on purpose: the title
// search first, then the last name of whichever pick is largest in encoded
// bytes, then, with no pick left, the largest remaining saved value. Returns
// the copy to write and what it left out.
export function fitToCookie(
  state: SharedFilterState,
  rev: number,
): { state: SharedFilterState; cut: string[] } {
  if (cookieSize(state, rev) <= COOKIE_LIMIT) return { state, cut: [] };
  const copy: SharedFilterState = {
    ...state,
    shared: { ...state.shared },
    pr: { ...state.pr },
    issue: { ...state.issue },
    view: { ...state.view },
    branches: state.branches ? { ...state.branches } : undefined,
  };
  const cut: string[] = [];
  if (typeof copy.shared.title === 'string' && copy.shared.title) {
    cut.push('the title search');
    delete copy.shared.title;
  }
  while (cookieSize(copy, rev) > COOKIE_LIMIT) {
    // With no pick left, the largest saved value of any other group goes.
    const dropped = dropLastPick(copy) ?? dropWidestValue(copy);
    // Safe: a first cut always fills `cut`, so the caller still shows the notice.
    if (dropped === null) break;
    cut.push(dropped);
  }
  return { state: copy, cut };
}

const TRIMMED_NOTICE_ID = 'filter-cookie-trimmed';

function clearTrimmedNotice(): void {
  if (typeof document?.getElementById !== 'function') return;
  document.getElementById(TRIMMED_NOTICE_ID)?.remove();
}

function showTrimmedNotice(cut: string[]): void {
  if (typeof document?.getElementById !== 'function') return;
  document.getElementById(TRIMMED_NOTICE_ID)?.remove();
  const note = document.createElement('p');
  note.id = TRIMMED_NOTICE_ID;
  note.className = 'error-banner';
  note.setAttribute('role', 'alert');
  note.textContent = `Your filters were too large for this browser to keep, so these were left out of its copy: ${cut.join(', ')}. Your saved filters on the server are whole.`;
  const bar = document.querySelector('.filter-bar');
  if (bar?.parentElement) bar.parentElement.insertBefore(note, bar);
  else document.body?.prepend(note);
}

let trimmedHandler: (cut: string[]) => void = showTrimmedNotice;

// For tests: what happens when the cookie had to be cut. Null puts the notice
// back.
export function setCookieTrimmedHandler(
  handler: ((cut: string[]) => void) | null,
): void {
  trimmedHandler = handler ?? showTrimmedNotice;
}

function revOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function cookieRev(): number | null {
  const raw = getCookie(FILTERS_COOKIE);
  if (!raw) return null;
  try {
    return revOf(JSON.parse(raw)?.rev);
  } catch {
    return null;
  }
}

function setCookie(name: string, value: string): void {
  const maxAgeSeconds = 365 * 24 * 60 * 60;
  // Cookie Store API isn't in Safari yet, and this repo targets more than just Chromium (browser-compat.md).
  // biome-ignore lint/suspicious/noDocumentCookie: see above.
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax`;
}

// One shared object (forge/repo/label/author/title/created/updated/
// groupBy) plus two board-owned extras with no equivalent on the other
// entity type. An older {pr:{...}, issue:{...}} cookie from before this
// shape simply matches none of these keys and reads back as defaults: a
// one-time silent reset, not a migration to write and later delete.
function defaultState(): SharedFilterState {
  return {
    shared: {},
    pr: {},
    issue: { hideDependencyDashboard: '1' },
    view: {},
    branches: {},
  };
}

export function loadState(): SharedFilterState {
  // A new page starts with nothing edited, and any saved-copy callback of the
  // page before it is now stale.
  pageGeneration++;
  resetTouched();
  visit = null;
  droppedPicks.length = 0;
  loadedCookieRev = cookieRev();
  if (loadedCookieRev !== null) knownRev = Math.max(knownRev, loadedCookieRev);
  return readCookieState();
}

// The state the cookie holds right now, without starting a new page. A page
// that saves later reads it again so it changes only its own keys, not what
// another tab saved in between.
export function readCookieState(): SharedFilterState {
  const raw = getCookie(FILTERS_COOKIE);
  const state = defaultState();
  if (!raw) return state;
  let parsed: Partial<SharedFilterState> | null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return state;
  }
  if (!parsed || typeof parsed !== 'object') return state;
  if (parsed.shared && typeof parsed.shared === 'object')
    Object.assign(state.shared, parsed.shared);
  if (parsed.pr && typeof parsed.pr === 'object')
    Object.assign(state.pr, parsed.pr);
  if (parsed.issue && typeof parsed.issue === 'object')
    Object.assign(state.issue, parsed.issue);
  if (parsed.view && typeof parsed.view === 'object')
    Object.assign(state.view, parsed.view);
  if (parsed.branches && typeof parsed.branches === 'object')
    state.branches = { ...state.branches, ...parsed.branches };
  dropUnknownAutoMerge(state);
  dropUnknownClosing(state);
  dropUnknownFrom(state);
  dropUnknownNeeds(state);
  dropUnknownBlocked(state);
  dropNonStringTitleRule(state);
  dropRetiredKeys(state);
  trimPicks(state);
  return state;
}

// A page opened with filters in its address shows those alone, and the saved
// ones stay as they were (#6196): a save puts the saved value back for every
// filter the person has not changed since. Kept by state object, so a save
// still waiting when the next page loads does the same.
type FilterGroups = Pick<SharedFilterState, 'shared' | 'pr' | 'issue' | 'view'>;
type Visit = {
  saved: FilterGroups;
  // "group.key" of each filter the person changed, or every one of them.
  changed: Set<string>;
  cleared: boolean;
  // The address named drafts, the one view choice it can set.
  drafts: boolean;
  // Whether the page has any row to offer choices from yet.
  hasRows?: () => boolean;
};
const ADDRESS_GROUPS = ['shared', 'pr', 'issue'] as const;
const visits = new WeakMap<SharedFilterState, Visit>();
// The visit of the page being shown, if its address set filters.
let visit: Visit | null = null;

// Group by is how the list is laid out, not a filter.
const isFilter = (group: string, key: string) =>
  !(group === 'shared' && key === 'groupBy');

export function startFilterVisit(
  state: SharedFilterState,
  search: string,
): void {
  // The cookie has every pick, including ones an earlier page held back.
  releaseAllHeld();
  const address = parseAddressFilters(search);
  if (!address) return;
  visit = {
    saved: {
      shared: { ...state.shared },
      pr: { ...state.pr },
      issue: { ...state.issue },
      view: { ...state.view },
    },
    changed: new Set(),
    cleared: false,
    drafts: address.view.drafts !== undefined,
  };
  visits.set(state, visit);
  const { groupBy } = state.shared;
  const defaults = defaultState();
  for (const group of ADDRESS_GROUPS) {
    for (const key of Object.keys(state[group])) delete state[group][key];
    Object.assign(state[group], defaults[group], address[group]);
  }
  if (groupBy !== undefined) state.shared.groupBy = groupBy;
  // The other view choices stay as saved, drafts too unless it is named.
  Object.assign(state.view, address.view);
  trimPicks(state);
}

// Tells the visit how to see whether any row has arrived.
export function watchRows(state: SharedFilterState, hasRows: () => boolean) {
  const own = visits.get(state);
  if (own) own.hasRows = hasRows;
}

// With no rows, as while the server's first refresh runs, nothing is offered,
// so a value from the address may well be there once they land (#6196).
export function waitsForRows(
  state: SharedFilterState,
  group: string,
  key: string,
): boolean {
  const hasRows = visits.get(state)?.hasRows;
  return hasRows?.() === false && fromAddress(state, group, key);
}

// True for a filter whose shown value came from the address, not the person.
function fromAddress(
  state: SharedFilterState,
  group: string,
  key: string,
): boolean {
  const own = visits.get(state);
  if (!own || own.changed.has(`${group}.${key}`)) return false;
  // Clear filters doesn't touch the view group.
  if (group === 'view') return own.drafts && key === 'drafts';
  return !own.cleared && group !== 'branches' && isFilter(group, key);
}

// The address decides what is shown, so a server copy's value for such a
// filter only updates what stays saved. True if it was taken that way.
function keepAsSaved(
  state: SharedFilterState,
  group: StateGroup,
  key: string,
  value: string,
): boolean {
  const own = visits.get(state);
  if (!own || !fromAddress(state, group, key)) return false;
  own.saved[group][key] = value;
  return true;
}

// Puts the saved value back into a copy for every filter the address still
// decides.
function restoreSaved(
  state: SharedFilterState,
  copy: SharedFilterState,
): SharedFilterState {
  const own = visits.get(state);
  if (!own) return copy;
  const restored = { ...copy };
  for (const group of [...ADDRESS_GROUPS, 'view'] as const) {
    const values = { ...copy[group] };
    const keys = new Set([
      ...Object.keys(values),
      ...Object.keys(own.saved[group]),
    ]);
    for (const key of keys) {
      if (!fromAddress(state, group, key)) continue;
      const saved = own.saved[group][key];
      if (saved === undefined) delete values[key];
      else values[key] = saved;
    }
    restored[group] = values;
  }
  return restored;
}

// A saved auto-merge choice is only 'on' or 'off'; anything else is a stale
// or hand-edited value, and reads as Any rather than as a chip nothing can
// undo (#1455).
function dropUnknownAutoMerge(state: SharedFilterState): void {
  const value = state.pr.autoMerge;
  if (value !== undefined && value !== 'on' && value !== 'off')
    delete state.pr.autoMerge;
}

// The From choice is only 'outside'; anything else reads as Anyone (#8048).
function dropUnknownFrom(state: SharedFilterState): void {
  const value = state.shared.from;
  if (value !== undefined && value !== 'outside') delete state.shared.from;
}

// The Show choice is only 'you' (#8877).
function dropUnknownNeeds(state: SharedFilterState): void {
  const value = state.shared.needs;
  if (value !== undefined && value !== 'you') delete state.shared.needs;
}

// The Blocked choice is only 'can-start' or 'blocked' (#8047).
function dropUnknownBlocked(state: SharedFilterState): void {
  const value = state.issue.blocked;
  if (value !== undefined && value !== 'can-start' && value !== 'blocked')
    delete state.issue.blocked;
}

// The refs choice is only 'yes', 'no', 'closes' or 'refs' (#8459, #8489).
// The closing-link choice that used to sit beside it is gone (#3655), so a
// copy that still carries one loses it.
function dropUnknownClosing(state: SharedFilterState): void {
  delete state.pr.closes;
  delete state.issue.closedBy;
  const known = ['yes', 'no', 'closes', 'refs'];
  for (const [group, key] of [
    [state.pr, 'refs'],
    [state.issue, 'refBy'],
  ] as const) {
    const value = group[key];
    if (value !== undefined && !known.includes(value)) delete group[key];
  }
}

// Two keys of the pull request filters are retired: the CI status pulldown
// (#2084) and the single quick pill (#3734). Neither is converted into the pill
// it stood for any more (#5182): a copy that still carries one reads as the
// defaults, and the key is not saved back.
// A pause saved before #6136 goes too: a page always starts live.
function dropRetiredKeys(state: SharedFilterState): void {
  delete state.view.paused;
  delete state.pr.status;
  delete state.pr.quick;
}

// A saved title pattern is a string; anything else is a stale or hand-edited
// value and reads as no rule (#1593).
function dropNonStringTitleRule(state: SharedFilterState): void {
  if (typeof state.issue.hideTitleRegex !== 'string')
    delete state.issue.hideTitleRegex;
}

// Longest title search kept. The search box stops at this many characters, and
// a longer saved one is cut as the cookie is read.
export const MAX_TITLE = 200;

// The filters that hold a list of picks.
const PICK_KEYS = ['label', 'repo', 'author', 'milestone'];

// A saved Label pick over the limits the server holds it to (a cookie from an
// earlier build, or a hand-edited one) would make every later save a 400 that
// drops the other filters with it. It is cut down to what fits as it is read.
function trimPicks(state: SharedFilterState): void {
  // The title search shares the cookie with the picks, so it is capped too.
  if (typeof state.shared.title === 'string')
    state.shared.title = state.shared.title.slice(0, MAX_TITLE);
  // The Repo and Author picks are held to the same limits as the Label's.
  for (const key of PICK_KEYS) {
    const pick = state.shared[key];
    if (pick === undefined) continue;
    if (typeof pick !== 'string') delete state.shared[key];
    else {
      const { kept, dropped } = splitLabels(pick);
      state.shared[key] = joinLabels(kept);
      if (dropped.length > 0) droppedPicks.push({ key, names: dropped });
    }
  }
}

// Picks cut because they no longer fit, noted as the saved filters are read so
// the page can tell the reader once, not leave a filter quietly smaller.
const droppedPicks: { key: string; names: string[] }[] = [];

export function takeDroppedPicks(): { key: string; names: string[] }[] {
  return droppedPicks.splice(0);
}

const PICK_WORDS: Record<string, string> = {
  label: 'label',
  repo: 'repo',
  author: 'author',
  milestone: 'milestone',
};

// One sentence for what a saved pick lost, e.g. "The Label filter no longer
// fits: dropped bug, docs.". Repos are named without their forge.
export function droppedPicksText(
  dropped: { key: string; names: string[] }[],
): string {
  return dropped
    .map(({ key, names }) => {
      const shown =
        key === 'repo'
          ? names.map(repoName)
          : key === 'milestone'
            ? names.map(milestoneName)
            : names;
      const word = PICK_WORDS[key] ?? key;
      return `Your ${word} filter held more than fits, so these were dropped: ${shown.join(', ')}.`;
    })
    .join(' ');
}

// A pick the page being shown does not offer (an author who wrote no pull
// request, on the Pull requests page) is cleared there so the list isn't
// emptied by something nothing can match (#112, #1427). That clearing is about
// this page, not about the choice: it is held back from the saved copy, so the
// page that does offer it finds it still set (#1620). The user's own change to
// the same control ends the hold.
type StateGroup = 'shared' | 'pr' | 'issue' | 'view';
const held: { group: StateGroup; key: string; value: string }[] = [];

function heldValue(group: StateGroup, key: string): string | undefined {
  return held.find((h) => h.group === group && h.key === key)?.value;
}

// Clears the pick in state, as a page that does not offer it needs, and keeps
// its value for the saved copy.
export function holdStale(
  state: SharedFilterState,
  group: StateGroup,
  key: string,
): void {
  const value = state[group][key];
  if (waitsForRows(state, group, key)) return;
  // A value from the address that the page does not offer is just dropped.
  if (value && !fromAddress(state, group, key)) {
    releaseHeld(group, key);
    held.push({ group, key, value });
  }
  state[group][key] = '';
}

// The Label filter holds several labels, and the page may offer only some of
// them. The ones it does not offer are set aside (held, when the page is
// reconciling its saved picks; dropped for good after the user's own change)
// and the rest stay picked. True if any were set aside.
export function reconcilePick(
  state: SharedFilterState,
  key: 'label' | 'repo' | 'author' | 'milestone',
  offered: string[],
  hold: boolean,
): boolean {
  const { kept, dropped } = narrowLabels(parsePick(state.shared[key]), offered);
  if (dropped.length === 0 || waitsForRows(state, 'shared', key)) return false;
  const before = heldValue('shared', key) ?? '';
  releaseHeld('shared', key);
  if (hold && !fromAddress(state, 'shared', key))
    held.push({
      group: 'shared',
      key,
      value: unionLabels(before, joinLabels(dropped)),
    });
  state.shared[key] = joinLabels(kept);
  return true;
}

// The user chose something else for this control (or cleared it): the held
// value is no longer wanted.
export function releaseHeld(group: StateGroup, key: string): void {
  const at = held.findIndex((h) => h.group === group && h.key === key);
  if (at >= 0) held.splice(at, 1);
}

export function releaseAllHeld(): void {
  held.length = 0;
}

export type HeldPick = {
  group: StateGroup;
  key: string;
  // What the control is called ("author", "repo").
  name: string;
  // The saved value as a reader knows it ("acme/docs", "< 7 days").
  text: string;
};

// The picks this page cleared for itself but still has saved, so it can say
// so instead of showing an unfiltered list with nothing to explain it (#1620).
export function heldPicks(): HeldPick[] {
  return held.map(asHeldPick);
}

function asHeldPick(h: (typeof held)[number]): HeldPick {
  let text = h.value;
  if (h.key === 'repo') text = parsePick(h.value).map(repoName).join(', ');
  if (h.key === 'author') text = parsePick(h.value).map(repoName).join(', ');
  const choices = h.key === 'created' || h.key === 'updated' ? AGE_RANGES : [];
  text = choices.find((c) => c.value === h.value)?.label ?? text;
  if (h.key === 'label') text = parsePick(h.value).join(', ');
  if (h.key === 'milestone') text = milestoneText(h.value);
  return { group: h.group, key: h.key, name: h.key, text };
}

// The line reconcilePick would end up holding if nothing more were offered, so
// a page still reading what it offers can keep room for it (#9019).
export function heldPickIfUnoffered(
  state: SharedFilterState,
  key: 'label' | 'repo' | 'author',
  offered: string[],
): HeldPick | undefined {
  const { dropped } = narrowLabels(parsePick(state.shared[key]), offered);
  if (dropped.length === 0 || fromAddress(state, 'shared', key)) return;
  return asHeldPick({ group: 'shared', key, value: joinLabels(dropped) });
}

const HELD_TEXT_MAX = 40;

// A saved value can be anything a hand-edited copy holds; the page shows the
// start of it. The full value stays in the saved state, never in the markup.
function shortText(text: string): string {
  return text.length > HELD_TEXT_MAX
    ? `${text.slice(0, HELD_TEXT_MAX)}…`
    : text;
}

// How the pick reads in a sentence: a name and value for the text kinds, and
// "filter" with the control's name for the date, CI and Needs you kinds.
function heldPickPhrase(pick: HeldPick): string {
  const value = shortText(pick.text);
  if (pick.key === 'needs') return 'filter "Needs you"';
  if (['created', 'updated'].includes(pick.key))
    return `filter "${FILTER_NAMES[pick.key]}: ${value}"`;
  return `${pick.name} "${value}"`;
}

export function heldPickNote(pick: HeldPick): string {
  return `Saved ${heldPickPhrase(pick)} is not on this page.`;
}

export function heldPickClearLabel(pick: HeldPick): string {
  return `Clear saved ${heldPickPhrase(pick)}`;
}

// What gets saved: the state with every held pick put back where the page
// cleared it.
function savedCopy(state: SharedFilterState): SharedFilterState {
  return restoreSaved(state, withHeld(state));
}

function withHeld(state: SharedFilterState): SharedFilterState {
  if (held.length === 0) return state;
  const copy: SharedFilterState = {
    shared: { ...state.shared },
    pr: { ...state.pr },
    issue: { ...state.issue },
    view: { ...state.view },
    branches: { ...state.branches },
  };
  for (const h of held) {
    if (!copy[h.group][h.key]) copy[h.group][h.key] = h.value;
    // The Label, Repo and Author filters hold several: what this page set
    // aside joins what is picked here.
    else if (h.group === 'shared' && PICK_KEYS.includes(h.key))
      copy.shared[h.key] = unionLabels(copy.shared[h.key], h.value);
  }
  return copy;
}

const FILTER_STATE_ENDPOINT = '/api/v1/settings/filter-state';
// Long enough that a fast typist's keystrokes coalesce into one write,
// short enough that a real pause reads as "done typing," matching the
// "debounce free text, not discrete controls" split #353 asks for —
// see saveState's own comment for which callers hit which path.
const TITLE_SAVE_DEBOUNCE_MS = 500;
let titleSaveTimer: ReturnType<typeof setTimeout> | null = null;
// The snapshot the timer will send. Kept so a flush on leaving the page can
// send it without waiting for the timer (#1620).
let titleSaveState: SharedFilterState | null = null;

// One PUT at a time. The server keeps whichever request lands last, and two
// in flight can land in either order, so a pick made right after another
// could be overwritten by the older one (#1637). While a PUT is out, newer
// saves only replace the snapshot waiting behind it; the body is built when
// it is sent, so the last pick is always the last one the server gets.
// A request that never settles would hold the queue shut for the rest of the
// page load, so each PUT is aborted after this long and releases it through
// the failure path. Ten seconds is well past a healthy save on a slow link and
// short enough that the next pick still reaches the server in the same visit.
const PUT_TIMEOUT_MS = 10_000;
let putInFlight = false;
let queuedState: SharedFilterState | null = null;

const REFUSED_NOTICE_ID = 'filter-save-refused';
const REFUSED_TEXT =
  "Your filters were not saved on the server, so another device won't see them.";

// `status` is what the server answered, or null when nothing came back. It
// and `requestId` go only into the Copy beside the notice (#6937).
function showRefusedNotice(status: number | null, requestId?: string): void {
  if (typeof document?.getElementById !== 'function') return;
  if (document.getElementById(REFUSED_NOTICE_ID)) return;
  // A div, not a p: the Copy is a block of its own inside it.
  const note = document.createElement('div');
  note.id = REFUSED_NOTICE_ID;
  note.className = 'error-banner';
  note.setAttribute('role', 'alert');
  const text = document.createElement('span');
  text.className = 'error-banner-text';
  text.textContent = REFUSED_TEXT;
  note.append(text);
  const bar = document.querySelector('.filter-bar');
  if (bar?.parentElement) bar.parentElement.insertBefore(note, bar);
  else document.body?.prepend(note);
  // Loaded when needed: it brings the component, which the unit tests can't.
  void import('./save-refused-copy.js')
    .then((m) => m.addCopy(note, status, requestId))
    .catch(() => {});
}

function clearRefusedNotice(): void {
  if (typeof document?.getElementById !== 'function') return;
  document.getElementById(REFUSED_NOTICE_ID)?.remove();
}

let refusedHandler: (status: number | null, requestId?: string) => void =
  showRefusedNotice;

// Shown by tests that drive the real notice.
export { showRefusedNotice };

// For tests: what happens when the server refuses a save. Null puts the
// notice back.
export function setSaveRefusedHandler(
  handler: ((status: number | null, requestId?: string) => void) | null,
): void {
  refusedHandler = handler ?? showRefusedNotice;
}

function putFilterStateToServer(state: SharedFilterState): void {
  if (putInFlight) {
    queuedState = state;
    return;
  }
  sendFilterState(state);
}

// What a save the server ignored answers with.
type IgnoredSave =
  paths['/api/v1/settings/filter-state']['put']['responses'][200]['content']['application/json'];

// `again` marks the one resend after the server ignored a save as older.
function sendFilterState(state: SharedFilterState, again = false): void {
  const alone = !putInFlight;
  putInFlight = true;
  // keepalive lets the request outlive the page: the dashboard and issues
  // pages share this state, and a click on the other page's nav item right
  // after a change would otherwise cancel the save (#827).
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PUT_TIMEOUT_MS);
  let resend: SharedFilterState | null = null;
  void fetch(FILTER_STATE_ENDPOINT, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...savedCopy(state), rev: knownRev }),
    keepalive: true,
    signal: abort.signal,
  })
    .then((res) => {
      // A save the server turns away is not sent again (the same body would
      // get the same answer); the reader is told instead of left to find the
      // filter gone on another device.
      if (!res.ok) {
        refusedHandler(res.status, requestIdOf(res.headers));
        return;
      }
      clearRefusedNotice();
      // 200 means the server ignored this save as older than its copy and
      // says which revision it holds. Take it and send the edit again, once;
      // a newer edit already waiting in the queue goes out past it anyway, but a
      // flush's own snapshot stays queued too and still needs this resend.
      if (res.status !== 200) return;
      return res
        .json()
        .then((held: Partial<Record<keyof IgnoredSave, unknown>>) => {
          const heldRev = revOf(held.rev);
          if (heldRev === null) return;
          knownRev = Math.max(knownRev, heldRev + 1);
          if (!again && (!queuedState || queuedState === state)) resend = state;
        })
        .catch(() => {});
    })
    .catch(() => {
      // Best-effort, the same restraint RecordWebhookDelivery's own
      // server-side "a failure to persist this doesn't fail the request
      // it's riding along with" gets — the cookie already has this
      // value locally regardless, so a lost sync here just means the
      // next device to load stays on its own last-synced state instead
      // of today's, not a broken filter bar.
    })
    .then(() => {
      clearTimeout(timer);
      // A flush can send beside a PUT in flight; only the one that took the
      // slot gives it back, or the queue would open early.
      if (alone) putInFlight = false;
      if (resend) {
        sendFilterState(resend, true);
        return;
      }
      if (!alone) return;
      const next = queuedState;
      queuedState = null;
      if (next) putFilterStateToServer(next);
    });
}

// Sends the save still waiting on the debounce timer, or queued behind a PUT
// in flight, right now. Called when the page is going away (pagehide, or the
// tab turning hidden): a timer or a queue does not survive that, and the server
// copy would lose a value typed in the last 500 ms (#1620). The cookie needs no
// flush, saveState writes it on every call, so the next load has the latest
// value even if this request is lost. A PUT already in flight is not waited
// for: the snapshot goes out beside it with keepalive, and stays queued so the
// newest value is sent again after it if the page lives on.
export function flushPendingSave(): void {
  const next = titleSaveState ?? queuedState;
  if (titleSaveTimer) clearTimeout(titleSaveTimer);
  titleSaveTimer = null;
  titleSaveState = null;
  queuedState = null;
  if (!next) return;
  // Beside a PUT in flight, keep the snapshot queued as well. The request just
  // sent can land before the older one, which would then leave the old value on
  // the server; the completion path re-sends the newest after it. One duplicate
  // PUT, and only when the page survives (a tab switch, not an unload).
  if (putInFlight) queuedState = next;
  sendFilterState(next);
}

let leaveListenersAdded = false;
function listenForLeaving(): void {
  if (leaveListenersAdded) return;
  if (typeof addEventListener !== 'function') return;
  if (typeof document?.addEventListener !== 'function') return;
  leaveListenersAdded = true;
  // pagehide and visibilitychange are the events that fire reliably on
  // leaving, on mobile too; unload and beforeunload do not (MDN).
  addEventListener('pagehide', flushPendingSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPendingSave();
  });
}

// Writes the cookie synchronously and immediately, every call — the
// same fast local cache theme's own cookie already is, and what lets
// loadState() stay synchronous for the page's very first paint.
// The server sync is what debouncedCol controls: pass the column that
// just changed when it was a free-text keystroke (only "title" today)
// to delay that one; omit it (every discrete control — a <select>, a
// radio, a checkbox, "Clear filters") to sync
// immediately, flushing any debounced title write still pending first
// so the two can never land out of order.
export function saveState(
  state: SharedFilterState,
  debouncedCol?: string,
): void {
  // Another tab may have saved since: go one past the newest revision known.
  knownRev = Math.max(knownRev, cookieRev() ?? 0) + 1;
  try {
    const fitted = fitToCookie(savedCopy(state), knownRev);
    setCookie(
      FILTERS_COOKIE,
      JSON.stringify({ ...fitted.state, rev: knownRev }),
    );
    if (fitted.cut.length > 0) trimmedHandler(fitted.cut);
    else clearTrimmedNotice();
  } catch {
    /* ignore */
  }

  listenForLeaving();
  if (debouncedCol === 'title' || debouncedCol === 'hideTitleRegex') {
    if (titleSaveTimer) clearTimeout(titleSaveTimer);
    titleSaveState = state;
    titleSaveTimer = setTimeout(() => {
      titleSaveTimer = null;
      titleSaveState = null;
      putFilterStateToServer(state);
    }, TITLE_SAVE_DEBOUNCE_MS);
    return;
  }
  if (titleSaveTimer) {
    clearTimeout(titleSaveTimer);
    titleSaveTimer = null;
    titleSaveState = null;
  }
  putFilterStateToServer(state);
}

function isEmptyCopy(copy: Partial<SharedFilterState>): boolean {
  return GROUPS.every(
    (group) => !copy[group] || Object.keys(copy[group]).length === 0,
  );
}

// Fetches the signed-in user's own saved filter state from the server
// (#353) — a separate, async step from loadState's own synchronous
// cookie read, called once at page load right after it so the first
// paint isn't blocked on a round trip. Returns null on any failure or
// for a user who's never saved anything server-side yet (the {}
// GET /api/v1/settings/filter-state answers with either way), the
// caller's own signal to leave the cookie-derived state as it is
// rather than overwriting it with nothing.
export function loadStateFromServer(): Promise<Partial<SharedFilterState> | null> {
  return fetch(FILTER_STATE_ENDPOINT, {
    headers: { Accept: 'application/json' },
  })
    .then((res) => (res.ok ? res.json() : null))
    .then((parsed: Partial<SharedFilterState> | null) => {
      if (!parsed || typeof parsed !== 'object') return null;
      // Learn the copy's revision before anything can return: the server drops
      // a save older than its copy, so a page that never learned it (an empty
      // copy, a fresh browser) would send saves it silently discards.
      const copyRev = revOf((parsed as { rev?: unknown }).rev);
      if (copyRev !== null) knownRev = Math.max(knownRev, copyRev);
      if (isEmptyCopy(parsed)) return null;
      // The cookie holds a newer save than the copy: the copy is what a slow or
      // lost save left behind, so it must not overwrite the cookie. Send the
      // cookie's state so the server catches up. A missing or equal revision on
      // either side keeps the copy winning, as it did before revisions.
      if (
        copyRev !== null &&
        loadedCookieRev !== null &&
        loadedCookieRev > copyRev
      ) {
        putFilterStateToServer(readCookieState());
        return null;
      }
      return parsed;
    })
    .catch(() => null);
}

// The filter keys the user has changed since this page loaded (#1713). The
// saved copy is fetched a moment after the cookie is read; an edit made while
// it is in flight is newer than the copy, so the copy must not overwrite it.
// Keys are "group.key". Clear filters touches every key of the three filter
// groups at once, so a late copy cannot bring old values back.
type TouchGroup = StateGroup | 'branches';
const touchedKeys = new Set<string>();
let clearedAll = false;
const CLEARED_GROUPS: TouchGroup[] = ['shared', 'pr', 'issue'];

// Which page the touched keys belong to. loadState starts a new one and
// leavePage ends the current one. A saved-copy callback captures it when it
// asks and drops its answer if it changed: the touched keys and filter state
// it would merge into are another page's by then, and saving from it would
// write its old state over that page's edits.
let pageGeneration = 0;

export function currentPage(): number {
  return pageGeneration;
}

// Only ends the page it is given: if the next page has already loaded, its
// state is not touched.
export function leavePage(page: number): void {
  if (page !== pageGeneration) return;
  pageGeneration++;
  resetTouched();
  visit = null;
}

// Contract: every code path where the user changes a filter, view or sort
// control must call this for the key it changes, before saving. Without it a
// copy that is still loading overwrites the change. Page-driven changes (a pick
// the page can't offer being cleared) must not call it, or the copy would no
// longer be applied to a key the user never touched. A new page that edits
// the shared state, such as one for branches, has to follow the same rule.
export function touchKey(group: TouchGroup, key: string): void {
  touchedKeys.add(`${group}.${key}`);
  visit?.changed.add(`${group}.${key}`);
}

export function touchAll(): void {
  clearedAll = true;
  if (visit) visit.cleared = true;
}

export function resetTouched(): void {
  touchedKeys.clear();
  clearedAll = false;
}

// Puts everything this module keeps between calls back to its first value:
// the revisions, the cut picks, the save in flight and
// the one queued behind it, the debounce timer and the page counter. For the
// unit tests, which share one module between files (#4215). A request already
// sent is not recalled; it settles on its own and finds the flags clear.
export function resetModuleState(): void {
  visit = null;
  knownRev = 0;
  loadedCookieRev = null;
  droppedPicks.length = 0;
  putInFlight = false;
  queuedState = null;
  if (titleSaveTimer) clearTimeout(titleSaveTimer);
  titleSaveTimer = null;
  titleSaveState = null;
  pageGeneration = 0;
}

export function hasTouched(): boolean {
  return clearedAll || touchedKeys.size > 0;
}

function isTouched(group: TouchGroup, key: string): boolean {
  return (
    (clearedAll && CLEARED_GROUPS.includes(group)) ||
    touchedKeys.has(`${group}.${key}`)
  );
}

// Branches has no held picks: its controls keep the active choice on offer.
function applyServerBranches(
  state: SharedFilterState,
  incoming: SharedFilterState['branches'],
): void {
  if (!incoming || typeof incoming !== 'object') return;
  state.branches ??= {};
  for (const [key, value] of Object.entries(incoming))
    if (!isTouched('branches', key)) state.branches[key] = value;
}

// Merges got (a real server response from loadStateFromServer, already
// known non-null) into state in place — mutated, not reassigned, since
// callers close over this exact state object and a reassignment here
// would leave them all pointing at the stale one. Same per-key merge
// shape loadState's own cookie-parsing already uses, so a field the
// server never reports (an older save, before a field existed) doesn't
// clobber a default that already has something sensible.
export function applyServerState(
  state: SharedFilterState,
  got: Partial<SharedFilterState>,
): void {
  for (const group of ['shared', 'pr', 'issue', 'view'] as const) {
    const incoming = got[group];
    if (!incoming || typeof incoming !== 'object') continue;
    for (const [key, value] of Object.entries(incoming)) {
      // The user changed this since the page loaded: their value is newer
      // than the copy, which was requested before the edit (#1713).
      if (isTouched(group, key)) continue;
      // The server holds the pick this page cleared for itself: it agrees
      // with what is held, so it stays cleared here. A different value is
      // another device's newer choice and wins.
      if (heldValue(group, key) === value) continue;
      if (keepAsSaved(state, group, key, value)) continue;
      releaseHeld(group, key);
      state[group][key] = value;
    }
  }
  applyServerBranches(state, got.branches);
  dropUnknownAutoMerge(state);
  dropUnknownClosing(state);
  dropUnknownFrom(state);
  dropUnknownNeeds(state);
  dropUnknownBlocked(state);
  dropNonStringTitleRule(state);
  dropRetiredKeys(state);
  trimPicks(state);
}

// True once nothing this page offers differs from the defaults: shared holds no
// filter (Group by is layout, #8687), no CI, merge or review pill, no title pattern, and hideDependencyDashboard is back
// at its default-checked '1'. The refs pick counts only on its own page.
export function filtersAreDefault(
  state: SharedFilterState,
  page: {
    pullsView: boolean;
    settingsHideDependencyDashboard: boolean;
    settingsIgnoreTitles: boolean;
  },
): boolean {
  return (
    Object.keys(state.shared).every(
      (k) =>
        !isFilter('shared', k) ||
        (k === 'forge' ? !effectiveForge(state.shared[k]) : !state.shared[k]),
    ) &&
    !state.pr.ci &&
    !state.pr.merge &&
    !state.pr.review &&
    !state.pr.autoMerge &&
    !pickGroup(state, page.pullsView)[refsKey(page.pullsView)] &&
    (page.pullsView || !state.issue.blocked) &&
    // A saved pick this page does not offer is still a filter (#1620).
    heldPicks().length === 0 &&
    // A field the Settings page replaced is not drawn, so what the page saved
    // in it is not something to clear (#1630).
    (page.settingsHideDependencyDashboard ||
      state.issue.hideDependencyDashboard === '1') &&
    (page.settingsIgnoreTitles || !state.issue.hideTitleRegex)
  );
}
