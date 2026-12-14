// A group's heading as a line of either keyed list.

import type { ComponentProps } from 'svelte';
import type GroupHeading from './GroupHeading.svelte';

export type HeadingProps = ComponentProps<typeof GroupHeading>;

export function headingLine(heading: HeadingProps) {
  const { group, info } = heading;
  return {
    // A milestone's group keeps its element while its first row changes.
    key: group.milestone
      ? `heading milestone ${group.milestone.key}`
      : `heading ${group.forge} ${group.repo} ${group.name}`,
    kind: 'heading' as const,
    // A copy, so a kept heading reads what the page knows now.
    heading: { ...heading, info: info && { ...info } },
  };
}
