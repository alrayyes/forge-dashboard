<script lang="ts">
  import type { Snippet } from "svelte";

  // A list's count, in the card header above the rows it describes (#5896).
  // The page writes it by id. Sort and Group are on the search row below.
  let { children }: { children?: Snippet } = $props();
</script>

<p class="result-count" id="result-count"></p>
<span class="result-tag" id="result-tag" hidden>Filtered</span>
{@render children?.()}
