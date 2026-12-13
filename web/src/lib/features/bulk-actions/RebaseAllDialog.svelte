<!--
@component
The confirm behind Rebase all: the rows that will be asked, and the ones left
out with why. `open` shows it with Cancel focused. Rebase closes it and answers;
Cancel and Escape ask for nothing.
-->
<script lang="ts" module>
  import type { UpdateAllRow } from "./UpdateAllDialog.svelte";

  export type RebaseAllLines = {
    eligible: readonly { item: UpdateAllRow }[];
    leftOut: readonly { item: UpdateAllRow; reason: string }[];
  };
</script>

<script lang="ts">
  import { flushSync } from "svelte";
  import { bulkConfirmTitle } from "#lib/bulk-copy.js";
  import { syncScrollRegion } from "#lib/scroll-region.js";
  import BulkLine from "./BulkLine.svelte";
  import ConfirmDialog from "./ConfirmDialog.svelte";

  let dialog = $state<HTMLDialogElement>();
  let list: HTMLUListElement;
  let cancel: HTMLButtonElement;
  let plan = $state.raw<RebaseAllLines>();
  let confirmed = () => {};
  let stopScroll: (() => void) | null = null;

  function stopWatching() {
    stopScroll?.();
    stopScroll = null;
  }

  export function open(lines: RebaseAllLines, onconfirm: () => void) {
    plan = lines;
    confirmed = onconfirm;
    // The lines must be there to be measured.
    flushSync();
    dialog?.showModal();
    // Cancel is the safe default, whether or not the list becomes a stop.
    cancel.focus();
    // A list that scrolls is a named tab stop, for as long as it scrolls
    // (#3402): the viewport and text size can change while this is open.
    stopWatching();
    stopScroll = syncScrollRegion(list, {
      label: `Pull requests to rebase (${lines.eligible.length})`,
    });
  }

  function confirm() {
    dialog?.close();
    confirmed();
  }
</script>

<ConfirmDialog name="rebase-all" bind:element={dialog} onclose={stopWatching}>
  <h2 id="rebase-all-title">
    {plan
      ? bulkConfirmTitle("Rebase", plan.eligible.length)
      : "Rebase pull requests?"}
  </h2>
  <p>Asks Dependabot and Renovate to rebase. Nothing is pushed by you.</p>
  <ul bind:this={list} class="rebase-all-list" id="rebase-all-list">
    {#each plan?.eligible ?? [] as line (line)}
      <BulkLine item={line.item} />
    {/each}
  </ul>
  <div
    class="rebase-all-left-out"
    id="rebase-all-left-out"
    hidden={!plan?.leftOut.length}
  >
    <h3 id="rebase-all-left-out-title">
      {plan ? `Left out (${plan.leftOut.length})` : "Left out"}
    </h3>
    <ul
      class="rebase-all-list rebase-all-left-out-list"
      id="rebase-all-left-out-list"
      aria-labelledby="rebase-all-left-out-title"
    >
      {#each plan?.leftOut ?? [] as line (line)}
        <BulkLine item={line.item} why={line.reason} />
      {/each}
    </ul>
  </div>
  <div class="rebase-all-actions">
    <button
      bind:this={cancel}
      type="button"
      id="rebase-all-cancel"
      onclick={() => dialog?.close()}
    >
      Cancel
    </button>
    <button type="button" id="rebase-all-confirm" onclick={confirm}>
      Rebase
    </button>
  </div>
  <p class="rebase-all-hint keyboard-only">Esc closes this.</p>
</ConfirmDialog>
