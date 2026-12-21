<!--
@component
The mark on a row someone else wrote, so it is not missed among your own. Draws
nothing for your own items or a bot's.
-->
<script lang="ts">
  import {
    type Authorship,
    outsideContributor,
  } from "#lib/data/outside-contributor.js";
  import AttrChip from "./ui/AttrChip.svelte";

  let { item, waiting = null }: { item: Authorship; waiting?: number | null } =
    $props();

  const label = $derived.by(() => {
    const mark = outsideContributor(item);
    if (!mark || !waiting) return mark;
    return `${mark} · no reply for ${waiting} ${waiting === 1 ? "day" : "days"}`;
  });
</script>

{#if label}<AttrChip name="outside" {label} icon="person" />{/if}

<style>
  /* Accent words and outline on no fill. web/src/lib/attr-chip-contrast.test.ts
     holds the words to 4.5:1. */
  :global(.attr-chip.outside) {
    color: var(--accent-text);
    border-color: var(--accent);
  }
</style>
