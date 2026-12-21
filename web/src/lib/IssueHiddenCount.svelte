<script lang="ts">
  // What the viewer's settings hide from the Issues list, in the list header
  // (#5896): always drawn once the settings are known. Plain text at 0, a link
  // to the rules above it.
  let { count }: { count: number } = $props();
</script>

<span class="hidden-count" id="issue-hidden-count">
  {#if count > 0}
    <a href="/settings.html#issue-settings">{count} hidden</a>
  {:else}
    0 hidden
  {/if}
</span>
