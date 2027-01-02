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
  import { pageSwitchLabel } from "#lib/data/auto-update.js";
  import { bulkConfirmTitle } from "#lib/data/bulk-copy.js";
  import { syncScrollRegion } from "#lib/ui/scroll-region.js";
  import type { KeepOffer } from "./bulk-actions.js";
  import BulkLine from "./BulkLine.svelte";
  import ConfirmDialog from "./ConfirmDialog.svelte";
  import { createKeepChoice } from "./keep-choice.svelte.js";
  import ModeChoice from "./ModeChoice.svelte";

  let dialog = $state<HTMLDialogElement>();
  let list: HTMLUListElement;
  let cancel: HTMLButtonElement;
  let plan = $state.raw<RebaseAllLines>();
  let confirmed = () => {};
  let stopScroll: (() => void) | null = null;

  const keep = createKeepChoice();
  const nothing = $derived(plan !== undefined && !plan.eligible.length);

  // With nothing to rebase the header button is named after the lasting
  // setting, so the title and the confirm are too (#8930).
  const settingOnly = $derived(keep.offered && nothing);
  // Why the confirm can't be pressed, or undefined where it can.
  const why = $derived(
    keep.choice === undefined
      ? "Choose Keep rebasing to turn on Auto-rebase all."
      : undefined,
  );

  function stopWatching() {
    stopScroll?.();
    stopScroll = null;
  }

  export function open(
    lines: RebaseAllLines,
    onconfirm: () => void,
    keepOffer?: KeepOffer,
  ) {
    plan = lines;
    confirmed = onconfirm;
    keep.reset(keepOffer, lines.eligible.length === 0);
    // The lines must be there to be measured.
    flushSync();
    dialog?.showModal();
    // Cancel is the safe default, whether or not the list becomes a stop.
    cancel.focus();
    // A list that scrolls is a named tab stop, for as long as it scrolls
    // (#3402): the viewport and text size can change while this is open.
    stopWatching();
    if (keep.keeping) return;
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
    {#if settingOnly}
      {pageSwitchLabel(true)} bot pull requests?
    {:else if keep.keeping}
      Keep bot pull requests rebased?
    {:else}
      {plan && !nothing
        ? bulkConfirmTitle("Rebase", plan.eligible.length)
        : "Rebase pull requests?"}
    {/if}
  </h2>
  {#if keep.offered}
    <ModeChoice
      name="rebase-all-mode"
      choice={keep.choice}
      keepLabel="Keep rebasing"
      nothing={nothing ? "rebase" : undefined}
      onpick={keep.pick}
    />
  {/if}
  {#if keep.keeping}
    <div class="keep-text">
      <p>
        Asks Dependabot and Renovate to rebase every bot pull request that falls
        behind, including new ones, whatever the filters show. This includes
        repositories where Rebase bots is off and pull requests you switched off
        yourself.
      </p>
      <p>
        If a Dependabot pull request's checks fail after a rebase request,
        Dependabot is asked to recreate it. A Dependabot branch someone else
        pushed to is updated by the dashboard. Where Dependabot commands aren't
        available, those pull requests are left alone.
      </p>
      <p>
        Each merge puts the other branches behind, so this can start many CI
        runs. Turn it off with the Auto-rebase all switch.
      </p>
    </div>
  {/if}
  <p id="rebase-all-intro" hidden={keep.keeping || nothing}>
    Asks Dependabot and Renovate to rebase. Nothing is pushed by you.
  </p>
  <ul
    bind:this={list}
    class="rebase-all-list"
    id="rebase-all-list"
    hidden={keep.keeping}
  >
    {#each plan?.eligible ?? [] as line (line)}
      <BulkLine item={line.item} />
    {/each}
  </ul>
  <div
    class="rebase-all-left-out"
    id="rebase-all-left-out"
    hidden={keep.keeping || !plan?.leftOut.length}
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
  {#if keep.failed}
    <p class="keep-failed" role="alert">
      Couldn't turn on Auto-rebase all. It's still off.
    </p>
  {/if}
  {#if why}
    <p id="rebase-all-why">{why}</p>
  {/if}
  <div class="rebase-all-actions">
    <button
      bind:this={cancel}
      type="button"
      id="rebase-all-cancel"
      onclick={() => dialog?.close()}
    >
      Cancel
    </button>
    <button
      type="button"
      id="rebase-all-confirm"
      aria-disabled={why || keep.saving ? "true" : undefined}
      aria-describedby={why ? "rebase-all-why" : undefined}
      onclick={() => {
        if (why) return;
        if (keep.keeping) keep.save(() => dialog?.close());
        else confirm();
      }}
    >
      {#if settingOnly}
        {pageSwitchLabel(true)}
      {:else}
        {keep.keeping ? "Keep rebasing" : "Rebase"}
      {/if}
    </button>
  </div>
  <p class="rebase-all-hint keyboard-only">Esc closes this.</p>
</ConfirmDialog>
