<script lang="ts">
  // The From choice on Pull requests and Issues: Anyone or Outside contributors.
  // It is drawn in the filter bar and again in the phone Filters sheet, so the
  // two cannot drift apart. The page finds the buttons by data-from and sets
  // aria-pressed.
  let {
    sheet = false,
  }: {
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
  } = $props();
</script>

<div
  class={["segment", "from-group", sheet && "sheet-only"]}
  role="group"
  aria-label="From"
>
  <span class="am-label" aria-hidden="true">From</span>
  <button type="button" data-from="any" aria-pressed="true">Anyone</button>
  <button
    type="button"
    data-from="outside"
    aria-label="From outside contributors"
    aria-pressed="false"
  >
    Outside contributors
  </button>
</div>
