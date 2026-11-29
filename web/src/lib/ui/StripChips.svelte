<!--
@component
The count chips of an Update all or Rebase all strip (#3276), as list items:
a count with its words, so it reads alone. The tint is extra, and a zero count
stays neutral. A glyph is optional and hidden from assistive technology.
-->
<script lang="ts">
  import type { StripChip } from "../strip-chip.js";
  import type { AttrIconName } from "./attr-chip-model.js";
  import AttrIcon from "./AttrIcon.svelte";

  let { chips }: { chips: (StripChip & { glyph?: AttrIconName })[] } = $props();
</script>

<!-- No whitespace between the nodes. -->
{#each chips as chip}<li
    class={chip.tone ? `strip-chip ${chip.tone}` : "strip-chip"}
  >
    {#if chip.glyph}<AttrIcon name={chip.glyph} />{/if}{chip.text}
  </li>{/each}
