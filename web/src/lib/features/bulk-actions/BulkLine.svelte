<!--
@component
A line in a Rebase all or Rerun list: the forge badge, the pull request and,
when it is left out, why.
-->
<script lang="ts">
  import { bulkItemText } from "#lib/data/bulk-copy.js";
  import ForgeBadge from "#lib/ForgeBadge.svelte";
  import type { UpdateAllRow } from "./UpdateAllDialog.svelte";

  let { item, why }: { item: UpdateAllRow; why?: string } = $props();
</script>

<li class="rebase-all-item">
  <ForgeBadge forge={item.forge} />{bulkItemText(item)}{#if why}<span
      class="rebase-all-why"
    >
      {why}
    </span>{/if}
</li>
