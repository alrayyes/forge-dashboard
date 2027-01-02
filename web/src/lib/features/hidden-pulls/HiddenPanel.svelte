<!--
  What hiding a pull request says and the list of the hidden ones (#841). Words
  carry the meaning; targets are at least 30px tall like the row's own actions.
  A new message and a newly read list are drawn anew, so each is said again.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import LoadingRows from "../../ui/LoadingRows.svelte";
  import { createHiddenRows } from "../../hidden-list-rows.js";
  import { onPhone } from "../../ui/dom.js";
  import type { HiddenPulls } from "./hidden-pulls.svelte.js";

  let { hidden }: { hidden: HiddenPulls } = $props();
  // Only with nothing to show yet: a reread keeps the rows.
  const waiting = $derived(
    hidden.open && hidden.reading && hidden.list.length === 0,
  );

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
    align();
  }

  // The open rows are another grid, with columns as wide as their own content.
  // The group takes their widths, so the author, CI and action columns of both
  // lines up (#7403). Nothing to copy from an empty list or a narrow layout.
  function align() {
    const open = document.getElementById("pr-rows");
    const tracks =
      layout.oneLine && open?.querySelector(":scope > .row")
        ? getComputedStyle(open).gridTemplateColumns
        : "";
    host.style.gridTemplateColumns = tracks === "none" ? "" : tracks;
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

  // The page's own list was drawn again, so its columns may have moved.
  $effect(() => {
    void hidden.drawn;
    queueMicrotask(() => drawn && hidden.open && align());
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
  aria-busy={waiting ? "true" : undefined}
  hidden={!hidden.open}
>
  <h2 class="hidden-prs-heading" id="hidden-prs-heading">
    <svg
      class="hidden-heading-icon"
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M9.9 4.2A10 10 0 0 1 12 4c6 0 10 8 10 8a17 17 0 0 1-3.2 4.1" />
      <path d="M6.6 6.6A17 17 0 0 0 2 12s4 8 10 8a10 10 0 0 0 5.4-1.6" />
      <path d="M14.1 14.1a3 3 0 1 1-4.2-4.2" />
      <path d="m2 2 20 20" />
    </svg>
    Hidden ({hidden.list.length === 0 ? hidden.count : hidden.shown.length})
  </h2>
  <p
    class="hidden-prs-none"
    hidden={hidden.shown.length > 0 || hidden.list.length === 0}
  >
    No hidden pull requests match these filters.
  </p>
  {#if waiting}
    <!-- The panel has no padding of its own. -->
    <div style:padding="0 12px">
      <LoadingRows message="Loading hidden pull requests…" />
    </div>
  {/if}
  <div class="hidden-rows-region">
    <div class="hidden-rows" id="hidden-prs-list" bind:this={host}></div>
  </div>
</div>
<h2 class="hidden-prs-open" hidden={!hidden.open}>
  Open ({hidden.openCount})
</h2>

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

  /* One surface with the list under it, so the group's rows start where the
     open rows do: no border or margin of its own (#7403). */
  :global(.hidden-prs-panel):where(*) {
    margin: 0;
    background: var(--surface-sunken);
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
    display: flex;
    align-items: center;
    gap: 8px;
  }

  :global(.hidden-heading-icon):where(*) {
    flex: none;
    color: var(--ink-2);
  }

  :global(.hidden-prs-open):where(*) {
    margin: 0;
    padding: 8px 12px;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink);
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }

  :global(.hidden-prs-open[hidden]):where(*) {
    display: none;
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

  /* Made with createElement, so Svelte never gives these its scoping class: a
     plain :global() rule, not :global():where(*), which compiles to
     :where(.svelte-xxx) and matches nothing (#7403). */
  /* The chip is the size of a label chip with a solid outline (dashed means
     a milestone), and its words carry the meaning, never colour alone. */
  :global(.hidden-chip) {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: none;
    padding: 1px 7px;
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    font-size: 0.65625rem;
    font-weight: 600;
    color: var(--ink);
  }

  :global(.hidden-rows button.title) {
    color: var(--ink-2);
  }

  /* Outlined, so it never competes with Merge. */
  :global(.hidden-rows button.row-action.hidden-prs-restore) {
    background: transparent;
    color: var(--accent-text);
    border: 1px solid var(--accent);
  }

  :global(.hidden-rows button.row-action.hidden-prs-restore:hover) {
    background: var(--accent-tint);
  }
</style>
