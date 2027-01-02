// The details dialog's header and status block for a pull request (#1563). It
// follows the row's three tiers and is built by the row's own builders, so the
// two cannot drift: the CI slot and the merge state first, the attributes (the
// row's cluster, then labels and the release version) below the title.

import { forgeLabelOf } from '#lib/data/forges.js';
import { isQueued } from '#lib/data/row-state.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { queuedDetails } from '#lib/merge-queue.js';
import { labelChips } from '#lib/ui/attr-chip-model.js';
import { el } from '#lib/ui/dom.js';
import type { createHeaderParts } from '#lib/ui/drawn-parts.js';
import { releaseVersion } from '#lib/ui/release-version.js';
import { shippedModel } from '#lib/ui/shipped-in.js';
import { armedDetails, type autoMergeChip } from '#lib/wait-chip.js';
import type { createRowChips } from './row-chips.js';
import {
  conflictShown,
  stoppedCiReason,
  withoutAutoUpdateChip,
} from './row-values.js';

type RowChips = ReturnType<typeof createRowChips>;

export type DialogHeaderPage<Related> = Pick<
  RowChips,
  'ciPillProps' | 'mergeFacts' | 'attributeChips' | 'statusModel'
> & {
  parts: Pick<
    ReturnType<typeof createHeaderParts>,
    'drawCi' | 'drawMerge' | 'drawStatusBlock' | 'cluster'
  >;
  // Builds with the dialog's ids, so they are the ones the footer's buttons
  // are described by (#4531).
  inDialogScope: <T>(build: () => T) => T;
  isSettled: (item: PullRequestItem) => boolean;
  // Marks an element as an earlier answer while the forge can't be asked.
  claimed: (pill: HTMLElement, item: PullRequestItem) => HTMLElement;
  // The header draws a switch for it, so no chip repeats it (#6183).
  hasAutoMergeSwitch: (item: PullRequestItem) => boolean;
  armedChipOf: (item: PullRequestItem) => ReturnType<typeof autoMergeChip>;
  // The tickets it closes, references and mentions (#4220).
  related: (item: PullRequestItem) => Related;
};

export function createDialogHeader<Related>(page: DialogHeaderPage<Related>) {
  // Fields the row has, nothing else.
  function detailsStatus(item: PullRequestItem) {
    const state = el('div', 'details-state');
    state.setAttribute('role', 'group');
    state.setAttribute('aria-label', 'Status');
    const slot = el('div', 'ci-slot');
    // The dialog's pill opens the checks too, under its own id so it
    // doesn't share one with the row behind it (#5191).
    page.parts.drawCi(
      slot,
      page.inDialogScope(() => page.ciPillProps(item, true)),
    );
    state.appendChild(slot);
    const facts = page.inDialogScope(() => page.mergeFacts(item, false));
    // A confirmed conflict is a note in the body that names its files (#7283),
    // so the header leaves them out.
    const merge =
      conflictShown(item) && !page.isSettled(item)
        ? { ...facts, conflict: { ...facts.conflict, files: [] } }
        : facts;
    page.parts.drawMerge(state, merge);
    // The switch says auto-merge is on, or else the armed block under the
    // header does (#4655), so the chip would be a second statement.
    const said =
      page.hasAutoMergeSwitch(item) ||
      (!page.isSettled(item) && page.armedChipOf(item) !== null);
    // The Automation card's switch says the Auto-update choice too.
    const chips = withoutAutoUpdateChip(
      page.attributeChips(item),
      !page.isSettled(item) && Boolean(item.autoUpdate),
    ).filter((chip) => !(said && chip.name === 'auto-merge'));
    if (item.kind === 'release') {
      const version = releaseVersion(item.title);
      if (version) chips.push({ name: 'mono', label: `v${version}` });
    }
    chips.push(...labelChips(item.labels));
    const attributes = page.parts.cluster(
      'Attributes',
      chips,
      null,
      shippedModel(item.shippedIn, { forge: item.forge, repo: item.repo }),
    );
    return { state, attributes, related: page.related(item) };
  }

  // The dialog's block, a node its footer adopts. Its footer already lists
  // every action, so it has no button.
  function statusArea(item: PullRequestItem): HTMLElement | null {
    // A confirmed conflict's own status is the dialog's red note (#7283).
    if (item.status?.code === 'conflict' && conflictShown(item)) return null;
    const model = page.statusModel(item, false);
    if (!model) return null;
    const { earlier, ...block } = model;
    // The stop's id is the dialog's own, not the row's behind it.
    if (block.stopId) block.stopId = stoppedReasonId(item);
    const area = el('div', 'status-area');
    page.parts.drawStatusBlock(area, block);
    return earlier === null ? area : page.claimed(area, item);
  }

  // The armed state's whole wording, in the details dialog (#4971). The Merge
  // block's reason is left out when the status under it already says it.
  function armedLines(
    item: PullRequestItem,
    status: HTMLElement | null,
  ): string[] | null {
    const chip = page.armedChipOf(item);
    // The header's Stopped chip already says it, so nothing below does (#6482).
    if (!chip || stoppedReasonId(item)) return null;
    const reason = stoppedCiReason(item);
    if (reason && !status?.textContent?.includes(reason)) chip.detail = reason;
    return armedDetails(chip);
  }

  // The same wording as a block of its own, for a pull request whose dialog
  // has no switch to hold it.
  function autoMergeDetails(
    item: PullRequestItem,
    status: HTMLElement | null,
  ): HTMLElement | null {
    const [title, ...rest] = armedLines(item, status) ?? [];
    if (title === undefined) return null;
    const block = el('div', 'details-auto-merge');
    block.appendChild(el('strong', '', title));
    for (const words of rest) block.appendChild(el('span', '', words));
    return block;
  }

  // The armed wait, said in the Auto-merge row of the Automation card (#7281).
  // The reason beside the header's Stopped chip, for the switch to name.
  function stoppedReasonId(item: PullRequestItem): string | undefined {
    return page.inDialogScope(() => page.mergeFacts(item, false)).stopped?.id;
  }

  // Null where there is no switch, which leaves the words in the status block.
  function armedWords(item: PullRequestItem): string[] | null {
    if (page.isSettled(item) || !page.hasAutoMergeSwitch(item)) return null;
    return armedLines(item, statusArea(item));
  }

  function dialogStatus(item: PullRequestItem): HTMLElement | null {
    if (page.isSettled(item)) return null;
    // Nothing else is waited on while the merge queue has it (#8765).
    if (item.mergeQueuePlace && isQueued(item))
      return queuedDetails(item.mergeQueuePlace, forgeLabelOf(item.forge));
    const status = statusArea(item);
    if (page.hasAutoMergeSwitch(item)) return status;
    const armed = autoMergeDetails(item, status);
    if (!armed || !status) return armed ?? status;
    const both = el('div');
    both.append(armed, status);
    return both;
  }

  // What the red note says about a confirmed conflict (#7283), marked as an
  // earlier answer while the forge can't be asked.
  function conflict(item: PullRequestItem) {
    if (!conflictShown(item)) return null;
    return {
      base: item.baseBranch?.trim() || 'the base branch',
      files: item.conflictFiles ?? [],
      mark: (note: HTMLElement) => page.claimed(note, item),
    };
  }

  return {
    detailsStatus,
    dialogStatus,
    armedWords,
    stoppedReasonId,
    conflict,
  };
}
