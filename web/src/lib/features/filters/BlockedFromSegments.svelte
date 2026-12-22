<script lang="ts">
  // The Blocked and From choices that close the Refs row, in the filter bar and
  // again in the phone sheet. Kept together so the page draws one thing.
  import BlockedSegment from "./BlockedSegment.svelte";
  import FromSegment from "./FromSegment.svelte";

  let {
    sheet = false,
    issues = true,
  }: {
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
    // Blocked is an Issues-page choice only.
    issues?: boolean;
  } = $props();
</script>

<BlockedSegment {sheet} {issues} />
<FromSegment {sheet} />
