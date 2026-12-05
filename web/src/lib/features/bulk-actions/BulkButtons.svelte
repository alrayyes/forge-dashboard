<script lang="ts">
  // The header's bulk buttons: Update all on the pull requests page, Rebase all
  // on the bot page and Rerun failed checks on both. Each sits in a block that
  // starts hidden. The page finds the buttons and blocks by id and class, shows
  // a block when it has rows to act on, and writes the label and state itself.
  let { view }: { view: "pulls" | "issues" | "releases" | "bots" } = $props();
</script>

<div class="bulk-actions">
  {#if view === "pulls"}
    <div class="update-all bulk-action" hidden>
      <button
        type="button"
        class="update-all-button"
        id="update-all-button"
        aria-haspopup="dialog"
      >
        Update all
      </button>
    </div>
  {/if}
  {#if view === "bots"}
    <div class="rebase-all bulk-action" hidden>
      <div class="rebase-all-summary sr-only" id="rebase-all-summary">
        <p class="rebase-all-headline"></p>
        <p class="rebase-all-reason" hidden></p>
      </div>
      <ul class="strip-chips rebase-all-chips sr-only"></ul>
      <button
        type="button"
        class="rebase-all-button"
        id="rebase-all-button"
        aria-haspopup="dialog"
        aria-describedby="rebase-all-summary"
      >
        Rebase all
      </button>
    </div>
  {/if}
  {#if view === "bots" || view === "pulls"}
    <div class="rerun-all bulk-action" hidden>
      <button
        type="button"
        class="rerun-all-button"
        id="rerun-all-button"
        aria-haspopup="dialog"
      >
        Rerun failed checks
      </button>
    </div>
  {/if}
</div>
