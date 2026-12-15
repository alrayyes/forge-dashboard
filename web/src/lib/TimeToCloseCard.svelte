<script lang="ts">
  import FilterPill from "#lib/FilterPill.svelte";
  import ListSkeleton from "#lib/ListSkeleton.svelte";
  import { effectiveZone } from "#lib/time.svelte.js";
  import {
    CLOSE_PERIODS,
    type ClosedIssue,
    type ClosePeriod,
    closeHint,
    formatSpan,
    timeToClose,
  } from "#lib/time-to-close.js";

  // The Time to close card on Insights (#7420): how long the issues closed in
  // the last 7, 30 or 90 days had been open, in the same ranges as Issue age.
  // The page reads the closed issues and applies its filters; this only works
  // out and draws the answer (time-to-close.ts). Its look comes from the
  // page's own card and bar rules, which it shares with Issue age.
  let {
    read,
    issues,
    filling,
    windowDays,
    unfiltered,
    period = $bindable(),
    now,
    showSkeleton,
  }: {
    // Whether the closed issues have been read, or the read failed.
    read: "loading" | "ready" | "failed";
    // The closed issues the page's filters let through.
    issues: ClosedIssue[];
    // The server is still reading the window for the first time.
    filling: boolean;
    windowDays: number;
    // Every closed issue read, before the page's filters. With `issues` it
    // tells a quiet period from filters that hid what the window held.
    unfiltered: ClosedIssue[];
    period: ClosePeriod;
    now: number;
    showSkeleton: boolean;
  } = $props();

  const result = $derived(timeToClose(issues, period, now, effectiveZone()));
  // The filters, not a quiet period, left the card nothing to count: judged on
  // the chosen window only, not the whole 90 days.
  const narrowed = $derived(
    result.total === 0 &&
      timeToClose(unfiltered, period, now, effectiveZone()).total > 0,
  );
</script>

<div
  class="card half ttc"
  id="time-to-close"
  aria-busy={read === "loading" ? "true" : undefined}
>
  <div class="ttc-head">
    <h2>Time to close</h2>
    {#if read === "ready"}
      <div class="filter-pills" role="group" aria-label="Period">
        {#each CLOSE_PERIODS as days (days)}
          <FilterPill pressed={period === days} onclick={() => (period = days)}>
            {days} days
          </FilterPill>
        {/each}
      </div>
    {/if}
  </div>

  {#if read === "loading"}
    <p class="hint">How long issues closed lately had been open.</p>
    {#if showSkeleton}<ListSkeleton rows={3} />{/if}
  {:else if read === "failed"}
    <p class="hint">How long issues closed lately had been open.</p>
    <p class="empty-state">Data unavailable</p>
  {:else}
    <p class="hint">{closeHint(period, result.reasonUnknown)}</p>
    <!-- Always here, so a screen reader hears it arrive and go. -->
    <p class="ttc-filling" role="status">
      {filling
        ? `Still filling: the server is reading the last ${windowDays} days of closed issues, so these counts may grow.`
        : ""}
    </p>

    {#if result.total === 0}
      {#if !filling}
        <p class="empty-state">
          {narrowed
            ? `No issues closed in the last ${period} days match your filters.`
            : `No issues closed in the last ${period} days.`}
        </p>
      {/if}
    {:else}
      <dl class="ttc-figures">
        <div>
          <dt>Half closed within</dt>
          <dd>{formatSpan(result.median)}</dd>
        </div>
        <div>
          <dt>85% closed within</dt>
          <dd>{formatSpan(result.p85)}</dd>
        </div>
        <div>
          <dt>Closed</dt>
          <dd>{result.total}</dd>
        </div>
      </dl>

      <!-- The table below says the same to a screen reader (#6203). -->
      <div class="age-bars" id="time-to-close-chart" aria-hidden="true">
        {#each result.rows as row (row.key)}
          {@const pct =
            result.maxCount > 0 ? (row.count / result.maxCount) * 100 : 0}
          <div class="age-bar-row ttc-row" data-age-bucket={row.key}>
            <span class="age-bar-label">{row.label}</span>
            <div class="age-bar-track">
              <div class="age-bar-fill" style={`width: ${pct}%`}></div>
            </div>
            <span class="age-count">{row.count}</span>
            <span class="ttc-share">{row.share}%</span>
          </div>
        {/each}
      </div>

      <div class="sr-only">
        <table id="time-to-close-table">
          <caption class="sr-only">
            Closed issue counts by time to close
          </caption>
          <thead>
            <tr>
              <th scope="col">Time to close</th>
              <th scope="col">Count</th>
              <th scope="col">Share</th>
            </tr>
          </thead>
          <tbody>
            {#each result.rows as row (row.key)}
              <tr>
                <td>{row.label}</td>
                <td class="num">{row.count}</td>
                <td class="num">{row.share}%</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  {/if}
</div>

<style>
  /* The pills sit beside the title where there is room, and under it where
     there is not. */
  .ttc-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    margin-bottom: 4px;
  }
  .ttc-head h2 {
    margin: 0;
  }
  .ttc-filling {
    margin: -8px 0 12px;
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .ttc-filling:empty {
    display: none;
  }
  .ttc-figures {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 32px;
    margin: 0 0 18px;
  }
  .ttc-figures div {
    min-width: 0;
  }
  .ttc-figures dt {
    font-size: 0.78125rem;
    color: var(--ink-2);
  }
  .ttc-figures dd {
    margin: 2px 0 0;
    font-size: 1.375rem;
    font-weight: 600;
    color: var(--ink);
  }
  /* The share is a fourth column after the count. */
  .ttc-row {
    grid-template-columns: 88px 1fr 32px 40px;
  }
  .ttc-share {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.78125rem;
    color: var(--ink-2);
    text-align: right;
  }
</style>
