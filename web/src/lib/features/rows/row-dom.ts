import type { LockInfo } from '#lib/lock-info.js';
import type { CloseOffer } from './CloseButton.svelte';
import type { DependabotOffer } from './DependabotButton.svelte';
import type { MergeOffer } from './MergeButton.svelte';
import type { RenovateOffer } from './RenovateButton.svelte';
import { retrySaidBefore } from './retry-said.js';
import type { UpdateBranchOffer } from './UpdateBranchButton.svelte';

// Whether the list is wide enough for the one-line row (#4502). The width
// is the one the stylesheet's container query measures, root font size
// included.
export function oneLineList(): boolean {
  const list = document.getElementById('pr-rows');
  if (!list) return false;
  const rem =
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize) ||
    16;
  const style = getComputedStyle(list);
  const inner =
    list.clientWidth -
    (Number.parseFloat(style.paddingLeft) || 0) -
    (Number.parseFloat(style.paddingRight) || 0);
  return inner >= Math.max(1191, 74.5 * rem);
}

// A locked Merge or Close reads Retry, and so does a locked Update branch:
// two with one reason are one button drawn twice (#516). The row's own
// one is left out here, if one before it in the cell says the same;
// dedupeRetryButtons takes out the built ones.
export function unlessRetrySaid<T extends CloseOffer | UpdateBranchOffer>(
  offer: T | null,
  built: HTMLElement[],
  before: (MergeOffer | CloseOffer | UpdateBranchOffer | null)[] = [],
): T | null {
  if (offer?.kind !== 'locked' || !offer.retry) return offer;
  const reason = offer.reason;
  const said =
    built.some(
      (control) =>
        control.querySelector('.row-action')?.textContent === 'Retry' &&
        control.querySelector('.row-action-reason')?.textContent === reason,
    ) || retrySaidBefore(reason, before);
  return said ? null : offer;
}

// #516 regressed by #573: that PR dropped the per-row reason-text
// dedup on the theory that hiding the reason behind hover/focus meant
// "the same clutter can't happen" -- true for the text, but it missed
// that Merge/Update-branch/Close all render the *button itself* as
// the generic label "Retry" (lockedActionButton's onRetry branch)
// whenever they're locked, so two of them sharing one forge-wide
// reason are two pixel-identical, always-visible buttons regardless
// of whether the reason text under them is deduped. Confirmed live,
// screenshot against alrayyes/alrayyes.github.io#17.
//
// Scoped to buttons whose visible label is literally "Retry" --
// Dependabot/Renovate's own locked actions keep their distinct labels
// (Rebase/Recreate) and are never touched, since #517's original
// design deliberately kept those visible even sharing a reason: they
// aren't confusable with each other the way two "Retry"s are.
export function dedupeRetryButtons(statusCell: HTMLElement) {
  const seenReasons = new Set<string>();
  for (const locked of Array.from(
    statusCell.querySelectorAll<HTMLElement>('.row-action-locked'),
  )) {
    const button = locked.querySelector<HTMLButtonElement>('.row-action');
    if (button?.textContent !== 'Retry') continue;
    const reasonText =
      locked.querySelector<HTMLElement>('.row-action-reason')?.textContent ??
      '';
    if (!reasonText) continue;
    if (seenReasons.has(reasonText)) {
      locked.remove();
    } else {
      seenReasons.add(reasonText);
    }
  }
}

// A row inserted above the viewport must not push the reader's place down.
// Remember the first row on screen and where it was, and scroll by however
// far it moved: nothing, if the browser's own scroll anchoring got there
// first.
// Candidates in order of preference: the first row on screen, the rows
// below it, then the rows above, so a snapshot that removes the anchor
// itself still has a surviving row to hold on to.
export type ScrollAnchor = { key: string; top: number }[] | null;

export function rowKeyOf(row: HTMLElement): string | undefined {
  return row.dataset.prKey ?? row.dataset.issueKey;
}

export function captureScrollAnchor(): ScrollAnchor {
  if (window.scrollY <= 0) return null;
  const rows = Array.from(
    document.querySelectorAll<HTMLElement>('#pr-rows .row, #issue-rows .row'),
  ).flatMap((row) => {
    const key = rowKeyOf(row);
    const rect = row.getBoundingClientRect();
    return key ? [{ key, top: rect.top, bottom: rect.bottom }] : [];
  });
  const first = rows.findIndex((r) => r.bottom > 0);
  if (first < 0) return null;
  return [...rows.slice(first), ...rows.slice(0, first).reverse()].slice(0, 60);
}

export function lockedRenovate(label: string, lock: LockInfo): RenovateOffer {
  return { label, lock: lock.reason };
}

export function focusWaitChip(key: string) {
  Array.from(document.querySelectorAll<HTMLElement>('#pr-rows .row'))
    .find((r) => r.dataset.prKey === key)
    ?.querySelector<HTMLElement>('.wait-chip:not([hidden])')
    ?.focus({ preventScroll: true });
}

export const isBuilt = (control: unknown): control is HTMLElement =>
  control instanceof HTMLElement;
export const isDependabot = (control: unknown): control is DependabotOffer =>
  !!control && !isBuilt(control) && 'kind' in (control as object);
export const isRenovate = (control: unknown): control is RenovateOffer =>
  !!control && !isBuilt(control) && !isDependabot(control);
