<script lang="ts">
  // The confirm dialogs behind the bulk buttons, each with the line that says
  // what its run did. Each dialog draws and wires itself. The page says what to
  // show in it and what the line reads.
  import { flushSync } from "svelte";
  import { PAGE_LINE_ID, pageSwitchLabel } from "#lib/auto-update.js";
  import type { KeepKind, KeepOffer } from "./bulk-actions.js";
  import RebaseAllDialog, {
    type RebaseAllLines,
  } from "./RebaseAllDialog.svelte";
  import RerunAllDialog from "./RerunAllDialog.svelte";
  import UpdateAllDialog, { type UpdateAllRow } from "./UpdateAllDialog.svelte";

  let { view }: { view: "pulls" | "issues" | "releases" | "bots" } = $props();

  let updateAll = $state<{ open: UpdateAllDialog<UpdateAllRow>["open"] }>();

  let rebaseAll = $state<RebaseAllDialog>();
  let rerunAll = $state<RerunAllDialog>();

  // Whether the page is kept up to date, which the line above the rows says.
  let kept = $state.raw(false);

  export function keptLine(kind: KeepKind, on: boolean) {
    if (kind !== (view === "bots" ? "rebase" : "update")) return;
    kept = on;
    flushSync();
  }

  export function say(kind: "update" | "rebase" | "rerun", line: string) {
    const status = document.getElementById(`${kind}-all-status`);
    if (status) status.textContent = line;
  }

  // Where focus goes when a run's button leaves from under it.
  export function focusSummary(kind: "update" | "rebase" | "rerun") {
    document.getElementById(`${kind}-all-status`)?.focus();
  }

  // Nothing opens on a page that draws no Rebase all.
  export function openRebaseAll(
    lines: RebaseAllLines,
    onconfirm: () => void,
    keep?: KeepOffer,
  ) {
    rebaseAll?.open(lines, onconfirm, keep);
  }

  // Nothing on a page that draws no Rerun.
  export function rerunDialog() {
    return rerunAll;
  }

  // Nothing opens on a page that draws no Update all.
  export function openUpdateAll<Row extends UpdateAllRow>(
    rows: readonly Row[],
    onconfirm: (shown: Row[], unticked: Row[]) => void,
    keep?: KeepOffer,
  ) {
    updateAll?.open(
      rows,
      onconfirm as (shown: UpdateAllRow[], unticked: UpdateAllRow[]) => void,
      keep,
    );
  }
</script>

{#if kept && (view === "bots" || view === "pulls")}
  <p class="page-kept" id={PAGE_LINE_ID}>
    {pageSwitchLabel(view === "bots")} is on, so Auto-update is on for every
    {view === "bots" ? "bot " : ""}pull request here and its switches are
    locked.
  </p>
{/if}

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
  /* Above the rows while the page is kept up to date (#8611), and only where
     a row has a switch for it to speak of. */
  :global(.page-kept):where(*) {
    margin: 0;
    padding: 8px 18px;
    border-bottom: 1px solid var(--border);
    font-size: 0.8125rem;
    color: var(--ink);
    background: color-mix(in srgb, var(--accent) 7%, var(--surface));
  }
  :global(.board:not(:has(.row-action-auto-update)) .page-kept) {
    display: none;
  }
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
