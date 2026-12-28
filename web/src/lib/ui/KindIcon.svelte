<!--
@component
What a pill points at, as a shape: the navigation's own glyphs for Issues (a
ring with a dot) and Pull requests (two branches), the same for both forges. It
takes the pill's colour. Decorative: the pill's name and tip say what it is.
-->
<script lang="ts">
  import type { PillKind } from "./pill-model.js";

  let { kind }: { kind: PillKind } = $props();
</script>

<svg
  class="kind-icon"
  data-kind={kind}
  viewBox="0 0 24 24"
  width="12"
  height="12"
  aria-hidden="true"
  focusable="false"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  {#if kind === "issue"}
    <circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="1" />
  {:else}
    <circle cx="18" cy="18" r="3" /><circle cx="6" cy="6" r="3" /><path
      d="M13 6h3a2 2 0 0 1 2 2v7M6 9v12"
    />
  {/if}
</svg>

<style>
  .kind-icon {
    flex: none;
    align-self: center;
    vertical-align: middle;
  }
</style>
