<script lang="ts">
  import type { Snippet } from "svelte";
  import { GroupSelect, SortSelect } from "./features/filters/index.js";

  // A list's count, Sort and Group, in the card header above the rows they
  // describe (#5896, #5870). The page writes the count and finds the selects by
  // id. Both selects start hidden and come in once the list is known to have
  // something for them to do (#4276, #4680).
  let {
    noun,
    children,
  }: { noun: "pull requests" | "issues"; children?: Snippet } = $props();
</script>

<p class="result-count" id="result-count"></p>
<span class="result-tag" id="result-tag" hidden>Filtered</span>
{@render children?.()}
<div class="board-sorting">
  <SortSelect {noun} hidden />
  <GroupSelect hidden />
</div>
