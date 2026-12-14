import type { ComponentProps } from 'svelte';
import { domSafeId, prKey } from '../../data/pull-key.js';
import type { IssueDialogItem } from '../../data/wire.js';
import type MilestoneChip from '../../ui/MilestoneChip.svelte';

/** What the dialog asks of the page when the milestone's dialog opens one. */
export type MilestoneOpens = Pick<
  ComponentProps<typeof MilestoneChip>,
  'onOpenIssue' | 'onOpenLinked' | 'leave'
>;

/**
 * The milestone chip of an issue's pop-up (#6972): the row's chip, with an id
 * of its own so focus returns to it. Null for an issue with no milestone, so
 * the pop-up draws neither the chip nor an empty label.
 */
export function popUpMilestone(
  item: IssueDialogItem,
  opens: MilestoneOpens,
): ComponentProps<typeof MilestoneChip> | null {
  if (!item.milestone) return null;
  return {
    title: item.milestone.title,
    openCount: item.milestone.openCount,
    closedCount: item.milestone.closedCount,
    id: `dialog-milestone-chip-${domSafeId(prKey(item))}`,
    targets: [
      { forge: item.forge, repo: item.repo, number: item.milestone.number },
    ],
    ...opens,
  };
}
