<script lang="ts">
  // The confirm dialogs behind the bulk buttons, each with the status line it
  // speaks through. Each dialog draws and wires itself. The page says what to
  // show in it and writes the status line by id.
  import RebaseAllDialog, {
    type RebaseAllLines,
  } from "./RebaseAllDialog.svelte";
  import RerunAllDialog from "./RerunAllDialog.svelte";
  import UpdateAllDialog, { type UpdateAllRow } from "./UpdateAllDialog.svelte";

  let { view }: { view: "pulls" | "issues" | "releases" | "bots" } = $props();

  let updateAll = $state<{ open: UpdateAllDialog<UpdateAllRow>["open"] }>();

  let rebaseAll = $state<RebaseAllDialog>();
  let rerunAll = $state<RerunAllDialog>();

  // Where focus goes when a run's button leaves from under it.
  export function focusSummary(kind: "update" | "rebase" | "rerun") {
    document.getElementById(`${kind}-all-status`)?.focus();
  }

  // Nothing opens on a page that draws no Rebase all.
  export function openRebaseAll(lines: RebaseAllLines, onconfirm: () => void) {
    rebaseAll?.open(lines, onconfirm);
  }

  // Nothing on a page that draws no Rerun.
  export function rerunDialog() {
    return rerunAll;
  }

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
  <span
    class="bulk-summary sr-only"
    id="rebase-all-status"
    role="status"
    tabindex="-1"
  ></span>
  <RebaseAllDialog bind:this={rebaseAll} />
{:else if view === "pulls"}
  <span
    class="bulk-summary sr-only"
    id="update-all-status"
    role="status"
    tabindex="-1"
  ></span>
  <UpdateAllDialog bind:this={updateAll} />
{/if}

{#if view === "bots" || view === "pulls"}
  <span
    class="bulk-summary sr-only"
    id="rerun-all-status"
    role="status"
    tabindex="-1"
  ></span>
  <RerunAllDialog bind:this={rerunAll} />
{/if}

<style>
  /* Focus lands on it when a run's button goes, so it has to be seen. */
  :global(.bulk-summary.sr-only:focus) {
    position: static;
    width: auto;
    height: auto;
    margin: 0;
    overflow: visible;
    clip: auto;
    clip-path: none;
    white-space: normal;
  }
</style>
