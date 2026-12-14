<script lang="ts">
  // Said above the list for a forge whose request budget is spent or running low
  // (#361): which actions are off and until when, with a countdown. The page
  // hands over a new list every second, which is what keeps it counting. The
  // reset time in the label is the static, spoken version of the same fact
  // (#732): worded once per redraw, so it changes only with what is spoken or
  // the zone.
  import { untrack } from "svelte";
  import { effectiveZone, formatTime } from "#lib/time.svelte.js";
  import {
    type RateLimitAlert,
    rateLimitNews,
    rateLimitRows,
    STILL_WORKS,
  } from "./rate-limit-banner.js";

  let {
    alerts,
  }: {
    // What to say; none draws nothing.
    alerts: RateLimitAlert[];
  } = $props();

  const rows = $derived(
    rateLimitRows(alerts, { time: (iso) => formatTime(iso), now: Date.now() }),
  );
  const readOnly = $derived(alerts.some((a) => a.kind === "readonly"));
  // What is spoken, and the zone its times are in.
  const news = $derived(`${effectiveZone()} ${rateLimitNews(alerts)}`);
  // The labels are read only when `news` changes, not as the clock moves: a date
  // that stops being "another day" at midnight must not re-speak an alert.
  const labels = $derived.by(() => {
    void news;
    return untrack(() => rows.map((row) => row.label));
  });
</script>

<!-- Drawn anew only when what is spoken changes, since replacing it every second
     or every poll would have a screen reader read it out each time (WCAG 4.1.3).
     The countdown and a low row's count move in place, hidden from assistive
     tech. A budget running low is news, not an emergency; only a spent one is
     assertive (#1791). -->
{#if rows.length > 0}
  {#key news}
    <div
      id="rate-limit-banner"
      class={["rate-limit-banner", { "low-only": !readOnly }]}
      role={readOnly ? "alert" : "status"}
    >
      {#each rows as row, index (index)}
        <div class={["rate-limit-banner-row", { low: row.low }]}>
          <span class="rate-limit-banner-label">
            {labels[index] ?? row.label}
          </span>
          <span class="rate-limit-banner-timer" aria-hidden="true">
            {row.timer}
          </span>
        </div>
        <!-- What the limit is, so it isn't taken for a fault in the dashboard
             (#735). -->
        {#if row.why}
          <details class="rate-limit-why">
            <summary aria-label={row.why.summaryLabel}>Why?</summary>
            <p>{row.why.text}</p>
            {#if row.why.docs}
              <a
                href={row.why.docs.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {row.why.docs.text}
              </a>
            {/if}
          </details>
        {/if}
      {/each}
      {#if readOnly}
        <details class="rate-limit-still-works">
          <summary>What still works</summary>
          <ul>
            {#each STILL_WORKS as text (text)}
              <li>{text}</li>
            {/each}
          </ul>
        </details>
      {/if}
    </div>
  {/key}
{/if}

<style>
  /* :global(...):where(*), as in features/rows/AuthorAndTimes.svelte. */

  /* The critical, unmissable-at-the-top-of-the-page weight (#361), since a
     spent budget blocks real actions silently until it resets. */
  :global(.rate-limit-banner):where(*) {
    /* Stays in view while the list scrolls, on a phone too (#1199). */
    position: sticky;
    top: env(safe-area-inset-top, 0px);
    z-index: 5;
    background: var(--critical-bg);
    border: 1px solid var(--critical);
    border-radius: var(--radius);
    padding: 12px 16px;
    margin-bottom: 16px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  /* Only low budgets: nothing is blocked, so the box is a warning (#6349). */
  :global(.rate-limit-banner.low-only):where(*) {
    background: var(--warning-bg);
    border-color: var(--warning);
  }

  :global(.rate-limit-banner-row):where(*) {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  :global(.rate-limit-banner-label):where(*) {
    color: var(--critical);
    font-weight: 600;
    font-size: 0.875rem;
  }

  :global(.rate-limit-banner-timer):where(*) {
    color: var(--critical);
    font-family: "IBM Plex Mono", monospace;
    font-variant-numeric: tabular-nums;
    font-size: 0.8125rem;
  }

  /* A budget running low but not spent (#450) takes the amber the app uses for
     "notable but blocking nothing yet". */
  :global(.rate-limit-banner-row.low .rate-limit-banner-label):where(*),
  :global(.rate-limit-banner-row.low .rate-limit-banner-timer):where(*) {
    color: var(--warning);
  }

  /* "Why?" under a read-only row (#735): closed until asked. */
  :global(.rate-limit-why):where(*) {
    font-size: 0.8125rem;
    color: var(--ink-2);
  }

  :global(.rate-limit-why summary):where(*) {
    cursor: pointer;
    display: inline-block;
    min-height: 24px;
    color: var(--ink);
    font-weight: 500;
  }

  :global(.rate-limit-why p):where(*) {
    margin: 4px 0;
  }

  :global(.rate-limit-why a):where(*) {
    /* The banner's background is tinted red, where the accent colour falls
       short of 4.5:1. */
    color: var(--ink);
    text-decoration: underline;
  }

  /* "What still works" under a read-only banner (#755): closed until asked. */
  :global(.rate-limit-still-works):where(*) {
    font-size: 0.8125rem;
    color: var(--ink-2);
  }

  :global(.rate-limit-still-works summary):where(*) {
    cursor: pointer;
    min-height: 24px;
    color: var(--ink);
    font-weight: 500;
  }

  :global(.rate-limit-still-works ul):where(*) {
    margin: 4px 0 0;
    padding-left: 18px;
  }
</style>
