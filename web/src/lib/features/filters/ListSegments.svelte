<script lang="ts">
  // The Refs, Blocked and From choices, in the filter bar and again in the
  // phone sheet. Kept together so the page draws one thing and the two copies
  // cannot drift.
  import BlockedSegment from "./BlockedSegment.svelte";
  import FromSegment from "./FromSegment.svelte";
  import RefsSegment from "./RefsSegment.svelte";

  let {
    pulls,
    sheet = false,
    issues = true,
  }: {
    // Which question Refs asks: about an issue, or about a pull request.
    pulls: boolean;
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
    // Blocked is an Issues-page choice only.
    issues?: boolean;
  } = $props();
</script>

<RefsSegment {pulls} {sheet} />
<BlockedSegment {sheet} {issues} />
<FromSegment {sheet} />
