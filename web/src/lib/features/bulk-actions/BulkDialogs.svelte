<script lang="ts">
  // The confirm dialogs behind the bulk buttons, each with the status line it
  // speaks through. Update all draws and wires its own. The page finds the
  // other two by id, fills their lists and opens them itself.
  import UpdateAllDialog, { type UpdateAllRow } from "./UpdateAllDialog.svelte";

  let { view }: { view: "pulls" | "issues" | "releases" | "bots" } = $props();

  let updateAll = $state<{ open: UpdateAllDialog<UpdateAllRow>["open"] }>();

  // Nothing opens on a page that draws no Update all.
  export function openUpdateAll<Row extends UpdateAllRow>(
    rows: readonly Row[],
    onconfirm: (shown: Row[], unticked: Row[]) => void,
  ) {
    updateAll?.open(
      rows,
      onconfirm as (shown: UpdateAllRow[], unticked: UpdateAllRow[]) => void,
    );
  }
</script>

{#if view === "bots"}
  <span class="sr-only" id="rebase-all-status" role="status"></span>
  <dialog
    id="rebase-all-dialog"
    class="rebase-all-dialog"
    aria-labelledby="rebase-all-title"
  >
    <h2 id="rebase-all-title">Rebase pull requests?</h2>
    <p>Asks Dependabot and Renovate to rebase. Nothing is pushed by you.</p>
    <ul class="rebase-all-list" id="rebase-all-list"></ul>
    <div class="rebase-all-left-out" id="rebase-all-left-out" hidden>
      <h3 id="rebase-all-left-out-title">Left out</h3>
      <ul
        class="rebase-all-list rebase-all-left-out-list"
        id="rebase-all-left-out-list"
        aria-labelledby="rebase-all-left-out-title"
      ></ul>
    </div>
    <div class="rebase-all-actions">
      <button type="button" id="rebase-all-cancel">Cancel</button>
      <button type="button" id="rebase-all-confirm">Rebase</button>
    </div>
    <p class="rebase-all-hint">Esc closes this.</p>
  </dialog>
{:else if view === "pulls"}
  <span class="sr-only" id="update-all-status" role="status"></span>
  <UpdateAllDialog bind:this={updateAll} />
{/if}

{#if view === "bots" || view === "pulls"}
  <span class="sr-only" id="rerun-all-status" role="status"></span>
  <dialog
    id="rerun-all-dialog"
    class="rebase-all-dialog rerun-all-dialog"
    aria-labelledby="rerun-all-title"
  >
    <h2 id="rerun-all-title">Rerun pull requests?</h2>
    <p id="rerun-all-intro">
      Restarts only the failed jobs of each pull request, on its own forge.
    </p>
    <p class="rebase-all-hint" id="rerun-all-checking" role="status" hidden></p>
    <div id="rerun-all-plan">
      <h3 id="rerun-all-will-title">Will rerun</h3>
      <ul
        class="rebase-all-list"
        id="rerun-all-list"
        aria-labelledby="rerun-all-will-title"
      ></ul>
      <div class="rebase-all-left-out" id="rerun-all-left-out" hidden>
        <h3 id="rerun-all-left-out-title">Can't rerun</h3>
        <ul
          class="rebase-all-list rebase-all-left-out-list"
          id="rerun-all-left-out-list"
          aria-labelledby="rerun-all-left-out-title"
        ></ul>
      </div>
    </div>
    <ul class="rerun-all-result" id="rerun-all-result" hidden></ul>
    <div class="rebase-all-actions">
      <button type="button" id="rerun-all-cancel">Cancel</button>
      <button type="button" id="rerun-all-confirm">Rerun</button>
    </div>
    <p class="rebase-all-hint">Esc closes this.</p>
  </dialog>
{/if}
