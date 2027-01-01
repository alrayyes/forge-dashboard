<script lang="ts">
  import CheckGlyphs from "#lib/ui/CheckGlyphs.svelte";
  import type { NavCount } from "#lib/nav-counts.svelte.js";
  import { pillMarkers, pillParts, showTotal } from "#lib/shell/nav-labels.js";

  // One pill (#1439, #1563): a neutral total, then the outcomes, failed and
  // passed, then a thin divider and the state, running, and for Branches the
  // ones without a pipeline (#1531), each with its own glyph. Colour is never
  // alone: the glyph says the state without it, and the link's own name says
  // it in words, so the pill is aria-hidden. Nothing at all for a page with
  // nothing in it, and a zero is never drawn. Behind the base branch and in
  // conflict are not parts: each is a glyph with no number at the end of the
  // pill, the conflict first (#4656). The total is left out when it
  // would only repeat the one count beside it (#3489).
  let {
    count,
    stacked = false,
    pending = false,
    bare = false,
  }: {
    count: NavCount | null;
    stacked?: boolean;
    pending?: boolean;
    // No total: a tab of the Branches page counts only what needs a look.
    bare?: boolean;
  } = $props();

  // The counts after the total, in the order and with the zero rule the link's
  // name uses too (#1944): both come from pillParts.
  const parts = $derived(count ? pillParts(count) : []);
  // The two markers on the corner (#4656): no numbers, so the numbers above
  // still add up to the total. The words carry the counts, in the name.
  const markers = $derived(count ? pillMarkers(count) : []);
</script>

{#if pending}
  <!-- The first refresh has not finished (#1672), so the number is not known:
       a dash, never a 0. The link's own name says nothing about a count. -->
  <span class={["nav-pills nav-pending", { stacked }]} aria-hidden="true">
    <span class="nav-total">&ndash;</span>
  </span>
{:else if count && count.total > 0}
  <span class={["nav-pills", { stacked }]} aria-hidden="true">
    {#if !bare && showTotal(count)}
      <span class="nav-total">{count.total}</span>
    {/if}
    {#each parts as part, i (part.kind)}
      <!-- A space before each count: Svelte trims the whitespace at the start of
           a block, and the pills read "15 2 10 3", not "152103", to a screen
           reader and to the label-in-name check. -->
      {" "}
      {#if part.kind === "failed"}
        <span class="nav-count nav-failed">
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            {#if count.failedRunning}
              <!-- A failure with a check still going (#8599): the mark stays
                 still inside a turning arc, as on the CI pill. -->
              <path class="nav-failed-arc" d="M21 12a9 9 0 1 1-6.22-8.56" />
            {:else}
              <circle cx="12" cy="12" r="10" />
            {/if}<line x1="12" x2="12" y1="8" y2="12" /><line
              x1="12"
              x2="12.01"
              y1="16"
              y2="16"
            />
          </svg>{part.n}
        </span>
      {:else if part.kind === "passed"}
        <span class="nav-count nav-passed">
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" />
          </svg>{part.n}
        </span>
      {:else if part.kind === "missed"}
        <!-- A scheduled run that never started (#9375): the glyph of its row's
             Missed pill, in the same warning ink. -->
        <span class="nav-count nav-missed">
          <CheckGlyphs state="not_started" />{part.n}
        </span>
      {:else if part.kind === "cancelled" || part.kind === "turnedOff"}
        <!-- The stop glyph the row and the pipeline panel use for a cancelled
           run, in neutral ink: nothing broke (#3958). -->
        <span class="nav-count nav-{part.kind}">
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" /><rect
              x="9"
              y="9"
              width="6"
              height="6"
              rx="1"
            />
          </svg>{part.n}
        </span>
      {:else if part.kind === "running"}
        <!-- The hairline between the outcomes and the state. Decoration only,
           and only when an outcome sits before the running count: with the
           total alone before it, the total's own hairline does the job. -->
        {#if i > 0}
          <span class="nav-divider" aria-hidden="true"></span>
        {/if}
        <!-- A spinner, and a still clock for prefers-reduced-motion: the
           stylesheet shows the one that fits. -->
        <span class="nav-count nav-running">
          <svg
            class="glyph-spin"
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M21 12a9 9 0 1 1-6.22-8.56" />
          </svg><svg
            class="glyph-clock"
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" /><polyline
              points="12 6 12 12 16 14"
            />
          </svg>{part.n}
        </span>
      {:else if part.kind === "queued"}
        <!-- Only waiting for a runner (#7306): the hourglass and the queued
           ink of a row's Queued pill. -->
        {#if i > 0 && !parts.some((p, j) => j < i && p.kind === "running")}
          <span class="nav-divider" aria-hidden="true"></span>
        {/if}
        <span class="nav-count nav-queued">
          <CheckGlyphs
            state={count.queuedStarted ? "queued_started" : "queued"}
          />{part.n}
        </span>
      {:else if part.kind === "awaiting"}
        <!-- Workflow runs held until someone approves them (#2024): the pause
           glyph the row and the pipeline panel use for it, in the warning ink
           of the other pending state. -->
        {#if i > 0 && !parts.some((p, j) => j < i && (p.kind === "running" || p.kind === "queued"))}
          <span class="nav-divider" aria-hidden="true"></span>
        {/if}
        <span class="nav-count nav-awaiting">
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" /><path d="M10 9v6M14 9v6" />
          </svg>{part.n}
        </span>
      {:else if part.kind === "unknown"}
        <!-- The question mark the row and the pipeline panel use for a job
           nobody can grade, in neutral ink (#4063). -->
        <span class="nav-count nav-unknown">
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" /><path
              d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"
            /><line x1="12" x2="12.01" y1="17" y2="17" />
          </svg>{part.n}
        </span>
      {:else if part.kind === "none" || part.kind === "noChecks"}
        <!-- A dashed circle: no run to be good or bad. Neutral ink. -->
        <span class="nav-count nav-none nav-{part.kind}">
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" stroke-dasharray="4 4" />
          </svg>{part.n}
        </span>
      {/if}
    {/each}
    {#each markers as marker (marker.kind)}
      {" "}
      {#if marker.kind === "secret"}
        <!-- A key: a leaked secret can't wait, and the glyph says so without
           colour (#8044). -->
        <span class="nav-marker nav-marker-secret">
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="7.5" cy="15.5" r="5.5" /><path
              d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"
            />
          </svg>
        </span>
      {:else if marker.kind === "conflict"}
        <!-- A triangle with a bar, apart from the failed count's circle. -->
        <span class="nav-marker nav-marker-conflict">
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path
              d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"
            /><path d="M12 9v4" /><path d="M12 17h.01" />
          </svg>
        </span>
      {:else}
        <span class="nav-marker nav-marker-behind">
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </span>
      {/if}
    {/each}
  </span>
{/if}
