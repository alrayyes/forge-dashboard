<script lang="ts">
  // The confirm dialogs behind the bulk buttons, each with the line that says
  // what its run did. Each dialog draws and wires itself. The page says what to
  // show in it and what the line reads.
  import RebaseAllDialog, {
    type RebaseAllLines,
  } from "./RebaseAllDialog.svelte";
  import RerunAllDialog from "./RerunAllDialog.svelte";
  import UpdateAllDialog, { type UpdateAllRow } from "./UpdateAllDialog.svelte";

  let { view }: { view: "pulls" | "issues" | "releases" | "bots" } = $props();

  let updateAll = $state<{ open: UpdateAllDialog<UpdateAllRow>["open"] }>();

  let rebaseAll = $state<RebaseAllDialog>();
  let rerunAll = $state<RerunAllDialog>();

  export function say(kind: "update" | "rebase" | "rerun", line: string) {
    const status = document.getElementById(`${kind}-all-status`);
    if (status) status.textContent = line;
  }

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
  <span class="bulk-summary" id="rebase-all-status" role="status" tabindex="-1"
  ></span>
  <RebaseAllDialog bind:this={rebaseAll} />
{:else if view === "pulls"}
  <span class="bulk-summary" id="update-all-status" role="status" tabindex="-1"
  ></span>
  <UpdateAllDialog bind:this={updateAll} />
{/if}

{#if view === "bots" || view === "pulls"}
  <span class="bulk-summary" id="rerun-all-status" role="status" tabindex="-1"
  ></span>
  <RerunAllDialog bind:this={rerunAll} />
{/if}

<style>
  /* Empty until a run ends. Hidden by size, not display, so the live region is
     already there when its words arrive. */
  :global(.bulk-summary:not(:empty)):where(*) {
    display: block;
    margin: 0 0 12px;
    font-size: 0.8125rem;
    line-height: 20px;
    color: var(--ink);
  }
</style>
