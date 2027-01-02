// The Label, Repo and Author filters: pick several, see what fits any of them.
// Repo and Author reuse the Label filter's pick: lowercase values joined by a
// newline, so one saved value reads back as a list of one.
//
// The pick is saved as one string in the shared filters, as it always was, so
// a single label saved before there was a list reads back as a list of one and
// nothing needs migrating. Several labels are joined with a newline, which a
// label name does not contain (the forges trim and reject line breaks), unlike
// a comma or a space. Picks are lowercase, like every saved pick, and the page
// matches without regard to case.

import { avatarSrc, noteImageFailed } from './ui/avatar';
import { labelChipStyle } from './ui/label-color';
import { labelKey } from './ui/label-name';
import type { MilestoneCounts } from './ui/milestone-counts.js';
import {
  milestoneOptionText,
  milestonePillNode,
} from './ui/milestone-pill-node.js';

const SEPARATOR = '\n';
const HINT = 'Shows items with any of the ticked labels.';

// The pick is a cookie value and a server field, and grows with each label, so
// it is held to a size a cookie carries. The server refuses a save over either.
export const MAX_LABELS = 20;
const MAX_CHARS = 1000;
// Characters are not what a cookie holds. Browsers keep about 4096 bytes for a
// whole cookie, name and value (RFC 6265 section 6.1 asks for at least that;
// Chrome and Firefox stop there), and the saved filters share one cookie. A
// label in a multibyte script is up to nine characters on the wire for each one
// typed (three bytes, each as %XX), so each pick is also held to this many
// characters once written as the cookie writes it. Label, repo and author
// share the one cookie, so three full picks take three times this and the
// rest of the cookie is left for the other filters.
export const MAX_ENCODED = 1000;

// The pick as the cookie carries it: quoted in JSON, then percent-encoded.
function encodedSize(joined: string): number {
  return encodeURIComponent(JSON.stringify(joined)).length;
}

export { labelKey };

// Splits a saved pick into what fits the limits and the names that do not, so
// a caller can say what was left out.
export function splitLabels(saved: string | undefined): {
  kept: string[];
  dropped: string[];
} {
  const seen = new Set<string>();
  const dropped: string[] = [];
  let chars = 0;
  for (const part of (saved ?? '').split(SEPARATOR)) {
    const name = labelKey(part);
    if (!name || seen.has(name) || dropped.includes(name)) continue;
    const size = [...name].length + (seen.size > 0 ? 1 : 0);
    if (
      seen.size >= MAX_LABELS ||
      chars + size > MAX_CHARS ||
      encodedSize([...seen, name].join(SEPARATOR)) > MAX_ENCODED
    ) {
      dropped.push(name);
      continue;
    }
    chars += size;
    seen.add(name);
  }
  return { kept: [...seen], dropped };
}

// Matching reads the same saved pick for every item on the board, so the list
// is worked out once per distinct saved string and shared. It is frozen so no
// caller can change what the next one reads, and the table is emptied when it
// fills, so it never holds more than a few picks.
const MAX_REMEMBERED = 64;
const remembered = new Map<string, readonly string[]>();

export function parsePick(saved: string | undefined): string[] {
  const key = saved ?? '';
  let kept = remembered.get(key);
  if (!kept) {
    kept = Object.freeze(splitLabels(key).kept);
    if (remembered.size >= MAX_REMEMBERED) remembered.clear();
    remembered.set(key, kept);
  }
  return kept as string[];
}

export function joinLabels(labels: string[]): string {
  return parsePick(labels.join(SEPARATOR)).join(SEPARATOR);
}

export function hasLabel(labels: string[], name: string): boolean {
  return labels.includes(labelKey(name));
}

// Ticks the label when it is not picked, unticks it when it is. A label that
// would take the pick past its size is not ticked.
export function toggleLabel(labels: string[], name: string): string[] {
  const key = labelKey(name);
  if (hasLabel(labels, key)) return labels.filter((l) => l !== key);
  const next = parsePick([...labels, key].join(SEPARATOR));
  return next.includes(key) ? next : labels;
}

// What of a pick the page still offers (kept) and what it does not (dropped),
// so a label nothing carries any more is not silently left filtering.
export function narrowLabels(
  picked: string[],
  offered: string[],
): { kept: string[]; dropped: string[] } {
  const on = new Set(offered.map(labelKey));
  return {
    kept: picked.filter((p) => on.has(p)),
    dropped: picked.filter((p) => !on.has(p)),
  };
}

// The saved copy keeps what this page set aside for the page that offers it
// (#1620's held picks), next to what is picked here.
export function unionLabels(picked: string, setAside: string): string {
  return joinLabels([...parsePick(picked), ...parsePick(setAside)]);
}

// Does an item carry any of the picked labels? Nothing picked lets it through.
export function carriesAny(
  itemLabels: { name: string }[] | undefined,
  saved: string | undefined,
): boolean {
  const picked = parsePick(saved);
  if (picked.length === 0) return true;
  return (itemLabels ?? []).some((l) => picked.includes(labelKey(l.name)));
}

// What the control's button says: one pick by name as the page writes it, or
// how many.
export interface PickWords {
  all: string;
  many: string;
}

// A choice's name as one phrase. A repo offered under a forge heading carries
// the forge, since the same name can sit on two forges and a lone button or
// chip has no heading beside it.
export function choiceText(choice: PickChoice): string {
  return choice.group ? `${choice.text} (${choice.group})` : choice.text;
}

export function pickSummary(
  picked: string[],
  choices: PickChoice[],
  words: PickWords,
  unoffered: (value: string) => string = (value) => value,
): string {
  if (picked.length === 0) return words.all;
  if (picked.length > 1) return `${picked.length} ${words.many}`;
  const found = choices.find((c) => labelKey(c.value) === picked[0]);
  // A repo named on several forges needs its forge, or two read the same.
  if (found) return choiceText(found);
  // Not on this page: a repo is still named without its forge.
  return unoffered(picked[0]);
}

// A repo or author is saved forge-qualified ("github:acme/api") and read
// without it.
export function repoName(value: string): string {
  return value.slice(value.indexOf(':') + 1);
}

// The letter shown when an avatar or logo is missing or fails to load.
export function initialOf(name: string): string {
  const first = [...name.trim()][0];
  return first ? first.toUpperCase() : '?';
}

// One thing on offer in a pick control. `value` is what is saved (lowercased
// by the control), `text` what the reader sees.
export interface PickChoice {
  value: string;
  text: string;
  // A heading to list it under, set only when more than one is on offer.
  group?: string;
  // An avatar (author) or logo (repo), drawn as a decorative image over the
  // initial, which stays if there is no URL or it fails to load.
  imageUrl?: string;
  imageKind?: 'avatar' | 'logo';
  // Set to draw the name as a chip, like a row's label. `color` is six hex
  // digits; without one the chip is neutral.
  chip?: { color?: string };
  // The forge the image comes from, so the proxy URL names it.
  forge?: string;
  // A quieter line after the name, such as how many issues have no milestone.
  detail?: string;
  // Set to draw the name as the milestone pill the rows use, with its fill and
  // count, and `repos` (a repository, or "N repos") under it.
  milestone?: MilestoneCounts & { repos: string };
  // A small tag after the name, such as "bot".
  tag?: string;
}

export interface PickFilterConfig {
  // The fieldset legend and the button's accessible name ("Label").
  legend: string;
  hint: string;
  words: PickWords;
  clearText: string;
  emptyText: string;
  // The "All labels" style summary prefix for aria-label: "Filter by label".
  ariaName: string;
  // How a URL in a choice becomes a safe image source; null drops the image.
  imageSrc?: (forge: string, url: string | undefined) => string | null;
  // How a saved value this page does not offer reads in the button.
  unoffered?: (value: string) => string;
}

export interface PickFilterControl {
  // `shared` is the value every row has: with nothing picked, the button
  // names it in place of "All" (#8585). Nothing is ticked for it.
  render(offered: PickChoice[], picked: string[], shared?: string): void;
  announce(text: string): void;
  destroy(): void;
}

export interface LabelFilterControl {
  // Redraws the choices and which are ticked, leaving the open panel and the
  // focused box where they are.
  // `colors` is each label's colour by labelKey (labelChipColors); a label
  // without one is drawn as a neutral chip.
  render(
    offered: string[],
    picked: string[],
    colors?: ReadonlyMap<string, string>,
    shared?: string,
  ): void;
  // Says a line to a screen reader, politely, once.
  announce(text: string): void;
  // Takes the page-wide listener off when the page goes.
  destroy(): void;
}

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

// The picture beside a name: an initial that stays, and the image over it
// when there is one that loads. Decorative, the name beside it says it all.
export function pickImageNode(
  choice: PickChoice,
  imageSrc?: (forge: string, url: string | undefined) => string | null,
): HTMLElement | null {
  if (!choice.imageKind) return null;
  const wrap = node('span', `pick-image pick-${choice.imageKind}`);
  wrap.setAttribute('aria-hidden', 'true');
  wrap.appendChild(
    node('span', 'pick-initial', initialOf(choice.text.split('/').pop() ?? '')),
  );
  const src =
    imageSrc && choice.forge ? imageSrc(choice.forge, choice.imageUrl) : null;
  if (src) {
    const img = node('img');
    img.src = src;
    img.alt = '';
    img.width = choice.imageKind === 'avatar' ? 24 : 16;
    img.height = img.width;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('load', () => wrap.classList.add('has-picture'));
    img.addEventListener('error', () => {
      noteImageFailed(src);
      img.remove();
    });
    wrap.appendChild(img);
  }
  return wrap;
}

// A chip's look: the outlined chip with the label's colour as a dot, or no dot
// when it has none. Set on the name, so the checkbox and the accessible name
// are untouched.
function styleChip(name: HTMLElement, choice: PickChoice) {
  name.classList.toggle('pick-chip', !!choice.chip);
  const color = choice.chip?.color;
  name.style.cssText = labelChipStyle(color) ?? '';
}

// A milestone's name is its pill, with how much is closed for a screen reader
// and the repository under it. The pill and the count are decoration, so the
// option reads: name, "7 of 12 closed", repository.
function fillMilestone(name: HTMLElement, choice: PickChoice) {
  const m = choice.milestone;
  name.classList.toggle('pick-milestone', !!m);
  if (!m) return;
  name.replaceChildren(milestonePillNode(choice.text, m));
  const closed = milestoneOptionText(m);
  if (closed) name.append(node('span', 'sr-only', `, ${closed}`));
  name.append(node('span', 'pick-repos', m.repos));
}

// One box per choice, whatever its case.
function dedupeChoices(offered: PickChoice[]): PickChoice[] {
  const seen = new Set<string>();
  return offered.filter((o) => {
    const key = labelKey(o.value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// The checkbox that holds focus inside the options, if any.
function focusedBox(options: HTMLElement): HTMLInputElement | null {
  const active = document.activeElement;
  return active instanceof HTMLInputElement && options.contains(active)
    ? active
    : null;
}

function indexRows(options: HTMLElement): Map<string, HTMLElement> {
  const rows = new Map<string, HTMLElement>();
  for (const row of Array.from(
    options.querySelectorAll<HTMLElement>('.label-filter-option'),
  )) {
    rows.set(row.dataset.label ?? '', row);
  }
  return rows;
}

// Put `child` as the next child of `parent` after `prev`.
function placeAfter(
  parent: HTMLElement,
  child: HTMLElement,
  prev: Element | null,
): HTMLElement {
  const wanted: Node | null = prev
    ? prev.nextElementSibling
    : parent.firstElementChild;
  if (wanted !== child) parent.insertBefore(child, wanted);
  return child;
}

// The box a named group's rows sit in, made on first use. A named group, so a
// reader hears which forge a repo is under.
function groupBoxFor(
  boxes: Map<string, HTMLElement>,
  group: string,
  nextHeadingId: () => string,
): HTMLElement {
  let box = boxes.get(group);
  if (!box) {
    box = node('div', 'pick-group');
    box.setAttribute('role', 'group');
    const heading = node('span', 'pick-group-heading', group);
    heading.id = nextHeadingId();
    box.setAttribute('aria-labelledby', heading.id);
    box.append(heading);
    boxes.set(group, box);
  }
  return box;
}

function buildRow(
  choice: PickChoice,
  key: string,
  sig: string,
  look: string,
  imageSrc: PickFilterConfig['imageSrc'],
): HTMLElement {
  const row = node('label', 'label-filter-option');
  row.dataset.label = key;
  row.dataset.sig = sig;
  const box = node('input');
  box.type = 'checkbox';
  box.value = key;
  row.append(box);
  const image = pickImageNode(choice, imageSrc);
  if (image) row.append(image);
  const name = node('span', 'pick-name', choice.text);
  styleChip(name, choice);
  fillMilestone(name, choice);
  row.dataset.look = look;
  row.append(name);
  if (choice.tag) row.append(node('span', 'pick-tag', choice.tag));
  return row;
}

// A row whose picture changes swaps only the picture, so the checkbox keeps
// keyboard focus; otherwise the row is left alone.
function refreshRow(
  row: HTMLElement,
  choice: PickChoice,
  sig: string,
  look: string,
  imageSrc: PickFilterConfig['imageSrc'],
) {
  if (row.dataset.sig !== sig) {
    row.querySelector('.pick-image')?.remove();
    const image = pickImageNode(choice, imageSrc);
    if (image) row.querySelector('input')?.after(image);
    row.dataset.sig = sig;
  }
  if (row.dataset.look !== look) {
    row.dataset.look = look;
    const name = row.querySelector<HTMLElement>('.pick-name');
    if (name) {
      styleChip(name, choice);
      fillMilestone(name, choice);
    }
  }
}

function syncDetail(row: HTMLElement, detailText: string | undefined) {
  const detail = row.querySelector('.pick-detail');
  if (detailText && !detail)
    row.append(node('span', 'pick-detail', detailText));
  else if (!detailText) detail?.remove();
  else if (detail && detail.textContent !== detailText)
    detail.textContent = detailText;
}

function syncRow(
  rows: Map<string, HTMLElement>,
  choice: PickChoice,
  picked: string[],
  imageSrc: PickFilterConfig['imageSrc'],
): HTMLElement {
  const key = labelKey(choice.value);
  const sig = `${choice.imageKind ?? ''}|${choice.imageUrl ?? ''}`;
  const m = choice.milestone;
  const look = m
    ? `ms|${choice.text}|${m.openCount}|${m.closedCount}|${m.repos}`
    : choice.chip
      ? `chip|${choice.chip.color ?? ''}`
      : '';
  const existing = rows.get(key);
  if (existing) refreshRow(existing, choice, sig, look, imageSrc);
  const row = existing ?? buildRow(choice, key, sig, look, imageSrc);
  rows.delete(key);
  syncDetail(row, choice.detail);
  const text = row.querySelector('.pick-name');
  if (text && !choice.milestone && text.textContent !== choice.text)
    text.textContent = choice.text;
  const box = row.querySelector('input');
  if (box) {
    box.checked = picked.includes(key);
    // At the most, only a ticked box can still be changed.
    box.disabled = !box.checked && !toggleLabel(picked, key).includes(key);
  }
  return row;
}

// Put every choice's row in place, under its group's box when it has one, and
// say which groups were used.
function layOut(
  options: HTMLElement,
  choices: PickChoice[],
  rows: Map<string, HTMLElement>,
  picked: string[],
  imageSrc: PickFilterConfig['imageSrc'],
  groupBoxes: Map<string, HTMLElement>,
  nextHeadingId: () => string,
): Set<string> {
  let topPrev: Element | null = null;
  const used = new Set<string>();
  const inGroup = new Map<string, Element | null>();
  for (const choice of choices) {
    let parent: HTMLElement = options;
    let prev: Element | null = topPrev;
    if (choice.group) {
      const box = groupBoxFor(groupBoxes, choice.group, nextHeadingId);
      if (!used.has(choice.group)) {
        used.add(choice.group);
        topPrev = placeAfter(options, box, topPrev);
        inGroup.set(choice.group, box.querySelector('.pick-group-heading'));
      }
      parent = box;
      prev = inGroup.get(choice.group) ?? null;
    }
    const placed = placeAfter(
      parent,
      syncRow(rows, choice, picked, imageSrc),
      prev,
    );
    if (choice.group) inGroup.set(choice.group, placed);
    else topPrev = placed;
  }
  return used;
}

// The hint under the legend, with a note when the cap is near.
function hintFor(hint: string, picked: string[], options: HTMLElement): string {
  if (picked.length >= MAX_LABELS) return `${hint} Up to ${MAX_LABELS}.`;
  if (options.querySelector('input:disabled:not(:checked)'))
    return `${hint} No room for more.`;
  return hint;
}

// A group of checkboxes behind a disclosure button, not a native
// <select multiple> or an ARIA listbox: those have tested poorly with screen
// readers and on phones for years, while checkboxes in a fieldset are plain
// HTML every assistive technology already speaks.
// https://adrianroselli.com/2022/05/under-engineered-multi-selects.html
// https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/
export function mountPickFilter(
  host: HTMLElement,
  cfg: PickFilterConfig,
  onChange: (picked: string[]) => void,
): PickFilterControl {
  const id = host.id || 'label-filter';
  host.classList.add('label-filter');

  const button = node('button', 'label-filter-button col-filter');
  button.type = 'button';
  button.id = `${id}-button`;
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', `${id}-panel`);

  const panel = node('div', 'label-filter-panel');
  panel.id = `${id}-panel`;
  panel.hidden = true;
  // A press on a row's name, picture or padding lands on no focusable thing
  // inside the panel, so the browser gives focus to the nearest focusable
  // ancestor. A touch does that after pointerup, so the pointer-held flag
  // below is already clear by then (#4093). Make the panel that ancestor, so
  // focus stays inside the control. -1 keeps it out of the Tab order.
  panel.tabIndex = -1;

  const group = node('fieldset', 'label-filter-group');
  group.appendChild(node('legend', 'label-filter-legend', cfg.legend));
  const hint = node('p', 'label-filter-hint', cfg.hint);
  group.appendChild(hint);
  const options = node('div', 'label-filter-options');
  const empty = node('p', 'label-filter-empty', cfg.emptyText);
  group.append(options, empty);

  const clear = node('button', 'label-filter-clear', cfg.clearText);
  clear.type = 'button';
  panel.append(group, clear);

  const status = node('span', 'sr-only');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');

  host.replaceChildren(button, panel, status);

  let offeredNow: PickChoice[] = [];
  let pickedNow: string[] = [];

  // The group opens under the button, left edges level. When the button is
  // near the right of the window that would run off it, so the right edges
  // line up instead.
  function placePanel() {
    panel.classList.remove('align-end');
    const right = panel.getBoundingClientRect().right;
    if (right > document.documentElement.clientWidth - 8)
      panel.classList.add('align-end');
  }

  function close(refocus: boolean) {
    if (panel.hidden) return;
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (refocus) button.focus();
  }

  let pressing = false;
  button.addEventListener('click', () => {
    if (panel.hidden) {
      panel.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      placePanel();
    } else close(false);
  });
  host.addEventListener('keydown', (event) => {
    // A key means the press is over, even if its pointerup never arrived.
    pressing = false;
    if (event.key === 'Escape' && !panel.hidden) {
      // The panel closes, not the Filters sheet around it.
      event.stopPropagation();
      event.preventDefault();
      close(true);
    }
  });
  // Pressing a row's name moves focus to the nearest focusable ancestor of the
  // press, which inside the phone's scrolling Filters sheet is the sheet and
  // not the panel. That is not the reader leaving, and closing the panel on
  // it swallowed the click that was about to tick the row (#4093).
  host.addEventListener('pointerdown', () => {
    pressing = true;
    const done = () => {
      pressing = false;
    };
    document.addEventListener('pointerup', done, { once: true });
    document.addEventListener('pointercancel', done, { once: true });
  });
  host.addEventListener('focusout', (event) => {
    const next = event.relatedTarget as Node | null;
    if (next && !host.contains(next) && !pressing) close(false);
  });
  const onOutside = (event: Event) => {
    if (!host.contains(event.target as Node)) close(false);
  };
  document.addEventListener('pointerdown', onOutside);
  options.addEventListener('change', (event) => {
    const box = event.target as HTMLInputElement;
    onChange(toggleLabel(pickedNow, box.value));
  });
  clear.addEventListener('click', () => {
    onChange([]);
    button.focus();
  });

  const groupBoxes = new Map<string, HTMLElement>();
  const groupId = `${host.id || 'pick'}-group`;
  let groupCount = 0;

  function say(text: string) {
    status.textContent = '';
    // A changed node is what a live region speaks; the same text twice in a
    // row needs a beat between.
    setTimeout(() => {
      status.textContent = text;
    }, 50);
  }

  function restoreFocus(focused: HTMLInputElement, focusedName: string) {
    if (document.activeElement === focused && !focused.disabled) return;
    // The same box when it is still offered; otherwise the button, so focus
    // stays inside the open panel's control rather than dropping to the page.
    // A box disabled by the 20-pick cap counts as gone: it cannot take focus.
    // It is handed on at once, while it still holds focus: the browser blurs
    // it at its next style update, after which no redraw can tell.
    if (focused.isConnected && !focused.disabled)
      focused.focus({ preventScroll: true });
    else {
      button.focus({ preventScroll: true });
      say(`${focusedName || focused.value} is no longer offered`);
    }
  }

  function render(offered: PickChoice[], picked: string[], shared?: string) {
    offeredNow = dedupeChoices(offered);
    pickedNow = picked;

    // Moving a row to another parent (the repos group under their forge once a
    // second forge shows up) or removing it blurs the box inside. Note which
    // box the reader is on so focus can go back after the redraw.
    const focused = focusedBox(options);
    const focusedName = focused?.closest('label')?.textContent?.trim() ?? '';

    const rows = indexRows(options);
    const used = layOut(
      options,
      offeredNow,
      rows,
      picked,
      cfg.imageSrc,
      groupBoxes,
      () => `${groupId}-${++groupCount}`,
    );
    for (const [name, box] of Array.from(groupBoxes)) {
      if (!used.has(name)) {
        box.remove();
        groupBoxes.delete(name);
      }
    }
    for (const row of rows.values()) row.remove();

    if (focused) restoreFocus(focused, focusedName);

    empty.hidden = offeredNow.length > 0;
    clear.disabled = picked.length === 0;
    const full = hintFor(cfg.hint, picked, options);
    if (hint.textContent !== full) hint.textContent = full;
    nameButton(picked, shared);
  }

  // What the closed control says, to the eye and to a screen reader.
  function nameButton(picked: string[], shared?: string) {
    const named = picked.length === 0 && shared ? [labelKey(shared)] : picked;
    const summary = pickSummary(named, offeredNow, cfg.words, cfg.unoffered);
    if (button.textContent !== summary) button.textContent = summary;
    button.setAttribute('aria-label', `${cfg.ariaName}: ${summary}`);
  }

  render([], []);

  return {
    render,
    destroy() {
      document.removeEventListener('pointerdown', onOutside);
    },
    announce: say,
  };
}

const LABEL_CONFIG: PickFilterConfig = {
  legend: 'Label',
  hint: HINT,
  words: { all: 'All labels', many: 'labels' },
  clearText: 'Clear labels',
  emptyText: 'No labels on this page.',
  ariaName: 'Filter by label',
};

export function mountLabelFilter(
  host: HTMLElement,
  onChange: (picked: string[]) => void,
): LabelFilterControl {
  const control = mountPickFilter(host, LABEL_CONFIG, onChange);
  return {
    ...control,
    render: (offered, picked, colors, shared) =>
      control.render(
        offered.map((name) => ({
          value: name,
          text: name,
          chip: { color: colors?.get(labelKey(name)) },
        })),
        picked,
        shared,
      ),
  };
}

export const REPO_CONFIG: PickFilterConfig = {
  legend: 'Repo',
  hint: 'Shows items from any of the ticked repos.',
  words: { all: 'All repos', many: 'repos' },
  clearText: 'Clear repos',
  emptyText: 'No repos on this page.',
  ariaName: 'Filter by repo',
  imageSrc: avatarSrc,
  unoffered: repoName,
};

export const AUTHOR_CONFIG: PickFilterConfig = {
  legend: 'Author',
  hint: 'Shows items by any of the ticked authors.',
  words: { all: 'All authors', many: 'authors' },
  clearText: 'Clear authors',
  emptyText: 'No authors on this page.',
  ariaName: 'Filter by author',
  imageSrc: avatarSrc,
  unoffered: repoName,
};
