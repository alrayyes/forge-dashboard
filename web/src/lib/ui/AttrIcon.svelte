<!--
@component
The small outline icon of an attribute chip, or of a count on a row, and of an
item in the issue state menu, which draws it larger. Decorative: the words
beside it say what it means.
-->
<script lang="ts">
  import type { AttrIconName } from "./attr-chip-model.js";

  // Pixels on a side. Unset keeps the chip size from the stylesheet.
  let { name, size }: { name: AttrIconName; size?: number } = $props();
</script>

<!-- No whitespace between the nodes. -->
<svg
  viewBox="0 0 16 16"
  class="attr-icon"
  style:width={size ? `${size}px` : undefined}
  style:height={size ? `${size}px` : undefined}
  aria-hidden="true"
  focusable="false"
>
  {#if name === "check-circle"}<circle cx="8" cy="8" r="6.25" /><path
      d="m5.5 8 1.8 1.8 3.5-3.5"
    />{:else if name === "not-planned"}<circle cx="8" cy="8" r="6.25" /><path
      d="M3.6 12.4l8.8-8.8"
    />{:else if name === "comment"}<path
      d="M2.5 3h11v7.5H7.2L4.5 13v-2.5H2.5z"
    />{:else if name === "reopen"}<circle cx="8" cy="8" r="6.25" /><circle
      cx="8"
      cy="8"
      r="1"
    />{:else if name === "star"}<path
      d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2 .7-4.3-3.1-3 4.3-.6z"
    />{:else if name === "person"}<circle cx="8" cy="5" r="2.75" /><path
      d="M2.8 14c.4-2.8 2.5-4.2 5.2-4.2s4.8 1.4 5.2 4.2"
    />{:else if name === "fork"}<circle cx="4" cy="3.5" r="1.5" /><circle
      cx="12"
      cy="3.5"
      r="1.5"
    /><circle cx="8" cy="12.5" r="1.5" /><path
      d="M4 5v1.5c0 1 .8 1.5 2 1.5h4c1.2 0 2-.5 2-1.5V5M8 8v3"
    />{:else if name === "auto-merge"}<circle cx="4" cy="3.5" r="1.5" /><circle
      cx="4"
      cy="12.5"
      r="1.5"
    /><circle cx="12" cy="8" r="1.5" /><path
      d="M4 5v6M4 8h6.5"
    />{:else if name === "draft"}<path
      d="M3 13l.7-3L11 2.7 13.3 5 6 12.3z"
    />{:else if name === "bot"}<rect
      x="2.5"
      y="5"
      width="11"
      height="8"
      rx="2"
    /><path
      d="M8 2.5V5M5.8 8.5v1M10.2 8.5v1"
    />{:else if name === "behind"}<path
      d="M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3.5 13.5h9"
    />{:else if name === "auto-update"}<path
      d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3"
    />{:else if name === "calendar"}<rect
      x="2.5"
      y="3.5"
      width="11"
      height="10"
      rx="2"
    /><path d="M2.5 7h11M5.5 2v3M10.5 2v3" />{:else if name === "branch"}<circle
      cx="4.5"
      cy="3.5"
      r="1.5"
    /><circle cx="4.5" cy="12.5" r="1.5" /><circle
      cx="11.5"
      cy="5"
      r="1.5"
    /><path
      d="M4.5 5v6M11.5 6.5c0 2.2-1.6 3-4 3H4.5"
    />{:else if name === "no-pipeline"}<circle
      cx="8"
      cy="8"
      r="6.25"
      stroke-dasharray="2 2"
    />{:else}<path d="M2.5 2.5h5.2l6 6-5.2 5.2-6-6z" /><circle
      cx="5.5"
      cy="5.5"
      r="1"
    />{/if}
</svg>

<style>
  /* Plain :global(), with no :where() to scope by: the class says exactly what
     this is, and the rule keeps the specificity it had in /style.css. */
  :global(.attr-icon) {
    width: 11px;
    height: 11px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
