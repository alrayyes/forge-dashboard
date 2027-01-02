<!--
@component
Text with what a search matched in <mark> (#8468), for a row's title, number,
milestone name and linked number. The ranges come from the search's own matcher
(search-marks.ts). No whitespace between the nodes: the text reads as one.
-->
<script lang="ts">
  import { markSegments, type Range } from "#lib/ui/search-marks.js";

  let { text, ranges }: { text: string; ranges: Range[] } = $props();
</script>

<!-- prettier-ignore -->
{#each markSegments(text, ranges) as segment, i (i)}{#if segment.marked}<mark class="search-mark">{segment.text}</mark>{:else}{segment.text}{/if}{/each}

<style>
  /* No weight change, so marking moves nothing. */
  :global(mark.search-mark) {
    background: var(--warning-bg);
    color: var(--ink);
    text-decoration: underline 2px var(--warning);
    text-underline-offset: 2px;
  }
  /* The one flash after a typing pause (mark-flash.ts). The text colour never
     moves. */
  @media (prefers-reduced-motion: no-preference) {
    :global(mark.search-mark[data-flash]) {
      animation: search-mark-flash var(--cue-ms) var(--cue-ease);
    }
  }
  @keyframes -global-search-mark-flash {
    from {
      background: color-mix(in srgb, var(--warning) 45%, var(--surface));
      box-shadow: 0 0 0 2px var(--warning);
    }
    to {
      box-shadow: 0 0 0 0 var(--warning);
    }
  }
  @media (forced-colors: active) {
    :global(mark.search-mark) {
      background: Mark;
      color: MarkText;
      text-decoration-color: MarkText;
    }
  }
</style>
