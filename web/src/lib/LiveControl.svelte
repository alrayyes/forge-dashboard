<script lang="ts">
  // The one live control for a list card header (#3699): the status word, the
  // time of the snapshot shown, the Live updates switch (#6137) and a refresh
  // icon. The page owns what pausing and refreshing do; this draws them.
  import { onMount } from "svelte";
  import type { Schema } from "#lib/data/api.js";
  import { FRESH, isNotUpdating, type Freshness } from "#lib/data/freshness.js";
  import {
    liveStatus,
    lowBudgetText,
    updatedText,
    type CausedForges,
  } from "#lib/data/live-control.js";
  import LiveDetails from "#lib/LiveDetails.svelte";
  import { hasDetails } from "#lib/data/live-details.js";
  import Switch from "#lib/ui/Switch.svelte";

  let {
    paused,
    updatedAt,
    onpause,
    onrefresh,
    refreshing = false,
    locked = false,
    forges = [],
    freshness = FRESH,
    kept = false,
    shared,
    onsignin,
    onretry,
  }: {
    paused: boolean;
    updatedAt: string | null;
    onpause: () => void;
    onrefresh?: () => void;
    // True while a refresh the user asked for runs. aria-disabled, not
    // disabled, so the button keeps keyboard focus; a press is ignored.
    refreshing?: boolean;
    // True while a press would do nothing, as inside a refresh cooldown.
    locked?: boolean;
    // The forges' health: a cause on any of them means the rows aren't live.
    forges?: CausedForges;
    // When the page last heard from the server, and since when the stream has
    // been down (#6135).
    freshness?: Freshness;
    // The rows are the last snapshot, kept from the page before, until the
    // first answer replaces them.
    kept?: boolean;
    // What every forge failing together says about where the fault is.
    shared?: Schema<"SharedFailure">;
    // Opens the sign-in page; the shared route when absent.
    onsignin?: () => void;
    // Asks the forges again from the details; the refresh button's when absent.
    onretry?: () => void;
  } = $props();

  let now = $state(Date.now());
  // The clock stands still while the tab is hidden, so what the control says
  // can't flap on throttled timers (#6135). Coming back, a page that was
  // updating gets the full wait again.
  let seenSince = $state(0);
  onMount(() => {
    const timer = setInterval(() => {
      if (!document.hidden) now = Date.now();
    }, 1000);
    const returned = () => {
      if (document.hidden) return;
      // Read before the clock moves: stale follows it.
      const wasUpdating = !stale;
      now = Date.now();
      if (wasUpdating) seenSince = now;
    };
    document.addEventListener("visibilitychange", returned);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", returned);
    };
  });

  const updated = $derived(updatedText(updatedAt, now));
  const stale = $derived(isNotUpdating(freshness, now, seenSince));
  const status = $derived(liveStatus(paused, forges, stale, now));
  const low = $derived(lowBudgetText(forges, now));
  // With a fault or a budget to explain, the status opens its details (#6350).
  const explains = $derived(hasDetails(forges, now));
  let details: LiveDetails | undefined = $state();

  // Said once on each change, and not at all on a page that never stopped.
  let announced = $state("");
  let wasStale = false;
  $effect(() => {
    // The control says "Paused" then, so the line says nothing else.
    if (paused) {
      wasStale = false;
      announced = "";
      return;
    }
    if (stale === wasStale) return;
    wasStale = stale;
    announced = stale ? "Not updating" : "Updates resumed";
  });
</script>

<div class="live-control" role="group" aria-label="Live updates">
  <span class="live-text">
    {#if explains}
      <button
        type="button"
        class="live-status live-status-button"
        aria-haspopup="dialog"
        onclick={(e) => details?.open(e.currentTarget)}
      >
        {status}
      </button>
    {:else}
      <span class="live-status">{status}</span>
    {/if}
    {#if low}<span class="live-low" data-testid="live-low">{low}</span>{/if}
    {#if updated}<span class="live-updated">{updated}</span>{/if}
    {#if kept}<span class="live-kept" data-testid="live-kept">
        last snapshot, may be out of date
      </span>{/if}
  </span>
  <Switch
    class="live-switch"
    id="pause-updates-button"
    label=""
    aria-label="Live updates"
    checked={!paused}
    onpress={() => onpause()}
  />
  <button
    type="button"
    class={["live-refresh", { "is-refreshing": refreshing }]}
    id="force-refresh-button"
    aria-label="Refresh now"
    aria-disabled={refreshing || locked ? "true" : undefined}
    title="Refresh now"
    onclick={() => {
      if (!refreshing && !locked) onrefresh?.();
    }}
  >
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" />
    </svg>
  </button>
</div>
<LiveDetails
  bind:this={details}
  {forges}
  {now}
  {shared}
  {onsignin}
  onretry={onretry ?? (onrefresh ? () => onrefresh?.() : undefined)}
  busy={refreshing || locked}
  fallback={() => document.getElementById("force-refresh-button")}
/>
<!-- Always mounted, so it is empty before it speaks (WCAG 4.1.3). -->
<span class="sr-only" data-testid="live-stale-status" role="status">
  {announced}
</span>
