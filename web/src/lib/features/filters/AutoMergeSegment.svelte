<script lang="ts">
  // The Auto-merge choice on the pull requests page: Any, On or Off. It is drawn
  // in the filter bar and again in the phone Filters sheet, so the two cannot
  // drift apart. The page finds the buttons by data-am and sets aria-pressed.
  let {
    sheet = false,
  }: {
    // The copy for the phone sheet, shown there only.
    sheet?: boolean;
  } = $props();
</script>

<div
  class={["segment", "am-group", sheet && "sheet-only"]}
  role="group"
  aria-label="Auto-merge"
>
  <span class="am-label" aria-hidden="true">Auto-merge</span>
  <button type="button" data-am="any" aria-pressed="true">Any</button>
  <button
    type="button"
    data-am="on"
    aria-label="Auto-merge on"
    aria-pressed="false"
  >
    On
  </button>
  <button
    type="button"
    data-am="off"
    aria-label="Auto-merge off"
    aria-pressed="false"
  >
    Off
  </button>
</div>
