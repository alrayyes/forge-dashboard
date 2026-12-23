<script lang="ts">
  // The one way back from a filter (#8338): every bar, sheet and card draws it
  // here, so it says the same words everywhere. The caller gives the class that
  // sets where it sits, and anything else a button takes (id, disabled, onclick).
  import type { HTMLButtonAttributes } from "svelte/elements";

  let { class: className = "clear-filters", ...rest }: HTMLButtonAttributes =
    $props();
</script>

<button type="button" class={className} {...rest}>Clear filters</button>
