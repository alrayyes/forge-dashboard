<!--
@component
The header's bulk buttons: Update all on the pull requests page, Rebase all on
the bot page and Rerun failed checks on both. Each sits in a block that stays
hidden until `draw` shows it. `has` says which the page draws, `summarise` fills
what Rebase all is described by, and a press on a button that is not pending is
answered through `onpress`.
-->
<script lang="ts">
  import { flushSync } from "svelte";
  import { pageSwitchLabel } from "#lib/auto-update.js";
  import StripChips from "#lib/ui/StripChips.svelte";
  import Switch from "#lib/ui/Switch.svelte";
  import type {
    BulkButtonState,
    BulkKind,
    KeepKind,
    RebaseSummary,
  } from "./bulk-actions.js";

  let {
    view,
    onpress,
  }: {
    view: "pulls" | "issues" | "releases" | "bots";
    onpress?: (kind: BulkKind) => void;
  } = $props();

  // Raw and each its own, so drawing one reads nothing.
  let update = $state.raw<BulkButtonState>();
  let rebase = $state.raw<BulkButtonState>();
  let rerun = $state.raw<BulkButtonState>();
  let summary = $state.raw<RebaseSummary>();

  const blocks: Partial<Record<BulkKind, HTMLDivElement>> = $state({});

  export function has(kind: BulkKind) {
    if (kind === "update") return view === "pulls";
    if (kind === "rebase") return view === "bots";
    return view === "pulls" || view === "bots";
  }

  export function draw(
    kind: BulkKind,
    state: BulkButtonState,
    focusElsewhere: () => void,
  ) {
    const block = blocks[kind];
    // A button that vanishes under focus would drop it to the body.
    if (
      block &&
      !state.show &&
      !block.hidden &&
      block.contains(document.activeElement)
    )
      focusElsewhere();
    const held = block?.contains(document.activeElement);
    if (kind === "update") update = state;
    else if (kind === "rebase") rebase = state;
    else rerun = state;
    // The page reads and focuses the buttons as soon as this returns.
    flushSync();
    // The button gave way to the switch, or the switch back to the button.
    if (held && state.show && !block?.contains(document.activeElement))
      focus(kind);
  }

  export function focus(kind: BulkKind) {
    blocks[kind]?.querySelector("button")?.focus();
  }

  export function summarise(next: RebaseSummary) {
    summary = next;
    flushSync();
  }

  function press(kind: BulkKind, state: BulkButtonState | undefined) {
    if (!state?.pending) onpress?.(kind);
  }
</script>

{#snippet kept(kind: KeepKind, state: BulkButtonState)}
  <Switch
    label={pageSwitchLabel(kind === "rebase")}
    checked
    busy={state.busy}
    data-idle={state.idle ? "" : undefined}
    onpress={() => press(kind, state)}
    id="{kind}-all-button"
    class="bulk-kept-switch"
  />
{/snippet}

<!-- aria-disabled, not disabled: a pending button keeps focus (#690). -->
<div class="bulk-actions">
  {#if view === "pulls"}
    <div
      class="update-all bulk-action"
      hidden={!update?.show}
      bind:this={blocks.update}
    >
      {#if update?.kept}
        {@render kept("update", update)}
      {:else}
        <button
          type="button"
          class="update-all-button"
          id="update-all-button"
          aria-haspopup="dialog"
          aria-disabled={update?.pending ? "true" : undefined}
          data-busy={update?.busy ? "" : undefined}
          data-idle={update?.idle ? "" : undefined}
          onclick={() => press("update", update)}
        >
          {update?.label ?? "Update all"}
        </button>
      {/if}
    </div>
  {/if}
  {#if view === "bots"}
    <div
      class="rebase-all bulk-action"
      hidden={!rebase?.show}
      bind:this={blocks.rebase}
    >
      <div class="rebase-all-summary sr-only" id="rebase-all-summary">
        <p class="rebase-all-headline">{summary?.headline}</p>
        <p class="rebase-all-reason" hidden={!summary?.reason}>
          {summary?.reason}
        </p>
      </div>
      <ul class="strip-chips rebase-all-chips sr-only">
        <StripChips chips={summary?.chips ?? []} />
      </ul>
      {#if rebase?.kept}
        {@render kept("rebase", rebase)}
      {:else}
        <button
          type="button"
          class="rebase-all-button"
          id="rebase-all-button"
          aria-haspopup="dialog"
          aria-describedby="rebase-all-summary"
          aria-disabled={rebase?.pending ? "true" : undefined}
          data-busy={rebase?.busy ? "" : undefined}
          data-idle={rebase?.idle ? "" : undefined}
          onclick={() => press("rebase", rebase)}
        >
          {rebase?.label ?? "Rebase all"}
        </button>
      {/if}
    </div>
  {/if}
  {#if view === "bots" || view === "pulls"}
    <div
      class="rerun-all bulk-action"
      hidden={!rerun?.show}
      bind:this={blocks.rerun}
    >
      <button
        type="button"
        class="rerun-all-button"
        id="rerun-all-button"
        aria-haspopup="dialog"
        aria-disabled={rerun?.pending ? "true" : undefined}
        data-busy={rerun?.busy ? "" : undefined}
        onclick={() => press("rerun", rerun)}
      >
        {rerun?.label ?? "Rerun failed checks"}
      </button>
    </div>
  {/if}
</div>
