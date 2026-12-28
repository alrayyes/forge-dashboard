<script lang="ts">
  // A saved pick the page does not offer is kept for the page that does; this
  // says so, with a way to drop each (#1620). The note is always in the page, so
  // a screen reader hears a line appear in it. A line is kept as long as its
  // pick is held, so only a changed line is written again.
  import { tick } from "svelte";
  import {
    type HeldPick,
    heldPickClearLabel,
    heldPickNote,
  } from "#lib/filters.js";

  let {
    picks,
    room = [],
    onclear,
  }: {
    // The picks still held, in the order to say them.
    picks: HeldPick[];
    // Picks that may be held: their lines take their room unseen until then,
    // so nothing below moves (#9019).
    room?: HeldPick[];
    // The reader chose Clear on one; the page drops it and hands over the rest.
    onclear: (pick: HeldPick) => void;
  } = $props();

  let note: HTMLDivElement | undefined = $state();

  const idOf = (pick: HeldPick) => `${pick.group}.${pick.key}`;
  const held = $derived(new Set(picks.map(idOf)));
  const lines = $derived([
    ...picks,
    ...room.filter((pick) => !held.has(idOf(pick))),
  ]);

  // A gentle place to land once a Clear button is gone: the next one, or the
  // note itself (not a text box, so a phone keeps its keyboard down).
  async function clear(pick: HeldPick) {
    onclear(pick);
    await tick();
    const next = note?.querySelector<HTMLElement>(
      ".held-pick:not(.held-room) .held-pick-clear",
    );
    (next ?? note)?.focus();
  }
</script>

<div
  class="held-picks"
  id="held-picks"
  role="status"
  tabindex="-1"
  bind:this={note}
>
  {#each lines as pick (idOf(pick))}
    {#if held.has(idOf(pick))}
      <p class="held-pick">
        <span>{heldPickNote(pick)}</span>
        <button
          type="button"
          class="held-pick-clear"
          aria-label={heldPickClearLabel(pick)}
          onclick={() => clear(pick)}
        >
          Clear
        </button>
      </p>
    {:else}
      <!-- Hidden inline: a rule would be inlined into every page's document. -->
      <p
        class="held-pick held-room"
        style:visibility="hidden"
        aria-hidden="true"
        inert
      >
        <span>{heldPickNote(pick)}</span>
        <button type="button" class="held-pick-clear">Clear</button>
      </p>
    {/if}
  {/each}
</div>

<style>
  /* :global(...):where(*), as in features/rows/AuthorAndTimes.svelte. Empty, the
     note takes no room. */
  :global(.held-picks):where(*):not(:empty) {
    margin: 0 0 14px;
  }
  :global(.held-picks):where(*):focus {
    outline: none;
  }
  /* The text takes the width and wraps (a long value breaks anywhere); the
     button keeps its own column and one line. */
  :global(.held-pick):where(*) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0 10px;
    margin: 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  :global(.held-pick):where(*) span {
    overflow-wrap: anywhere;
  }
  :global(.held-pick-clear):where(*) {
    min-width: 44px;
    min-height: 44px;
    padding: 0 14px;
    white-space: nowrap;
    font-family: inherit;
    font-size: 0.8125rem;
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
    cursor: pointer;
  }
</style>
