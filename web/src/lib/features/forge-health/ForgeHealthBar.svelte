<script lang="ts">
  // The toolbar's forge health: the chips, and the one polite live region that
  // says the state. The chips are redrawn on every snapshot, so they can't be
  // live themselves: the region's text changes only when the state it states
  // does (WCAG 4.1.3). It exists from first paint so the first announcement is
  // spoken.
  import type { ComponentProps } from "svelte";
  import ForgeHealth from "./ForgeHealth.svelte";
  import { healthAnnouncement } from "./health-announcement.js";

  let { forges, ago }: ComponentProps<typeof ForgeHealth> = $props();

  // Worked out again for each new snapshot. Svelte writes the text only when
  // the string differs.
  const announcement = $derived(healthAnnouncement(forges));
</script>

<div id="forge-health">
  <ForgeHealth {forges} {ago} />
</div>
<span
  id="forge-health-live"
  class="sr-only"
  role="status"
  aria-live="polite"
  aria-atomic="true"
>
  {announcement}
</span>

<style>
  /* :global(...):where(*), as in features/rows/AuthorAndTimes.svelte. */
  :global(#forge-health):where(*) {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    flex-wrap: wrap;
  }
</style>
