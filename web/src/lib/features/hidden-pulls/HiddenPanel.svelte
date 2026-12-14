<!--
  What hiding a pull request says and the list of the hidden ones (#841). Words
  carry the meaning; targets are at least 30px tall like the row's own actions.
  A new message and a newly read list are drawn anew, so each is said again.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { createHiddenRows } from "../../hidden-list-rows.js";
  import { onPhone } from "../../ui/dom.js";
  import type { HiddenPulls } from "./hidden-pulls.svelte.js";

  let { hidden }: { hidden: HiddenPulls } = $props();

  let host: HTMLElement;
  let drawn: ReturnType<typeof createHiddenRows> | null = null;
  let layout = { oneLine: false, phone: false };

  // The list's width, as the stylesheet's container query measures it (#4502).
  function oneLine(): boolean {
    const rem =
      Number.parseFloat(getComputedStyle(document.documentElement).fontSize) ||
      16;
    return host.clientWidth >= Math.max(1191, 74.5 * rem);
  }

  function draw() {
    if (!drawn || !hidden.open) return;
    layout = { oneLine: oneLine(), phone: onPhone() };
    drawn.draw(
      hidden.shown,
      {
        restore: (pr) => void hidden.restore(pr),
        open: (pr, id) => hidden.show(pr, id),
      },
      layout,
    );
  }

  // The rows are the board's own, drawn from what the server holds and with
  // no prefetch, so nothing here reaches a forge (#6483).
  onMount(() => {
    drawn = createHiddenRows(host);
    const watch = new ResizeObserver(() => {
      const now = { oneLine: oneLine(), phone: onPhone() };
      if (now.oneLine !== layout.oneLine || now.phone !== layout.phone) draw();
    });
    watch.observe(host);
    draw();
    return () => {
      watch.disconnect();
      drawn?.destroy();
      drawn = null;
    };
  });

  $effect(() => {
    void hidden.shown;
    void hidden.open;
    // Drawn in a microtask, not in this effect. A draw that empties the
    // list flushes Svelte again (the keyed list flushes on every put), and a
    // flush nested in an effect's own flush threw "oncommit of null" from
    // the each block. The microtask runs after this flush has finished.
    queueMicrotask(draw);
  });
</script>

<p class="hide-status" id="hide-status" role="status" hidden={!hidden.status}>
  {#key hidden.status}
    {#if hidden.status}
      <span class="hide-status-text">{hidden.status.text}</span>
      {#if hidden.status.undo}
        <button
          type="button"
          class="hide-status-undo"
          onclick={hidden.status.undo}
        >
          Undo
        </button>
      {/if}
    {/if}
  {/key}
</p>
<div
  class="hidden-prs-panel"
  id="hidden-prs-panel"
  role="region"
  aria-labelledby="hidden-prs-heading"
  hidden={!hidden.open}
>
  <h2 class="hidden-prs-heading" id="hidden-prs-heading">
    Hidden ({hidden.list.length === 0 ? hidden.count : hidden.shown.length})
  </h2>
  <p
    class="hidden-prs-none"
    hidden={hidden.shown.length > 0 || hidden.list.length === 0}
  >
    No hidden pull requests match these filters.
  </p>
  <div class="hidden-rows-region">
    <div class="hidden-rows" id="hidden-prs-list" bind:this={host}></div>
  </div>
</div>

<style>
  :global(.hide-status):where(*) {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    margin: 0 0 12px;
    padding: 8px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-sunken);
    font-size: 0.8125rem;
    color: var(--ink);
  }

  :global(.hide-status[hidden]):where(*) {
    display: none;
  }

  :global(.hide-status-undo):where(*) {
    min-height: 30px;
    padding: 4px 12px;
    font-family: inherit;
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    cursor: pointer;
  }

  :global(.hidden-prs-panel):where(*) {
    margin: 0 0 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    overflow: hidden;
  }

  :global(.hidden-prs-panel[hidden]):where(*) {
    display: none;
  }

  :global(.hidden-prs-heading):where(*) {
    margin: 0;
    padding: 8px 12px;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink);
    border-bottom: 1px solid var(--border);
    background: var(--surface-sunken);
  }

  :global(.hidden-prs-none):where(*) {
    margin: 0;
    padding: 12px;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }

  :global(.hidden-prs-none[hidden]):where(*) {
    display: none;
  }

  /* These two nodes are made with createElement, so Svelte never gives them its
     scoping class: a plain :global() rule, not :global():where(*), which
     compiles to :where(.svelte-xxx) and matches nothing (#7403). */
  /* The marker is text in a quiet outline, so it never rests on colour
     alone. */
  :global(.hidden-marker) {
    display: inline-block;
    padding: 0 6px;
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    font-size: 0.6875rem;
    font-weight: 600;
    color: var(--ink);
  }

  /* The comes-back note is plain text under the title, in the row's quiet
     ink. */
  :global(.hidden-note) {
    margin: 2px 0 0;
    color: var(--ink-2);
    font-size: 0.75rem;
  }
</style>
