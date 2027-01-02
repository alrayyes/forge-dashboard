<script lang="ts">
  // What the viewer's settings hide from the Issues list, in the list header
  // (#5896): always drawn once the settings are known. Plain text at 0, a link
  // to the rules above it.
  import { ISSUE_SETTINGS_HREF } from "../data/settings-links.js";

  let { count }: { count: number } = $props();
</script>

<span class="hidden-count" id="issue-hidden-count">
  {#if count > 0}
    <a
      href={ISSUE_SETTINGS_HREF}
      aria-label="{count} hidden by your settings, open Settings"
    >
      {count} hidden
    </a>
  {:else}
    0 hidden
  {/if}
</span>
