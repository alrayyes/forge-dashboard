<script lang="ts">
  // The Blocked choice on the Issues page: Any, Can start or Blocked. It is
  // drawn in the filter bar and again in the phone Filters sheet, so the two
  // cannot drift apart. The page finds the buttons by data-blocked and sets
  // aria-pressed.
  let {
    sheet = false,
    issues = true,
  }: {
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
    // Only the Issues page has the choice; any other page draws nothing.
    issues?: boolean;
  } = $props();
</script>

{#if issues}
  <div
    class={["segment", "blocked-group", sheet && "sheet-only"]}
    role="group"
    aria-label="Blocked"
  >
    <span class="am-label" aria-hidden="true">Blocked</span>
    <button type="button" data-blocked="any" aria-pressed="true">Any</button>
    <button
      type="button"
      data-blocked="can-start"
      aria-label="Can start, nothing open blocks it"
      aria-pressed="false"
    >
      Can start
    </button>
    <button
      type="button"
      data-blocked="blocked"
      aria-label="Blocked, something open blocks it"
      aria-pressed="false"
    >
      Blocked
    </button>
  </div>
{/if}
